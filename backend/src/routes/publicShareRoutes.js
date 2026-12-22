import { Router } from 'express';
import {
  getPublicShareInfo,
  getPublicSharePreview,
  streamPublicShareContent,
  getPublicShareDownload,
} from '../controllers/shareController.js';

const router = Router();

router.get('/:token', getPublicShareInfo);
router.get('/:token/preview', getPublicSharePreview);
router.get('/:token/content', streamPublicShareContent);
router.get('/:token/download', getPublicShareDownload);

export default router;
