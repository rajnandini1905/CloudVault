import { Router } from 'express';
import {
  listFiles,
  getFileMetadata,
  updateFile,
  trashFile,
  restoreFile,
  bulkAction,
  initUpload,
  confirmUpload,
  uploadFile,
  getPreviewUrl,
  getDownloadUrl,
  deleteFile,
} from '../controllers/fileController.js';
import { createShareLink } from '../controllers/shareController.js';
import { protect } from '../middleware/auth.js';
import { uploadSingleFile } from '../middleware/upload.js';
import { requireS3Configured } from '../config/s3.js';

const router = Router();

router.use(protect);

router.get('/', listFiles);
router.post('/bulk', bulkAction);
router.post('/init', requireS3Configured, initUpload);
router.post('/:id/confirm', requireS3Configured, confirmUpload);
router.post('/upload', requireS3Configured, uploadSingleFile, uploadFile);
router.get('/:id', getFileMetadata);
router.patch('/:id', updateFile);
router.post('/:id/trash', trashFile);
router.post('/:id/restore', restoreFile);
router.get('/:id/preview', getPreviewUrl);
router.get('/:id/download', getDownloadUrl);
router.post('/:id/shares', createShareLink);
router.delete('/:id', deleteFile);

export default router;
