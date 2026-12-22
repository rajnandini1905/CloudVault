import mongoose from 'mongoose';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Folder } from '../models/Folder.js';
import { File } from '../models/File.js';
import { ShareLink } from '../models/ShareLink.js';
import { getS3Client } from '../config/s3.js';

export function sanitizeFolderName(rawName) {
  return String(rawName || '')
    .replace(/[\\/\r\n\0"]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function isValidObjectId(value) {
  return mongoose.Types.ObjectId.isValid(String(value || ''));
}

export function parseParentFilter(folderId) {
  if (!folderId || folderId === 'root' || folderId === 'null') {
    return { $or: [{ parentId: null }, { parentId: { $exists: false } }] };
  }
  return { parentId: new mongoose.Types.ObjectId(folderId) };
}

export async function getDescendantFolderIds(ownerId, rootFolderId) {
  const rootIdStr = rootFolderId.toString();
  const visited = new Set([rootIdStr]);
  const descendants = [];
  let frontier = [new mongoose.Types.ObjectId(rootIdStr)];

  while (frontier.length > 0) {
    const children = await Folder.find(
      { owner: ownerId, parentId: { $in: frontier } },
      { _id: 1 }
    ).lean();

    frontier = [];
    for (const child of children) {
      const idStr = child._id.toString();
      if (!visited.has(idStr)) {
        visited.add(idStr);
        descendants.push(child._id);
        frontier.push(child._id);
      }
    }
  }

  return descendants;
}

export async function buildBreadcrumbs(ownerId, folderId) {
  if (!folderId || folderId === 'root' || folderId === 'null') {
    return [];
  }
  if (!isValidObjectId(folderId)) {
    return [];
  }

  const trail = [];
  const visited = new Set();
  let currentId = folderId.toString();
  let depth = 0;

  while (currentId && depth < 50 && !visited.has(currentId)) {
    visited.add(currentId);
    const folder = await Folder.findOne(
      { _id: currentId, owner: ownerId },
      { _id: 1, name: 1, parentId: 1, isTrashed: 1 }
    ).lean();

    if (!folder) break;
    trail.unshift({
      id: folder._id,
      name: folder.name,
      parentId: folder.parentId || null,
      isTrashed: Boolean(folder.isTrashed),
    });
    currentId = folder.parentId ? folder.parentId.toString() : null;
    depth += 1;
  }

  return trail;
}

async function deleteStorageObjects(files) {
  if (!files.length) return;
  const { client } = getS3Client();

  for (const fileDoc of files) {
    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: fileDoc.s3Bucket,
          Key: fileDoc.s3Key,
        })
      );
    } catch (err) {
      if (err.name !== 'NoSuchKey' && err.name !== 'NotFound' && err.$metadata?.httpStatusCode !== 404) {
        throw err;
      }
    }
  }
}

export async function listFolders(req, res, next) {
  try {
    const view = String(req.query.view || 'drive').trim().toLowerCase();
    const rawParent = req.query.parentId ? String(req.query.parentId).trim() : null;
    const search = String(req.query.search || '').trim();
    const includeAll = req.query.all === 'true';

    // Used by MoveModal to list all non-trashed folders owned by the user
    if (includeAll) {
      const folders = await Folder.find({
        owner: req.user._id,
        isTrashed: { $ne: true },
      }).sort({ nameLower: 1 });
      return res.status(200).json({
        folders: folders.map((f) => f.toSafeJSON()),
      });
    }

    const filter = { owner: req.user._id };

    if (view === 'trash') {
      filter.isTrashed = true;
    } else if (view === 'starred') {
      filter.isTrashed = { $ne: true };
      filter.isStarred = true;
    } else if (view === 'recent') {
      return res.status(200).json({ folders: [], breadcrumbs: [] });
    } else {
      filter.isTrashed = { $ne: true };
      if (!search) {
        if (rawParent && rawParent !== 'root' && rawParent !== 'null') {
          if (!isValidObjectId(rawParent)) {
            return res.status(400).json({ error: 'Invalid parent folder identifier.' });
          }
          const parentExists = await Folder.findOne({
            _id: rawParent,
            owner: req.user._id,
            isTrashed: { $ne: true },
          }).lean();
          if (!parentExists) {
            return res.status(404).json({ error: 'Folder not found.' });
          }
        }
        Object.assign(filter, parseParentFilter(rawParent));
      }
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.name = { $regex: escaped, $options: 'i' };
    }

    const [folders, breadcrumbs] = await Promise.all([
      Folder.find(filter).sort({ nameLower: 1 }),
      view === 'drive' && !search ? buildBreadcrumbs(req.user._id, rawParent) : Promise.resolve([]),
    ]);

    return res.status(200).json({
      folders: folders.map((f) => f.toSafeJSON()),
      breadcrumbs,
    });
  } catch (err) {
    return next(err);
  }
}

