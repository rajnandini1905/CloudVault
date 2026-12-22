import crypto from 'crypto';
import path from 'path';
import mongoose from 'mongoose';
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { File } from '../models/File.js';
import { Folder } from '../models/Folder.js';
import { ShareLink } from '../models/ShareLink.js';
import {
  getS3Client,
  getStorageLimits,
  validateFileType,
} from '../config/s3.js';
import {
  getDescendantFolderIds,
  isValidObjectId,
} from './folderController.js';
import {
  classifyPreview,
  MAX_TEXT_PREVIEW_BYTES,
  streamBodyToStringLimited,
} from '../utils/preview.js';

function sanitizeOriginalName(rawName) {
  const base = path.basename(String(rawName || 'file')).replace(/[\r\n\0"]/g, '').trim();
  return base.slice(0, 255) || 'file';
}

function sanitizeFileName(rawName) {
  const base = path.basename(String(rawName || 'file'));
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SORT_OPTIONS = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  largest: { size: -1 },
  smallest: { size: 1 },
  name: { originalName: 1 },
  recent: { lastAccessedAt: -1, updatedAt: -1 },
};

const READY_STATUS_FILTER = {
  $or: [{ status: 'ready' }, { status: { $exists: false } }],
};

// Pending uploads older than 30 minutes are ignored for quota calculations
const PENDING_RESERVATION_TTL_MS = 30 * 60 * 1000;
const MAX_BULK_ITEMS = 50;

async function resolveValidFolderId(ownerId, rawFolderId) {
  if (
    rawFolderId === undefined ||
    rawFolderId === null ||
    rawFolderId === '' ||
    rawFolderId === 'root' ||
    rawFolderId === 'null'
  ) {
    return null;
  }
  if (!isValidObjectId(rawFolderId)) {
    const err = new Error('Invalid folder identifier.');
    err.statusCode = 400;
    err.code = 'INVALID_FOLDER_ID';
    throw err;
  }
  const folder = await Folder.findOne({
    _id: rawFolderId,
    owner: ownerId,
    isTrashed: { $ne: true },
  }).lean();
  if (!folder) {
    const err = new Error('Destination folder not found.');
    err.statusCode = 404;
    err.code = 'FOLDER_NOT_FOUND';
    throw err;
  }
  return folder._id;
}

async function getQuotaUsage(userId) {
  const limits = getStorageLimits();
  const activeCutoff = new Date(Date.now() - PENDING_RESERVATION_TTL_MS);

  // Trashed files still occupy storage in Backblaze B2 until permanently deleted
  const activeFilter = {
    $or: [
      { status: 'ready' },
      { status: { $exists: false } },
      { status: 'pending', createdAt: { $gte: activeCutoff } },
    ],
  };

  const [userAgg, appAgg, trashAgg] = await Promise.all([
    File.aggregate([
      { $match: { owner: userId, ...activeFilter } },
      { $group: { _id: null, bytes: { $sum: '$size' } } },
    ]),
    File.aggregate([
      { $match: activeFilter },
      { $group: { _id: null, bytes: { $sum: '$size' } } },
    ]),
    File.aggregate([
      { $match: { owner: userId, isTrashed: true, ...READY_STATUS_FILTER } },
      { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: '$size' } } },
    ]),
  ]);

  return {
    userUsedBytes: userAgg[0]?.bytes || 0,
    userLimitBytes: limits.userLimitBytes,
    appUsedBytes: appAgg[0]?.bytes || 0,
    appLimitBytes: limits.appLimitBytes,
    maxUploadSizeMB: limits.maxUploadSizeMB,
    trashCount: trashAgg[0]?.count || 0,
    trashBytes: trashAgg[0]?.bytes || 0,
  };
}

function checkQuota(quota, incomingBytes) {
  if (quota.userUsedBytes + incomingBytes > quota.userLimitBytes) {
    const err = new Error(
      `Upload exceeds your personal storage quota (${Math.round(quota.userLimitBytes / (1024 * 1024))} MB). Delete unused files to free space.`
    );
    err.statusCode = 413;
    err.code = 'USER_QUOTA_EXCEEDED';
    return err;
  }
  if (quota.appUsedBytes + incomingBytes > quota.appLimitBytes) {
    const err = new Error(
      `Upload exceeds global free-tier storage cap (${Math.round(quota.appLimitBytes / (1024 * 1024))} MB).`
    );
    err.statusCode = 413;
    err.code = 'APP_QUOTA_EXCEEDED';
    return err;
  }
  return null;
}

