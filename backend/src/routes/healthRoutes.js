import { Router } from 'express';
import { getMongoStatus } from '../config/db.js';
import { getS3Status, getStorageLimits } from '../config/s3.js';

const router = Router();

router.get('/', (req, res) => {
  const mongodb = getMongoStatus();
  const storage = getS3Status();
  const limits = getStorageLimits();
  const jwtConfigured = Boolean((process.env.JWT_SECRET || '').trim());

  res.status(200).json({
    service: 'cloudvault-backend',
    status: 'ok',
    timestamp: new Date().toISOString(),
    components: {
      api: 'online',
      mongodb,
      jwtConfigured,
      storageProvider: storage.provider,
      storageConfigured: storage.configured,
      storageMode: storage.mode,
      s3Configured: storage.configured,
      ...(storage.configured
        ? { storageCredentialSource: storage.credentialSource }
        : { storageMessage: storage.reason, s3Message: storage.reason }),
    },
    limits: {
      maxUploadSizeMB: limits.maxUploadSizeMB,
      userQuotaMB: limits.userQuotaMB,
      appQuotaMB: limits.appQuotaMB,
      allowedMimeTypes: limits.allowedMimeTypes,
    },
  });
});

export default router;
