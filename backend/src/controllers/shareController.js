import crypto from 'crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ShareLink } from '../models/ShareLink.js';
import { File } from '../models/File.js';
import { getS3Client } from '../config/s3.js';
import { isValidObjectId } from './folderController.js';
import {
  classifyPreview,
  MAX_TEXT_PREVIEW_BYTES,
  streamBodyToStringLimited,
} from '../utils/preview.js';

const READY_STATUS_FILTER = {
  $or: [{ status: 'ready' }, { status: { $exists: false } }],
};

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function buildPublicShareBaseUrl(req) {
  const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const requestOrigin = (req.get('origin') || '').trim().replace(/\/$/, '');
  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    return requestOrigin;
  }
  return allowedOrigins[0] || 'http://localhost:5173';
}

function parseExpiry(rawExpiresAt) {
  if (rawExpiresAt === undefined || rawExpiresAt === null || rawExpiresAt === '') {
    return null;
  }
  const parsed = new Date(rawExpiresAt);
  if (Number.isNaN(parsed.getTime())) {
    const err = new Error('Invalid expiration date.');
    err.statusCode = 400;
    err.code = 'INVALID_EXPIRY';
    throw err;
  }
  if (parsed.getTime() <= Date.now()) {
    const err = new Error('Expiration date must be in the future.');
    err.statusCode = 400;
    err.code = 'EXPIRY_IN_PAST';
    throw err;
  }
  return parsed;
}

