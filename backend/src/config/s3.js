import https from 'node:https';
import { S3Client } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';

let cachedClient = null;
let cachedConfigSignature = '';

const DEFAULT_ALLOWED_MIME_TYPES = [
  'image/',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-tar',
  'application/gzip',
  'application/x-7z-compressed',
  'application/x-rar-compressed',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
];

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.msi',
  '.bat',
  '.cmd',
  '.com',
  '.scr',
  '.pif',
  '.dll',
  '.ps1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.sh',
]);

export function getAllowedMimeTypes() {
  const raw = (process.env.ALLOWED_MIME_TYPES || '').trim();
  if (!raw) return DEFAULT_ALLOWED_MIME_TYPES;
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function getStorageLimits() {
  const maxUploadSizeMB = Math.max(Number(process.env.MAX_UPLOAD_SIZE_MB) || 25, 1);
  const userQuotaMB = Math.max(Number(process.env.USER_STORAGE_QUOTA_MB) || 500, maxUploadSizeMB);
  const appQuotaMB = Math.max(Number(process.env.APP_STORAGE_QUOTA_MB) || 8192, userQuotaMB);

  return {
    maxUploadSizeMB,
    maxUploadSizeBytes: maxUploadSizeMB * 1024 * 1024,
    userQuotaMB,
    userLimitBytes: userQuotaMB * 1024 * 1024,
    appQuotaMB,
    appLimitBytes: appQuotaMB * 1024 * 1024,
    allowedMimeTypes: getAllowedMimeTypes(),
  };
}

export function validateFileType(fileName, mimeType) {
  const lowerName = String(fileName || '').toLowerCase();
  const lastDot = lowerName.lastIndexOf('.');
  if (lastDot !== -1) {
    const ext = lowerName.slice(lastDot);
    if (BLOCKED_EXTENSIONS.has(ext)) {
      return {
        ok: false,
        reason: `Executable or script file type (${ext}) is not allowed.`,
      };
    }
  }

  const normalizedMime = String(mimeType || 'application/octet-stream').trim().toLowerCase();
  const allowed = getAllowedMimeTypes();
  const matched = allowed.some((rule) =>
    rule.endsWith('/') || rule.endsWith('.')
      ? normalizedMime.startsWith(rule)
      : normalizedMime === rule
  );

  if (!matched) {
    return {
      ok: false,
      reason: `File type "${normalizedMime}" is not permitted.`,
    };
  }

  return { ok: true, mimeType: normalizedMime };
}

export function getStorageProvider() {
  const raw = (process.env.STORAGE_PROVIDER || 'b2').trim().toLowerCase();
  return raw === 's3' ? 's3' : 'b2';
}

export function getS3Config() {
  const provider = getStorageProvider();
  const presignedUrlExpiresIn = Math.min(
    Math.max(Number(process.env.PRESIGNED_URL_EXPIRES_IN || process.env.S3_PRESIGNED_URL_EXPIRES_IN) || 300, 30),
    3600
  );

  if (provider === 'b2') {
    const region = (process.env.B2_REGION || '').trim();
    const rawEndpoint = (process.env.B2_ENDPOINT || '').trim();
    const endpoint = (
      rawEndpoint ||
      (region ? `https://s3.${region}.backblazeb2.com` : '')
    ).trim();
    const bucket = (process.env.B2_BUCKET_NAME || '').trim();
    const accessKeyId = (process.env.B2_KEY_ID || '').trim();
    const secretAccessKey = (process.env.B2_APPLICATION_KEY || '').trim();

    const hasExplicitCredentials = Boolean(accessKeyId && secretAccessKey);
    const partialCredentials =
      (Boolean(accessKeyId) && !secretAccessKey) ||
      (!accessKeyId && Boolean(secretAccessKey));

    const configured =
      Boolean(region && endpoint && bucket && hasExplicitCredentials) && !partialCredentials;

    return {
      provider: 'b2',
      label: 'Backblaze B2',
      region,
      endpoint,
      bucket,
      accessKeyId,
      secretAccessKey,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      hasExplicitCredentials,
      partialCredentials,
      presignedUrlExpiresIn,
      configured,
    };
  }

  const region = (process.env.AWS_REGION || '').trim();
  const bucket = (process.env.AWS_S3_BUCKET || '').trim();
  const accessKeyId = (process.env.AWS_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.AWS_SECRET_ACCESS_KEY || '').trim();

  const hasExplicitCredentials = Boolean(accessKeyId && secretAccessKey);
  const partialCredentials =
    (Boolean(accessKeyId) && !secretAccessKey) ||
    (!accessKeyId && Boolean(secretAccessKey));

  const configured = Boolean(region && bucket) && !partialCredentials;

  return {
    provider: 's3',
    label: 'AWS S3',
    region,
    endpoint: '',
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: false,
    hasExplicitCredentials,
    partialCredentials,
    presignedUrlExpiresIn,
    configured,
  };
}

export function getS3Status() {
  const cfg = getS3Config();

  if (cfg.partialCredentials) {
    return {
      configured: false,
      provider: cfg.provider,
      mode: 'unconfigured',
      reason:
        cfg.provider === 'b2'
          ? 'Incomplete Backblaze B2 credentials: set both B2_KEY_ID and B2_APPLICATION_KEY in backend/.env.'
          : 'Incomplete AWS credentials: both AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set together.',
    };
  }

  if (cfg.provider === 'b2') {
    if (!cfg.region || !cfg.endpoint || !cfg.bucket || !cfg.hasExplicitCredentials) {
      return {
        configured: false,
        provider: 'b2',
        mode: 'unconfigured',
        reason:
          'Backblaze B2 is not configured yet. Set B2_BUCKET_NAME, B2_ENDPOINT, B2_REGION, B2_KEY_ID, and B2_APPLICATION_KEY in backend/.env.',
      };
    }

    return {
      configured: true,
      provider: 'b2',
      mode: 'presigned',
      credentialSource: 'b2_application_key',
    };
  }

  if (!cfg.region || !cfg.bucket) {
    return {
      configured: false,
      provider: 's3',
      mode: 'unconfigured',
      reason:
        'AWS S3 is not configured yet. Set AWS_REGION and AWS_S3_BUCKET in backend/.env.',
    };
  }

  return {
    configured: true,
    provider: 's3',
    mode: 'presigned',
    credentialSource: cfg.hasExplicitCredentials ? 'environment' : 'default_chain_or_iam_role',
  };
}

export function getS3Client() {
  const cfg = getS3Config();

  if (!cfg.configured) {
    const status = getS3Status();
    const err = new Error(status.reason);
    err.statusCode = 503;
    err.code = cfg.provider === 'b2' ? 'B2_NOT_CONFIGURED' : 'S3_NOT_CONFIGURED';
    throw err;
  }

  const signature = `${cfg.provider}|${cfg.region}|${cfg.endpoint}|${cfg.bucket}|${cfg.hasExplicitCredentials ? 'env' : 'chain'}`;

  if (!cachedClient || cachedConfigSignature !== signature) {
    const options = {
      region: cfg.region,
      forcePathStyle: cfg.forcePathStyle,
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 10000,
        requestTimeout: 20000,
        httpsAgent: new https.Agent({
          keepAlive: true,
          family: 4,
          timeout: 15000,
        }),
      }),
    };

    if (cfg.endpoint) {
      options.endpoint = cfg.endpoint;
    }

    if (cfg.requestChecksumCalculation) {
      options.requestChecksumCalculation = cfg.requestChecksumCalculation;
    }

    if (cfg.responseChecksumValidation) {
      options.responseChecksumValidation = cfg.responseChecksumValidation;
    }

    if (cfg.hasExplicitCredentials) {
      options.credentials = {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      };
    }

    cachedClient = new S3Client(options);
    cachedConfigSignature = signature;
  }

  return {
    client: cachedClient,
    bucket: cfg.bucket,
    provider: cfg.provider,
    label: cfg.label,
    presignedUrlExpiresIn: cfg.presignedUrlExpiresIn,
  };
}

export function requireS3Configured(req, res, next) {
  const status = getS3Status();
  if (!status.configured) {
    return res.status(503).json({
      error: status.reason,
      code: status.provider === 'b2' ? 'B2_NOT_CONFIGURED' : 'S3_NOT_CONFIGURED',
    });
  }
  return next();
}