async function deleteObjectSafe(client, bucket, key) {
  try {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } catch (delErr) {
    if (
      delErr.name !== 'NoSuchKey' &&
      delErr.name !== 'NotFound' &&
      delErr.$metadata?.httpStatusCode !== 404
    ) {
      throw delErr;
    }
  }
}

export async function listFiles(req, res, next) {
  try {
    const view = String(req.query.view || 'drive').trim().toLowerCase();
    const rawFolderId = req.query.folderId ? String(req.query.folderId).trim() : null;
    const search = (req.query.search || '').trim();
    const category = (req.query.category || 'all').trim().toLowerCase();
    const sortKey = (req.query.sort || (view === 'recent' ? 'recent' : 'newest'))
      .trim()
      .toLowerCase();
    const sort = SORT_OPTIONS[sortKey] || SORT_OPTIONS.newest;

    const filter = {
      owner: req.user._id,
      ...READY_STATUS_FILTER,
    };

    if (view === 'trash') {
      filter.isTrashed = true;
    } else if (view === 'starred') {
      filter.isTrashed = { $ne: true };
      filter.isStarred = true;
    } else if (view === 'recent') {
      filter.isTrashed = { $ne: true };
    } else {
      filter.isTrashed = { $ne: true };
      if (!search) {
        if (!rawFolderId || rawFolderId === 'root' || rawFolderId === 'null') {
          filter.$and = [
            ...(filter.$and || []),
            { $or: [{ folderId: null }, { folderId: { $exists: false } }] },
          ];
        } else {
          if (!isValidObjectId(rawFolderId)) {
            return res.status(400).json({ error: 'Invalid folder identifier.' });
          }
          filter.folderId = new mongoose.Types.ObjectId(rawFolderId);
        }
      }
    }

    if (search) {
      filter.originalName = { $regex: escapeRegex(search), $options: 'i' };
    }

    if (category === 'images') {
      filter.mimeType = { $regex: '^image/', $options: 'i' };
    } else if (category === 'documents') {
      filter.mimeType = {
        $regex: '^(application/pdf|text/|application/json|application/msword|application/vnd\\.openxmlformats-officedocument|application/vnd\\.ms-)',
        $options: 'i',
      };
    } else if (category === 'media') {
      filter.mimeType = { $regex: '^(video|audio)/', $options: 'i' };
    } else if (category === 'archives') {
      filter.mimeType = {
        $regex: '(zip|tar|gzip|rar|7z|compressed)',
        $options: 'i',
      };
    }

    let query = File.find(filter).sort(sort);
    if (view === 'recent') {
      query = query.limit(50);
    }

    const [files, totalsAgg, quota] = await Promise.all([
      query,
      File.aggregate([
        {
          $match: {
            owner: req.user._id,
            isTrashed: { $ne: true },
            ...READY_STATUS_FILTER,
          },
        },
        {
          $group: {
            _id: null,
            totalFiles: { $sum: 1 },
            totalBytes: { $sum: '$size' },
            lastUploadedAt: { $max: '$createdAt' },
          },
        },
      ]),
      getQuotaUsage(req.user._id),
    ]);

    const totals = totalsAgg[0] || {
      totalFiles: 0,
      totalBytes: 0,
      lastUploadedAt: null,
    };

    const filteredBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);

    return res.status(200).json({
      files: files.map((f) => f.toSafeJSON()),
      summary: {
        count: totals.totalFiles,
        totalBytes: totals.totalBytes,
        lastUploadedAt: totals.lastUploadedAt,
        filteredCount: files.length,
        filteredBytes,
      },
      quota,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getFileMetadata(req, res, next) {
  try {
    const fileDoc = await File.findOneAndUpdate(
      {
        _id: req.params.id,
        owner: req.user._id,
        ...READY_STATUS_FILTER,
      },
      { $set: { lastAccessedAt: new Date() } },
      { new: true }
    );

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found.' });
    }

    return res.status(200).json({
      file: fileDoc.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateFile(req, res, next) {
  try {
    const { originalName: rawName, folderId: rawFolderId, isStarred } = req.body || {};
    const updates = {};

    if (rawName !== undefined) {
      if (typeof rawName !== 'string' || !rawName.trim()) {
        return res.status(400).json({ error: 'A non-empty file name is required.' });
      }
      const originalName = sanitizeOriginalName(rawName);
      const typeCheck = validateFileType(originalName, 'text/plain');
      if (!typeCheck.ok) {
        return res.status(400).json({ error: typeCheck.reason, code: 'INVALID_FILE_TYPE' });
      }
      updates.originalName = originalName;
    }

    if (rawFolderId !== undefined) {
      updates.folderId = await resolveValidFolderId(req.user._id, rawFolderId);
    }

    if (typeof isStarred === 'boolean') {
      updates.isStarred = isStarred;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid update fields provided.' });
    }

    const existing = await File.findOne({
      _id: req.params.id,
      owner: req.user._id,
      ...READY_STATUS_FILTER,
    });

    if (!existing) {
      return res.status(404).json({ error: 'File not found.' });
    }

    if (rawFolderId !== undefined && existing.isTrashed) {
      return res.status(400).json({ error: 'Restore this file before moving it.' });
    }

    Object.assign(existing, updates);
    await existing.save();

    return res.status(200).json({ file: existing.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
}

export async function trashFile(req, res, next) {
  try {
    const fileDoc = await File.findOneAndUpdate(
      { _id: req.params.id, owner: req.user._id, ...READY_STATUS_FILTER },
      { $set: { isTrashed: true, trashedAt: new Date() } },
      { new: true }
    );

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found.' });
    }

    return res.status(200).json({
      message: `Moved "${fileDoc.originalName}" to Trash.`,
      file: fileDoc.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

export async function restoreFile(req, res, next) {
  try {
    const fileDoc = await File.findOne({
      _id: req.params.id,
      owner: req.user._id,
      ...READY_STATUS_FILTER,
    });

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found.' });
    }

    // If parent folder is deleted or still trashed, restore file cleanly to root
    if (fileDoc.folderId) {
      const parent = await Folder.findOne({
        _id: fileDoc.folderId,
        owner: req.user._id,
        isTrashed: { $ne: true },
      }).lean();
      if (!parent) {
        fileDoc.folderId = null;
      }
    }

    fileDoc.isTrashed = false;
    fileDoc.trashedAt = null;
    await fileDoc.save();

    return res.status(200).json({
      message: `Restored "${fileDoc.originalName}".`,
      file: fileDoc.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

export async function bulkAction(req, res, next) {
  try {
    const { action, fileIds = [], folderIds = [], targetFolderId } = req.body || {};
    const validActions = new Set(['star', 'unstar', 'move', 'trash', 'restore', 'delete']);

    if (!validActions.has(action)) {
      return res.status(400).json({ error: 'Invalid bulk action.' });
    }

    const uniqueFileIds = [...new Set((Array.isArray(fileIds) ? fileIds : []).map(String))].filter(
      isValidObjectId
    );
    const uniqueFolderIds = [
      ...new Set((Array.isArray(folderIds) ? folderIds : []).map(String)),
    ].filter(isValidObjectId);

    const totalRequested = uniqueFileIds.length + uniqueFolderIds.length;
    if (totalRequested === 0) {
      return res.status(400).json({ error: 'Select at least one file or folder.' });
    }
    if (totalRequested > MAX_BULK_ITEMS) {
      return res.status(400).json({ error: `Bulk actions are limited to ${MAX_BULK_ITEMS} items at a time.` });
    }

    if (action === 'star' || action === 'unstar') {
      const starred = action === 'star';
      const [fr, dr] = await Promise.all([
        uniqueFileIds.length
          ? File.updateMany(
              { owner: req.user._id, _id: { $in: uniqueFileIds }, ...READY_STATUS_FILTER },
              { $set: { isStarred: starred } }
            )
          : { modifiedCount: 0 },
        uniqueFolderIds.length
          ? Folder.updateMany(
              { owner: req.user._id, _id: { $in: uniqueFolderIds } },
              { $set: { isStarred: starred } }
            )
          : { modifiedCount: 0 },
      ]);
      return res.status(200).json({
        action,
        affectedFiles: fr.modifiedCount,
        affectedFolders: dr.modifiedCount,
      });
    }

    if (action === 'move') {
      const destinationId = await resolveValidFolderId(req.user._id, targetFolderId);

      // Guard against circular folder moves for every selected folder
      if (uniqueFolderIds.length && destinationId) {
        for (const fId of uniqueFolderIds) {
          if (fId === destinationId.toString()) {
            return res.status(400).json({
              error: 'Cannot move a folder into itself.',
              code: 'CIRCULAR_MOVE',
            });
          }
          const descendants = await getDescendantFolderIds(req.user._id, fId);
          if (descendants.some((d) => d.toString() === destinationId.toString())) {
            return res.status(400).json({
              error: 'Cannot move a folder into one of its own subfolders.',
              code: 'CIRCULAR_MOVE',
            });
          }
        }
      }

      const [fr, dr] = await Promise.all([
        uniqueFileIds.length
          ? File.updateMany(
              {
                owner: req.user._id,
                _id: { $in: uniqueFileIds },
                isTrashed: { $ne: true },
                ...READY_STATUS_FILTER,
              },
              { $set: { folderId: destinationId } }
            )
          : { modifiedCount: 0 },
        uniqueFolderIds.length
          ? Folder.updateMany(
              {
                owner: req.user._id,
                _id: { $in: uniqueFolderIds },
                isTrashed: { $ne: true },
              },
              { $set: { parentId: destinationId } }
            )
          : { modifiedCount: 0 },
      ]);

      return res.status(200).json({
        action,
        affectedFiles: fr.modifiedCount,
        affectedFolders: dr.modifiedCount,
      });
    }

    if (action === 'trash') {
      const now = new Date();
      const allFolderIds = new Set(uniqueFolderIds);
      for (const fId of uniqueFolderIds) {
        const owned = await Folder.findOne({ _id: fId, owner: req.user._id }).lean();
        if (!owned) continue;
        const descendants = await getDescendantFolderIds(req.user._id, owned._id);
        descendants.forEach((d) => allFolderIds.add(d.toString()));
      }
      const folderIdArr = [...allFolderIds].map((id) => new mongoose.Types.ObjectId(id));

      const [dr, frDirect, frNested] = await Promise.all([
        folderIdArr.length
          ? Folder.updateMany(
              { owner: req.user._id, _id: { $in: folderIdArr } },
              { $set: { isTrashed: true, trashedAt: now } }
            )
          : { modifiedCount: 0 },
        uniqueFileIds.length
          ? File.updateMany(
              { owner: req.user._id, _id: { $in: uniqueFileIds }, ...READY_STATUS_FILTER },
              { $set: { isTrashed: true, trashedAt: now } }
            )
          : { modifiedCount: 0 },
        folderIdArr.length
          ? File.updateMany(
              { owner: req.user._id, folderId: { $in: folderIdArr }, ...READY_STATUS_FILTER },
              { $set: { isTrashed: true, trashedAt: now } }
            )
          : { modifiedCount: 0 },
      ]);

      return res.status(200).json({
        action,
        affectedFiles: frDirect.modifiedCount + frNested.modifiedCount,
        affectedFolders: dr.modifiedCount,
      });
    }

    if (action === 'restore') {
      const allFolderIds = new Set();
      let restoredFolders = 0;

      for (const fId of uniqueFolderIds) {
        const folder = await Folder.findOne({ _id: fId, owner: req.user._id });
        if (!folder) continue;
        if (folder.parentId) {
          const parent = await Folder.findOne({
            _id: folder.parentId,
            owner: req.user._id,
            isTrashed: { $ne: true },
          }).lean();
          if (!parent) folder.parentId = null;
        }
        folder.isTrashed = false;
        folder.trashedAt = null;
        await folder.save();
        restoredFolders += 1;
        allFolderIds.add(folder._id.toString());

        const descendants = await getDescendantFolderIds(req.user._id, folder._id);
        if (descendants.length) {
          await Folder.updateMany(
            { owner: req.user._id, _id: { $in: descendants } },
            { $set: { isTrashed: false, trashedAt: null } }
          );
          descendants.forEach((d) => allFolderIds.add(d.toString()));
        }
      }

      const folderIdArr = [...allFolderIds].map((id) => new mongoose.Types.ObjectId(id));
      let restoredFiles = 0;

      if (folderIdArr.length) {
        const nestedRes = await File.updateMany(
          { owner: req.user._id, folderId: { $in: folderIdArr } },
          { $set: { isTrashed: false, trashedAt: null } }
        );
        restoredFiles += nestedRes.modifiedCount;
      }

      for (const fileId of uniqueFileIds) {
        const fileDoc = await File.findOne({ _id: fileId, owner: req.user._id });
        if (!fileDoc) continue;
        if (fileDoc.folderId) {
          const parent = await Folder.findOne({
            _id: fileDoc.folderId,
            owner: req.user._id,
            isTrashed: { $ne: true },
          }).lean();
          if (!parent) fileDoc.folderId = null;
        }
        if (fileDoc.isTrashed) {
          fileDoc.isTrashed = false;
          fileDoc.trashedAt = null;
          await fileDoc.save();
          restoredFiles += 1;
        }
      }

      return res.status(200).json({
        action,
        affectedFiles: restoredFiles,
        affectedFolders: restoredFolders,
      });
    }

    // Permanent delete (files + folders + nested descendant files from B2 & MongoDB)
    const allFolderIds = new Set();
    for (const fId of uniqueFolderIds) {
      const folder = await Folder.findOne({ _id: fId, owner: req.user._id }).lean();
      if (!folder) continue;
      allFolderIds.add(folder._id.toString());
      const descendants = await getDescendantFolderIds(req.user._id, folder._id);
      descendants.forEach((d) => allFolderIds.add(d.toString()));
    }
    const folderIdArr = [...allFolderIds].map((id) => new mongoose.Types.ObjectId(id));

    const fileQuery = {
      owner: req.user._id,
      $or: [
        ...(uniqueFileIds.length ? [{ _id: { $in: uniqueFileIds } }] : []),
        ...(folderIdArr.length ? [{ folderId: { $in: folderIdArr } }] : []),
      ],
    };

    const filesToDelete = fileQuery.$or.length ? await File.find(fileQuery) : [];

    if (filesToDelete.length) {
      const { client } = getS3Client();
      const deletedIds = filesToDelete.map((f) => f._id);
      for (const f of filesToDelete) {
        await deleteObjectSafe(client, f.s3Bucket, f.s3Key);
      }
      await Promise.all([
        File.deleteMany({ owner: req.user._id, _id: { $in: deletedIds } }),
        ShareLink.deleteMany({ owner: req.user._id, fileId: { $in: deletedIds } }),
      ]);
    }

    let deletedFolders = 0;
    if (folderIdArr.length) {
      const df = await Folder.deleteMany({ owner: req.user._id, _id: { $in: folderIdArr } });
      deletedFolders = df.deletedCount;
    }

    return res.status(200).json({
      action,
      affectedFiles: filesToDelete.length,
      affectedFolders: deletedFolders,
    });
  } catch (err) {
    return next(err);
  }
}

// Step 1 of 3-step presigned upload: validate type, size, folder & quota, then return short-lived PUT URL
export async function initUpload(req, res, next) {
  try {
    const { fileName, mimeType, size, folderId: rawFolderId } = req.body || {};
    const limits = getStorageLimits();

    if (!fileName || typeof fileName !== 'string') {
      return res.status(400).json({ error: 'fileName is required.' });
    }

    const numericSize = Number(size);
    if (!Number.isFinite(numericSize) || numericSize <= 0 || !Number.isInteger(numericSize)) {
      return res.status(400).json({ error: 'size must be a positive integer (bytes).' });
    }

    if (numericSize > limits.maxUploadSizeBytes) {
      return res.status(413).json({
        error: `File exceeds maximum allowed size (${limits.maxUploadSizeMB} MB).`,
        code: 'FILE_TOO_LARGE',
      });
    }

    const originalName = sanitizeOriginalName(fileName);
    const typeCheck = validateFileType(originalName, mimeType);
    if (!typeCheck.ok) {
      return res.status(400).json({
        error: typeCheck.reason,
        code: 'INVALID_FILE_TYPE',
      });
    }

    const folderId = await resolveValidFolderId(req.user._id, rawFolderId);
    const quota = await getQuotaUsage(req.user._id);
    const quotaError = checkQuota(quota, numericSize);
    if (quotaError) {
      return next(quotaError);
    }

    const { client, bucket, provider, presignedUrlExpiresIn } = getS3Client();
    const safeName = sanitizeFileName(originalName);
    const s3Key = `users/${req.user._id}/${crypto.randomUUID()}-${safeName}`;

    const fileDoc = await File.create({
      owner: req.user._id,
      folderId,
      originalName,
      s3Key,
      s3Bucket: bucket,
      storageProvider: provider,
      status: 'pending',
      mimeType: typeCheck.mimeType,
      size: numericSize,
    });

    try {
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: s3Key,
        ContentType: typeCheck.mimeType,
        ContentLength: numericSize,
        Metadata: {
          ownerId: req.user._id.toString(),
        },
      });

      const url = await getSignedUrl(client, command, {
        expiresIn: presignedUrlExpiresIn,
      });

      return res.status(201).json({
        fileId: fileDoc._id,
        upload: {
          url,
          method: 'PUT',
          headers: {
            'Content-Type': typeCheck.mimeType,
          },
          expiresIn: presignedUrlExpiresIn,
        },
        file: fileDoc.toSafeJSON(),
      });
    } catch (signErr) {
      await fileDoc.deleteOne().catch(() => {});
      throw signErr;
    }
  } catch (err) {
    return next(err);
  }
}

// Step 3 of 3-step presigned upload: HEAD verify object exists & actual size matches limits/quota
export async function confirmUpload(req, res, next) {
  try {
    const fileDoc = await File.findOne({
      _id: req.params.id,
      owner: req.user._id,
    });

    if (!fileDoc) {
      return res.status(404).json({ error: 'File upload record not found.' });
    }

    if (fileDoc.status === 'ready') {
      return res.status(200).json({ file: fileDoc.toSafeJSON() });
    }

    const { client } = getS3Client();
    const limits = getStorageLimits();

    let head;
    try {
      head = await client.send(
        new HeadObjectCommand({
          Bucket: fileDoc.s3Bucket,
          Key: fileDoc.s3Key,
        })
      );
    } catch (headErr) {
      if (
        headErr.name === 'NotFound' ||
        headErr.name === 'NoSuchKey' ||
        headErr.$metadata?.httpStatusCode === 404
      ) {
        return res.status(400).json({
          error: 'File was not found in storage. Complete the upload before confirming.',
          code: 'UPLOAD_NOT_FOUND',
        });
      }
      throw headErr;
    }

    const actualSize = Number(head.ContentLength || 0);
    if (actualSize <= 0 || actualSize > limits.maxUploadSizeBytes || actualSize !== fileDoc.size) {
      await deleteObjectSafe(client, fileDoc.s3Bucket, fileDoc.s3Key).catch(() => {});
      await fileDoc.deleteOne().catch(() => {});
      return res.status(400).json({
        error: 'Uploaded file size did not match declared size or exceeded limits. Upload discarded.',
        code: 'SIZE_MISMATCH',
      });
    }

    fileDoc.status = 'ready';
    fileDoc.size = actualSize;
    fileDoc.lastAccessedAt = new Date();
    await fileDoc.save();

    return res.status(200).json({ file: fileDoc.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
}

// Legacy direct multipart upload endpoint (kept for API compatibility)
export async function uploadFile(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({
        error: 'No file provided. Send multipart/form-data with field name "file".',
      });
    }

    const originalName = sanitizeOriginalName(req.file.originalname);
    const typeCheck = validateFileType(originalName, req.file.mimetype);
    if (!typeCheck.ok) {
      return res.status(400).json({
        error: typeCheck.reason,
        code: 'INVALID_FILE_TYPE',
      });
    }

    const folderId = await resolveValidFolderId(req.user._id, req.body?.folderId);
    const quota = await getQuotaUsage(req.user._id);
    const quotaError = checkQuota(quota, req.file.size);
    if (quotaError) {
      return next(quotaError);
    }

    const { client, bucket, provider } = getS3Client();
    const safeName = sanitizeFileName(originalName);
    const s3Key = `users/${req.user._id}/${crypto.randomUUID()}-${safeName}`;

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: s3Key,
        Body: req.file.buffer,
        ContentType: typeCheck.mimeType,
        Metadata: {
          ownerId: req.user._id.toString(),
        },
      })
    );

    let fileDoc;
    try {
      fileDoc = await File.create({
        owner: req.user._id,
        folderId,
        originalName,
        s3Key,
        s3Bucket: bucket,
        storageProvider: provider,
        status: 'ready',
        mimeType: typeCheck.mimeType,
        size: req.file.size,
        lastAccessedAt: new Date(),
      });
    } catch (dbErr) {
      try {
        await deleteObjectSafe(client, bucket, s3Key);
      } catch (cleanupErr) {
        console.error('Failed to roll back storage object after DB error:', cleanupErr.message);
      }
      throw dbErr;
    }

    return res.status(201).json({
      file: fileDoc.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

export async function getPreviewUrl(req, res, next) {
  try {
    const fileDoc = await File.findOneAndUpdate(
      {
        _id: req.params.id,
        owner: req.user._id,
        ...READY_STATUS_FILTER,
      },
      { $set: { lastAccessedAt: new Date() } },
      { new: true }
    );

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found.' });
    }

    const previewInfo = classifyPreview(fileDoc.originalName, fileDoc.mimeType);
    if (!previewInfo.previewable) {
      return res.status(200).json({
        previewable: false,
        kind: null,
        fileName: fileDoc.originalName,
        mimeType: fileDoc.mimeType,
        size: fileDoc.size,
      });
    }

    const { client, presignedUrlExpiresIn } = getS3Client();
    const previewTtl = Math.min(presignedUrlExpiresIn, 300);

    // Stream plain text through Express (capped at 512 KB) so React renders safely without HTML execution
    if (previewInfo.kind === 'text') {
      const response = await client.send(
        new GetObjectCommand({
          Bucket: fileDoc.s3Bucket,
          Key: fileDoc.s3Key,
          Range: `bytes=0-${MAX_TEXT_PREVIEW_BYTES}`,
        })
      );
      const { text, truncated } = await streamBodyToStringLimited(
        response.Body,
        MAX_TEXT_PREVIEW_BYTES
      );
      return res.status(200).json({
        previewable: true,
        kind: 'text',
        text,
        truncated: truncated || fileDoc.size > MAX_TEXT_PREVIEW_BYTES,
        fileName: fileDoc.originalName,
        mimeType: fileDoc.mimeType,
        size: fileDoc.size,
      });
    }

    const safeName = fileDoc.originalName.replace(/[\r\n\0"\\]/g, '_');
    const encodedName = encodeURIComponent(fileDoc.originalName);

    const command = new GetObjectCommand({
      Bucket: fileDoc.s3Bucket,
      Key: fileDoc.s3Key,
      ResponseContentDisposition: `inline; filename="${safeName}"; filename*=UTF-8''${encodedName}`,
      ResponseContentType: previewInfo.contentType,
    });

    const url = await getSignedUrl(client, command, { expiresIn: previewTtl });

    return res.status(200).json({
      previewable: true,
      kind: previewInfo.kind,
      url,
      expiresIn: previewTtl,
      fileName: fileDoc.originalName,
      mimeType: fileDoc.mimeType,
      size: fileDoc.size,
    });
  } catch (err) {
    return next(err);
  }
}

export async function getDownloadUrl(req, res, next) {
  try {
    const fileDoc = await File.findOneAndUpdate(
      {
        _id: req.params.id,
        owner: req.user._id,
        ...READY_STATUS_FILTER,
      },
      { $set: { lastAccessedAt: new Date() } },
      { new: true }
    );

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found.' });
    }

    const { client, presignedUrlExpiresIn } = getS3Client();
    const safeDownloadName = fileDoc.originalName.replace(/[\r\n\0"\\]/g, '_');
    const encodedDownloadName = encodeURIComponent(fileDoc.originalName);

    const command = new GetObjectCommand({
      Bucket: fileDoc.s3Bucket,
      Key: fileDoc.s3Key,
      ResponseContentDisposition: `attachment; filename="${safeDownloadName}"; filename*=UTF-8''${encodedDownloadName}`,
    });

    const url = await getSignedUrl(client, command, {
      expiresIn: presignedUrlExpiresIn,
    });

    return res.status(200).json({
      url,
      expiresIn: presignedUrlExpiresIn,
      fileName: fileDoc.originalName,
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteFile(req, res, next) {
  try {
    const fileDoc = await File.findOne({
      _id: req.params.id,
      owner: req.user._id,
    });

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found.' });
    }

    const { client } = getS3Client();
    await deleteObjectSafe(client, fileDoc.s3Bucket, fileDoc.s3Key);
    await Promise.all([
      fileDoc.deleteOne(),
      ShareLink.deleteMany({ owner: req.user._id, fileId: fileDoc._id }),
    ]);

    return res.status(200).json({
      message: 'File deleted permanently.',
      id: fileDoc._id,
    });
  } catch (err) {
    return next(err);
  }
}
