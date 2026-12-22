import { Router } from 'express';
import { register, login, getMe } from '../controllers/authController.js';
import { protect, requireDatabase } from '../middleware/auth.js';

const router = Router();

router.post('/register', requireDatabase, register);
router.post('/login', requireDatabase, login);
router.get('/me', protect, getMe);

export default router;
