import multer from 'multer';

const AWS_CREDENTIAL_ERROR_NAMES = new Set([
  'CredentialsProviderError',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'ExpiredToken',
  'ExpiredTokenException',
  'UnrecognizedClientException',
]);

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: `File exceeds maximum allowed size (${process.env.MAX_UPLOAD_SIZE_MB || 25} MB).`,
        code: 'FILE_TOO_LARGE',
      });
    }
    return res.status(400).json({
      error: `Upload error: ${err.message}`,
      code: err.code,
    });
  }

  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((e) => e.message);
    return res.status(400).json({
      error: messages.join('. '),
      code: 'VALIDATION_ERROR',
    });
  }

  if (err.code === 11000) {
    return res.status(409).json({
      error: 'A record with that unique value already exists.',
      code: 'DUPLICATE_KEY',
    });
  }

  if (err.name === 'CastError') {
    return res.status(400).json({
      error: 'Invalid identifier format.',
      code: 'INVALID_ID',
    });
  }

  if (AWS_CREDENTIAL_ERROR_NAMES.has(err.name) || AWS_CREDENTIAL_ERROR_NAMES.has(err.Code)) {
    return res.status(503).json({
      error:
        'Object storage credentials are missing or invalid. Check your Backblaze B2 (or S3) keys in backend/.env.',
      code: 'STORAGE_CREDENTIALS_ERROR',
    });
  }

  if (err.name === 'NoSuchBucket') {
    return res.status(503).json({
      error: 'Configured storage bucket does not exist or is inaccessible.',
      code: 'STORAGE_BUCKET_ERROR',
    });
  }

  if (err.name === 'AccessDenied') {
    return res.status(503).json({
      error:
        'Access denied by object storage. Verify API token permissions (Object Read & Write) and bucket access.',
      code: 'STORAGE_ACCESS_DENIED',
    });
  }

  if (err.name === 'NoSuchKey') {
    return res.status(404).json({
      error: 'File object was not found in storage.',
      code: 'STORAGE_OBJECT_NOT_FOUND',
    });
  }

  if (
    err.code === 'ETIMEDOUT' ||
    err.code === 'ECONNRESET' ||
    err.code === 'ECONNREFUSED' ||
    err.code === 'ENOTFOUND' ||
    err.name === 'TimeoutError' ||
    (err.name === 'AggregateError' && Array.isArray(err.errors))
  ) {
    return res.status(504).json({
      error: 'Object storage request timed out. Please retry in a moment.',
      code: 'STORAGE_TIMEOUT',
    });
  }

  if (err.statusCode) {
    return res.status(err.statusCode).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
    });
  }

  if (process.env.NODE_ENV !== 'production') {
    console.error('Unhandled error:', err);
  } else {
    console.error('Unhandled error:', err.message);
  }

  return res.status(500).json({
    error: 'Internal server error.',
  });
}
