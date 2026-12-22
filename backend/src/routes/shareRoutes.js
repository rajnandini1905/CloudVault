import { Router } from 'express';
import {
  listOwnerShares,
  updateShareLink,
  revokeShareLink,
} from '../controllers/shareController.js';
import { protect } from '../middleware/auth.js';

const router = Router();

router.use(protect);

router.get('/', listOwnerShares);
router.patch('/:id', updateShareLink);
router.post('/:id/revoke', revokeShareLink);
router.delete('/:id', revokeShareLink);

export default router;
