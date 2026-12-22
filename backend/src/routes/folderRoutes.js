import { Router } from 'express';
import {
  listFolders,
  createFolder,
  updateFolder,
  trashFolder,
  restoreFolder,
  deleteFolderPermanently,
} from '../controllers/folderController.js';
import { protect } from '../middleware/auth.js';

const router = Router();

router.use(protect);

router.get('/', listFolders);
router.post('/', createFolder);
router.patch('/:id', updateFolder);
router.post('/:id/trash', trashFolder);
router.post('/:id/restore', restoreFolder);
router.delete('/:id', deleteFolderPermanently);

export default router;
