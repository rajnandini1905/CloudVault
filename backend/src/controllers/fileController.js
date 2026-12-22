import crypto from 'crypto';
import path from 'path';
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { File } from '../models/File.js';
import {
  getS3Client,
  getStorageLimits,
  validateFileType,
} from '../config/s3.js';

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
};

const READY_STATUS_FILTER = {
  $or: [{ status: 'ready' }, { status: { $exists: false } }],
};

// Pending uploads older than 30 minutes are ignored for quota calculations
const PENDING_RESERVATION_TTL_MS = 30 * 60 * 1000;

async function getQuotaUsage(userId) {
  const limits = getStorageLimits();
  const activeCutoff = new Date(Date.now() - PENDING_RESERVATION_TTL_MS);

  const activeFilter = {
    $or: [
      { status: 'ready' },
      { status: { $exists: false } },
      { status: 'pending', createdAt: { $gte: activeCutoff } },
    ],
  };

  const [userAgg, appAgg] = await Promise.all([
    File.aggregate([
      { $match: { owner: userId, ...activeFilter } },
      { $group: { _id: null, bytes: { $sum: '$size' } } },
    ]),
    File.aggregate([
      { $match: activeFilter },
      { $group: { _id: null, bytes: { $sum: '$size' } } },
    ]),
  ]);

  return {
    userUsedBytes: userAgg[0]?.bytes || 0,
    userLimitBytes: limits.userLimitBytes,
    appUsedBytes: appAgg[0]?.bytes || 0,
    appLimitBytes: limits.appLimitBytes,
    maxUploadSizeMB: limits.maxUploadSizeMB,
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

export async function listFiles(req, res, next) {
  try {
    const search = (req.query.search || '').trim();
    const category = (req.query.category || 'all').trim().toLowerCase();
    const sortKey = (req.query.sort || 'newest').trim().toLowerCase();
    const sort = SORT_OPTIONS[sortKey] || SORT_OPTIONS.newest;

    const filter = {
      owner: req.user._id,
      ...READY_STATUS_FILTER,
    };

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

    const [files, totalsAgg, quota] = await Promise.all([
      File.find(filter).sort(sort),
      File.aggregate([
        { $match: { owner: req.user._id, ...READY_STATUS_FILTER } },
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
    const fileDoc = await File.findOne({
      _id: req.params.id,
      owner: req.user._id,
      ...READY_STATUS_FILTER,
    });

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

export async function renameFile(req, res, next) {
  try {
    const rawName = req.body?.originalName;
    if (typeof rawName !== 'string' || !rawName.trim()) {
      return res.status(400).json({ error: 'A non-empty file name is required.' });
    }

    const originalName = sanitizeOriginalName(rawName);
    const typeCheck = validateFileType(originalName, 'text/plain');
    if (!typeCheck.ok) {
      return res.status(400).json({ error: typeCheck.reason, code: 'INVALID_FILE_TYPE' });
    }

    const fileDoc = await File.findOneAndUpdate(
      { _id: req.params.id, owner: req.user._id, ...READY_STATUS_FILTER },
      { $set: { originalName } },
      { new: true, runValidators: true }
    );

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found.' });
    }

    return res.status(200).json({ file: fileDoc.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
}

// Step 1 of 3-step presigned upload: validate type, size, and quota, then return short-lived PUT URL
export async function initUpload(req, res, next) {
  try {
    const { fileName, mimeType, size } = req.body || {};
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
      if (headErr.name === 'NotFound' || headErr.name === 'NoSuchKey' || headErr.$metadata?.httpStatusCode === 404) {
        return res.status(400).json({
          error: 'File was not found in storage. Complete the upload before confirming.',
          code: 'UPLOAD_NOT_FOUND',
        });
      }
      throw headErr;
    }

    const actualSize = Number(head.ContentLength || 0);
    if (actualSize <= 0 || actualSize > limits.maxUploadSizeBytes || actualSize !== fileDoc.size) {
      await client
        .send(new DeleteObjectCommand({ Bucket: fileDoc.s3Bucket, Key: fileDoc.s3Key }))
        .catch(() => {});
      await fileDoc.deleteOne().catch(() => {});
      return res.status(400).json({
        error: 'Uploaded file size did not match declared size or exceeded limits. Upload discarded.',
        code: 'SIZE_MISMATCH',
      });
    }

    fileDoc.status = 'ready';
    fileDoc.size = actualSize;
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
        originalName,
        s3Key,
        s3Bucket: bucket,
        storageProvider: provider,
        status: 'ready',
        mimeType: typeCheck.mimeType,
        size: req.file.size,
      });
    } catch (dbErr) {
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: s3Key }));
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

export async function getDownloadUrl(req, res, next) {
  try {
    const fileDoc = await File.findOne({
      _id: req.params.id,
      owner: req.user._id,
      ...READY_STATUS_FILTER,
    });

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

    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: fileDoc.s3Bucket,
          Key: fileDoc.s3Key,
        })
      );
    } catch (delErr) {
      if (delErr.name !== 'NoSuchKey' && delErr.name !== 'NotFound') {
        throw delErr;
      }
    }

    await fileDoc.deleteOne();

    return res.status(200).json({
      message: 'File deleted successfully.',
      id: fileDoc._id,
    });
  } catch (err) {
    return next(err);
  }
}