export async function createFolder(req, res, next) {
  try {
    const cleanName = sanitizeFolderName(req.body?.name);
    if (!cleanName) {
      return res.status(400).json({ error: 'Folder name is required.' });
    }

    const rawParent = req.body?.parentId;
    let parentId = null;

    if (rawParent && rawParent !== 'root' && rawParent !== 'null') {
      if (!isValidObjectId(rawParent)) {
        return res.status(400).json({ error: 'Invalid parent folder identifier.' });
      }
      const parentFolder = await Folder.findOne({
        _id: rawParent,
        owner: req.user._id,
        isTrashed: { $ne: true },
      }).lean();
      if (!parentFolder) {
        return res.status(404).json({ error: 'Parent folder not found.' });
      }
      parentId = parentFolder._id;
    }

    const duplicate = await Folder.findOne({
      owner: req.user._id,
      parentId,
      nameLower: cleanName.toLowerCase(),
      isTrashed: { $ne: true },
    }).lean();

    if (duplicate) {
      return res.status(409).json({
        error: `A folder named "${cleanName}" already exists here.`,
        code: 'DUPLICATE_FOLDER',
      });
    }

    const folder = await Folder.create({
      owner: req.user._id,
      name: cleanName,
      parentId,
    });

    return res.status(201).json({ folder: folder.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
}

export async function updateFolder(req, res, next) {
  try {
    const folderId = req.params.id;
    if (!isValidObjectId(folderId)) {
      return res.status(400).json({ error: 'Invalid folder identifier.' });
    }

    const folder = await Folder.findOne({ _id: folderId, owner: req.user._id });
    if (!folder) {
      return res.status(404).json({ error: 'Folder not found.' });
    }

    const { name, parentId: rawParent, isStarred } = req.body || {};
    let nextName = folder.name;
    let nextParentId = folder.parentId || null;

    if (name !== undefined) {
      const cleanName = sanitizeFolderName(name);
      if (!cleanName) {
        return res.status(400).json({ error: 'Folder name cannot be empty.' });
      }
      nextName = cleanName;
    }

    if (rawParent !== undefined) {
      if (folder.isTrashed) {
        return res.status(400).json({ error: 'Restore this folder before moving it.' });
      }

      if (rawParent === null || rawParent === '' || rawParent === 'root' || rawParent === 'null') {
        nextParentId = null;
      } else {
        if (!isValidObjectId(rawParent)) {
          return res.status(400).json({ error: 'Invalid destination folder identifier.' });
        }
        if (String(rawParent) === folder._id.toString()) {
          return res.status(400).json({
            error: 'Cannot move a folder into itself.',
            code: 'CIRCULAR_MOVE',
          });
        }

        const targetFolder = await Folder.findOne({
          _id: rawParent,
          owner: req.user._id,
          isTrashed: { $ne: true },
        }).lean();

        if (!targetFolder) {
          return res.status(404).json({ error: 'Destination folder not found.' });
        }

        const descendants = await getDescendantFolderIds(req.user._id, folder._id);
        const descendantSet = new Set(descendants.map((id) => id.toString()));
        if (descendantSet.has(targetFolder._id.toString())) {
          return res.status(400).json({
            error: 'Cannot move a folder into one of its own subfolders.',
            code: 'CIRCULAR_MOVE',
          });
        }

        nextParentId = targetFolder._id;
      }
    }

    const nameOrParentChanged =
      nextName.toLowerCase() !== folder.nameLower ||
      String(nextParentId || '') !== String(folder.parentId || '');

    if (nameOrParentChanged && !folder.isTrashed) {
      const duplicate = await Folder.findOne({
        _id: { $ne: folder._id },
        owner: req.user._id,
        parentId: nextParentId,
        nameLower: nextName.toLowerCase(),
        isTrashed: { $ne: true },
      }).lean();

      if (duplicate) {
        return res.status(409).json({
          error: `A folder named "${nextName}" already exists in the destination.`,
          code: 'DUPLICATE_FOLDER',
        });
      }
    }

    folder.name = nextName;
    folder.parentId = nextParentId;

    if (typeof isStarred === 'boolean') {
      folder.isStarred = isStarred;
    }

    await folder.save();
    return res.status(200).json({ folder: folder.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
}

export async function trashFolder(req, res, next) {
  try {
    const folderId = req.params.id;
    if (!isValidObjectId(folderId)) {
      return res.status(400).json({ error: 'Invalid folder identifier.' });
    }

    const folder = await Folder.findOne({ _id: folderId, owner: req.user._id });
    if (!folder) {
      return res.status(404).json({ error: 'Folder not found.' });
    }

    const descendants = await getDescendantFolderIds(req.user._id, folder._id);
    const allFolderIds = [folder._id, ...descendants];
    const now = new Date();

    const [folderRes, fileRes] = await Promise.all([
      Folder.updateMany(
        { owner: req.user._id, _id: { $in: allFolderIds } },
        { $set: { isTrashed: true, trashedAt: now } }
      ),
      File.updateMany(
        { owner: req.user._id, folderId: { $in: allFolderIds } },
        { $set: { isTrashed: true, trashedAt: now } }
      ),
    ]);

    return res.status(200).json({
      message: `Moved "${folder.name}" to Trash.`,
      trashedFolders: folderRes.modifiedCount,
      trashedFiles: fileRes.modifiedCount,
    });
  } catch (err) {
    return next(err);
  }
}

export async function restoreFolder(req, res, next) {
  try {
    const folderId = req.params.id;
    if (!isValidObjectId(folderId)) {
      return res.status(400).json({ error: 'Invalid folder identifier.' });
    }

    const folder = await Folder.findOne({ _id: folderId, owner: req.user._id });
    if (!folder) {
      return res.status(404).json({ error: 'Folder not found.' });
    }

    // If original parent is missing or still trashed, restore safely to My Drive root
    let restoreParentId = folder.parentId || null;
    if (restoreParentId) {
      const parent = await Folder.findOne({
        _id: restoreParentId,
        owner: req.user._id,
        isTrashed: { $ne: true },
      }).lean();
      if (!parent) {
        restoreParentId = null;
      }
    }

    // Avoid duplicate active name collision at destination
    let restoreName = folder.name;
    const collision = await Folder.findOne({
      _id: { $ne: folder._id },
      owner: req.user._id,
      parentId: restoreParentId,
      nameLower: restoreName.toLowerCase(),
      isTrashed: { $ne: true },
    }).lean();
    if (collision) {
      restoreName = `${folder.name} (restored)`.slice(0, 120);
    }

    const descendants = await getDescendantFolderIds(req.user._id, folder._id);
    const allFolderIds = [folder._id, ...descendants];

    folder.parentId = restoreParentId;
    folder.name = restoreName;
    folder.isTrashed = false;
    folder.trashedAt = null;
    await folder.save();

    if (descendants.length > 0) {
      await Folder.updateMany(
        { owner: req.user._id, _id: { $in: descendants } },
        { $set: { isTrashed: false, trashedAt: null } }
      );
    }

    const fileRes = await File.updateMany(
      { owner: req.user._id, folderId: { $in: allFolderIds } },
      { $set: { isTrashed: false, trashedAt: null } }
    );

    return res.status(200).json({
      message: `Restored "${folder.name}".`,
      folder: folder.toSafeJSON(),
      restoredFiles: fileRes.modifiedCount,
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteFolderPermanently(req, res, next) {
  try {
    const folderId = req.params.id;
    if (!isValidObjectId(folderId)) {
      return res.status(400).json({ error: 'Invalid folder identifier.' });
    }

    const folder = await Folder.findOne({ _id: folderId, owner: req.user._id });
    if (!folder) {
      return res.status(404).json({ error: 'Folder not found.' });
    }

    const descendants = await getDescendantFolderIds(req.user._id, folder._id);
    const allFolderIds = [folder._id, ...descendants];

    const filesToDelete = await File.find({
      owner: req.user._id,
      folderId: { $in: allFolderIds },
    });

    // Delete B2 objects before removing MongoDB records so failures don't leave orphaned storage objects
    await deleteStorageObjects(filesToDelete);

    const fileIdsToDelete = filesToDelete.map((f) => f._id);
    const [delFiles, delFolders] = await Promise.all([
      File.deleteMany({ owner: req.user._id, folderId: { $in: allFolderIds } }),
      Folder.deleteMany({ owner: req.user._id, _id: { $in: allFolderIds } }),
      fileIdsToDelete.length
        ? ShareLink.deleteMany({ owner: req.user._id, fileId: { $in: fileIdsToDelete } })
        : Promise.resolve(),
    ]);

    return res.status(200).json({
      message: `Permanently deleted "${folder.name}".`,
      deletedFiles: delFiles.deletedCount,
      deletedFolders: delFolders.deletedCount,
    });
  } catch (err) {
    return next(err);
  }
}
