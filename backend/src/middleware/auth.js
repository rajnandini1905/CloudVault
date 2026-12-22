import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User } from '../models/User.js';

export function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret) {
    const err = new Error(
      'JWT_SECRET is not configured on the server. Set JWT_SECRET in backend/.env.'
    );
    err.statusCode = 503;
    err.code = 'JWT_NOT_CONFIGURED';
    throw err;
  }
  return secret;
}

export function requireDatabase(req, res, next) {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      error:
        'Database is not connected. Verify MONGODB_URI and ensure MongoDB is running.',
      code: 'DB_NOT_CONNECTED',
    });
  }
  return next();
}

export async function protect(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'Authentication required. Provide a valid Bearer token.',
      });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: 'Authentication token is missing.' });
    }

    const secret = getJwtSecret();
    const decoded = jwt.verify(token, secret);

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'Database is not connected. Cannot verify user session.',
        code: 'DB_NOT_CONNECTED',
      });
    }

    const user = await User.findById(decoded.sub);
    if (!user) {
      return res.status(401).json({ error: 'User account no longer exists.' });
    }

    req.user = user;
    return next();
  } catch (err) {
    if (err.code === 'JWT_NOT_CONFIGURED') {
      return next(err);
    }
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    if (err.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Invalid authentication token.' });
    }
    return next(err);
  }
}