function buildSafeDisposition(dispositionType, fileName) {
  const safeName = String(fileName || 'file').replace(/[\r\n\0"\\]/g, '_');
  const encodedName = encodeURIComponent(String(fileName || 'file'));
  return `${dispositionType}; filename="${safeName}"; filename*=UTF-8''${encodedName}`;
}

async function resolveActivePublicShare(rawToken) {
  const token = String(rawToken || '').trim();
  if (!/^[A-Za-z0-9_-]{24,128}$/.test(token)) {
    const err = new Error('Share link is invalid.');
    err.statusCode = 404;
    err.code = 'SHARE_NOT_FOUND';
    throw err;
  }

  const share = await ShareLink.findOne({ tokenHash: hashToken(token) });
  if (!share) {
    const err = new Error('Share link not found.');
    err.statusCode = 404;
    err.code = 'SHARE_NOT_FOUND';
    throw err;
  }

  if (share.isRevoked) {
    const err = new Error('This share link has been revoked by its owner.');
    err.statusCode = 410;
    err.code = 'SHARE_REVOKED';
    throw err;
  }

  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) {
    const err = new Error('This share link has expired.');
    err.statusCode = 410;
    err.code = 'SHARE_EXPIRED';
    throw err;
  }

  const fileDoc = await File.findOne({
    _id: share.fileId,
    owner: share.owner,
    isTrashed: { $ne: true },
    ...READY_STATUS_FILTER,
  });

  if (!fileDoc) {
    const err = new Error('This shared file is no longer available.');
    err.statusCode = 404;
    err.code = 'FILE_UNAVAILABLE';
    throw err;
  }

  return { share, fileDoc };
}

// === Authenticated owner endpoints ===

export async function createShareLink(req, res, next) {
  try {
    const fileId = req.params.id;
    if (!isValidObjectId(fileId)) {
      return res.status(400).json({ error: 'Invalid file identifier.' });
    }

    const fileDoc = await File.findOne({
      _id: fileId,
      owner: req.user._id,
      isTrashed: { $ne: true },
      ...READY_STATUS_FILTER,
    });

    if (!fileDoc) {
      return res.status(404).json({ error: 'File not found or currently in Trash.' });
    }

    const permission = req.body?.permission === 'download' ? 'download' : 'view';
    const expiresAt = parseExpiry(req.body?.expiresAt);
    const label = String(req.body?.label || '').trim().slice(0, 80);

    // 256-bit cryptographically secure random bearer token
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const tokenHint = rawToken.slice(0, 8);

    const share = await ShareLink.create({
      fileId: fileDoc._id,
      owner: req.user._id,
      tokenHash,
      tokenHint,
      label,
      permission,
      expiresAt,
    });

    const shareUrl = `${buildPublicShareBaseUrl(req)}/s/${rawToken}`;

    return res.status(201).json({
      share: share.toSafeJSON(fileDoc),
      shareUrl,
      token: rawToken,
    });
  } catch (err) {
    return next(err);
  }
}

export async function listOwnerShares(req, res, next) {
  try {
    const filter = { owner: req.user._id };
    if (req.query.fileId) {
      if (!isValidObjectId(req.query.fileId)) {
        return res.status(400).json({ error: 'Invalid file identifier.' });
      }
      filter.fileId = req.query.fileId;
    }

    const shares = await ShareLink.find(filter)
      .sort({ createdAt: -1 })
      .populate('fileId', 'originalName mimeType size isTrashed');

    const mapped = shares.map((share) => {
      const fileDoc = share.fileId && typeof share.fileId === 'object' ? share.fileId : null;
      return share.toSafeJSON(fileDoc);
    });

    return res.status(200).json({ shares: mapped });
  } catch (err) {
    return next(err);
  }
}

export async function updateShareLink(req, res, next) {
  try {
    const shareId = req.params.id;
    if (!isValidObjectId(shareId)) {
      return res.status(400).json({ error: 'Invalid share link identifier.' });
    }

    const share = await ShareLink.findOne({ _id: shareId, owner: req.user._id });
    if (!share) {
      return res.status(404).json({ error: 'Share link not found.' });
    }

    if (req.body?.permission !== undefined) {
      if (req.body.permission !== 'view' && req.body.permission !== 'download') {
        return res.status(400).json({ error: 'Permission must be "view" or "download".' });
      }
      share.permission = req.body.permission;
    }

    if (req.body?.expiresAt !== undefined) {
      share.expiresAt = parseExpiry(req.body.expiresAt);
    }

    if (req.body?.label !== undefined) {
      share.label = String(req.body.label || '').trim().slice(0, 80);
    }

    if (req.body?.isRevoked === true && !share.isRevoked) {
      share.isRevoked = true;
      share.revokedAt = new Date();
    }

    await share.save();
    const fileDoc = await File.findOne({ _id: share.fileId, owner: req.user._id }).lean();
    return res.status(200).json({ share: share.toSafeJSON(fileDoc) });
  } catch (err) {
    return next(err);
  }
}

export async function revokeShareLink(req, res, next) {
  try {
    const shareId = req.params.id;
    if (!isValidObjectId(shareId)) {
      return res.status(400).json({ error: 'Invalid share link identifier.' });
    }

    const share = await ShareLink.findOneAndUpdate(
      { _id: shareId, owner: req.user._id },
      { $set: { isRevoked: true, revokedAt: new Date() } },
      { new: true }
    );

    if (!share) {
      return res.status(404).json({ error: 'Share link not found.' });
    }

    const fileDoc = await File.findOne({ _id: share.fileId, owner: req.user._id }).lean();
    return res.status(200).json({
      message: 'Share link revoked immediately.',
      share: share.toSafeJSON(fileDoc),
    });
  } catch (err) {
    return next(err);
  }
}

// === Public unauthenticated share endpoints ===

export async function getPublicShareInfo(req, res, next) {
  try {
    const { share, fileDoc } = await resolveActivePublicShare(req.params.token);
    const previewInfo = classifyPreview(fileDoc.originalName, fileDoc.mimeType);

    return res.status(200).json({
      file: {
        originalName: fileDoc.originalName,
        mimeType: fileDoc.mimeType,
        size: fileDoc.size,
        updatedAt: fileDoc.updatedAt,
      },
      share: {
        permission: share.permission,
        expiresAt: share.expiresAt,
        previewable: previewInfo.previewable,
        previewKind: previewInfo.kind,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicSharePreview(req, res, next) {
  try {
    const { share, fileDoc } = await resolveActivePublicShare(req.params.token);
    const previewInfo = classifyPreview(fileDoc.originalName, fileDoc.mimeType);

    share.accessCount = (share.accessCount || 0) + 1;
    share.lastAccessedAt = new Date();
    await share.save();

    if (!previewInfo.previewable) {
      return res.status(200).json({
        previewable: false,
        kind: null,
        canDownload: share.permission === 'download',
        fileName: fileDoc.originalName,
        mimeType: fileDoc.mimeType,
        size: fileDoc.size,
      });
    }

    const { client } = getS3Client();

    // Fetch & sanitize plain text server-side so React always renders it safely without HTML execution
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
        canDownload: share.permission === 'download',
        fileName: fileDoc.originalName,
        mimeType: fileDoc.mimeType,
        size: fileDoc.size,
      });
    }

    // Never expose direct Backblaze B2 presigned URLs on public share previews.
    // Images and PDFs stream through our token-authorized /content endpoint so
    // expiry, revocation, and permissions are enforced on every request.
    return res.status(200).json({
      previewable: true,
      kind: previewInfo.kind,
      url: `/api/public/shares/${encodeURIComponent(req.params.token)}/content`,
      canDownload: share.permission === 'download',
      fileName: fileDoc.originalName,
      mimeType: fileDoc.mimeType,
      size: fileDoc.size,
    });
  } catch (err) {
    return next(err);
  }
}

function getSafeFrameAncestors() {
  const origins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((entry) => {
      try {
        const parsed = new URL(entry.trim());
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return parsed.origin;
        }
      } catch {
        // Ignore invalid origin entries so malformed env values cannot break CSP
      }
      return null;
    })
    .filter(Boolean);

  return ["'self'", ...new Set(origins)].join(' ');
}

export async function streamPublicShareContent(req, res, next) {
  const abortController = new AbortController();
  let upstreamBody = null;
  const destroyUpstream = () => {
    if (upstreamBody && typeof upstreamBody.destroy === 'function') {
      upstreamBody.destroy();
    }
  };
  const onDisconnect = () => {
    if (!res.writableEnded) {
      abortController.abort();
      destroyUpstream();
    }
  };

  req.once('aborted', onDisconnect);
  res.once('close', onDisconnect);

  try {
    const { share, fileDoc } = await resolveActivePublicShare(req.params.token);
    const previewInfo = classifyPreview(fileDoc.originalName, fileDoc.mimeType);

    if (!previewInfo.previewable || (previewInfo.kind !== 'image' && previewInfo.kind !== 'pdf')) {
      return res.status(415).json({
        error: 'Inline preview streaming is not supported for this file type.',
        code: 'UNSUPPORTED_PREVIEW_TYPE',
      });
    }

    if (abortController.signal.aborted) {
      return;
    }

    const { client } = getS3Client();
    const response = await client.send(
      new GetObjectCommand({
        Bucket: fileDoc.s3Bucket,
        Key: fileDoc.s3Key,
      }),
      { abortSignal: abortController.signal }
    );
    upstreamBody = response.Body;

    // Normalize Web ReadableStream (if ever returned) to a Node stream so files are never buffered in RAM
    const readable =
      upstreamBody && typeof upstreamBody.pipe === 'function'
        ? upstreamBody
        : upstreamBody && typeof upstreamBody.getReader === 'function'
          ? Readable.fromWeb(upstreamBody)
          : null;

    if (!readable) {
      destroyUpstream();
      return res.status(502).json({
        error: 'Unable to stream preview content from storage.',
        code: 'STORAGE_STREAM_ERROR',
      });
    }

    upstreamBody = readable;

    if (abortController.signal.aborted) {
      destroyUpstream();
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', previewInfo.contentType);
    res.setHeader('Content-Disposition', buildSafeDisposition('inline', fileDoc.originalName));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Security-Policy', `frame-ancestors ${getSafeFrameAncestors()}`);
    res.removeHeader('X-Frame-Options');
    if (response.ContentLength !== undefined) {
      res.setHeader('Content-Length', String(response.ContentLength));
    }

    // Informational only; permission is strictly enforced server-side on /download
    res.setHeader('X-CloudVault-Permission', share.permission);

    readable.once('error', (streamErr) => {
      if (abortController.signal.aborted) {
        return;
      }
      if (!res.headersSent) {
        next(streamErr);
      } else {
        res.destroy(streamErr);
      }
    });

    readable.pipe(res);
  } catch (err) {
    destroyUpstream();
    if (abortController.signal.aborted || err.name === 'AbortError') {
      return;
    }
    if (res.headersSent) {
      res.destroy(err);
      return;
    }
    return next(err);
  } finally {
    res.once('finish', () => {
      req.off('aborted', onDisconnect);
      res.off('close', onDisconnect);
    });
  }
}

export async function getPublicShareDownload(req, res, next) {
  try {
    const { share, fileDoc } = await resolveActivePublicShare(req.params.token);

    if (share.permission !== 'download') {
      return res.status(403).json({
        error: 'This share link is view-only. Downloads are disabled by the owner.',
        code: 'DOWNLOAD_DISABLED',
      });
    }

    share.accessCount = (share.accessCount || 0) + 1;
    share.lastAccessedAt = new Date();
    await share.save();

    const { client, presignedUrlExpiresIn } = getS3Client();
    const command = new GetObjectCommand({
      Bucket: fileDoc.s3Bucket,
      Key: fileDoc.s3Key,
      ResponseContentDisposition: buildSafeDisposition('attachment', fileDoc.originalName),
    });

    const url = await getSignedUrl(client, command, {
      expiresIn: Math.min(presignedUrlExpiresIn, 300),
    });

    return res.status(200).json({
      url,
      expiresIn: Math.min(presignedUrlExpiresIn, 300),
      fileName: fileDoc.originalName,
    });
  } catch (err) {
    return next(err);
  }
}
