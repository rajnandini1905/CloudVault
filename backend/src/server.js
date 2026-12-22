import 'dotenv/config';
import app from './app.js';
import { connectDB, isLocalMongoUri } from './config/db.js';
import { getS3Status } from './config/s3.js';

const PORT = Number(process.env.PORT) || 5000;

async function start() {
  const mongoUri = (process.env.MONGODB_URI || '').trim();
  if (mongoUri) {
    if (process.env.NODE_ENV === 'production' && isLocalMongoUri(mongoUri)) {
      console.warn(
        'Warning: NODE_ENV is production but MONGODB_URI points to localhost. Use a shared MongoDB Atlas URI for multi-user production deployment.'
      );
    }
    try {
      await connectDB(mongoUri);
    } catch (err) {
      console.warn(
        `Warning: Could not connect to MongoDB (${err.message}). Auth and file routes will return 503 until MongoDB is reachable.`
      );
    }
  } else {
    console.warn(
      'Warning: MONGODB_URI is not set. Create backend/.env from backend/.env.example.'
    );
  }

  if (!(process.env.JWT_SECRET || '').trim()) {
    console.warn(
      'Warning: JWT_SECRET is not set. Authentication routes will return 503 until configured.'
    );
  }

  const storageStatus = getS3Status();
  const providerName = storageStatus.provider === 's3' ? 'AWS S3' : 'Backblaze B2';
  if (!storageStatus.configured) {
    console.warn(`Warning: ${storageStatus.reason}`);
  } else {
    console.log(`${providerName} configured (credential source: ${storageStatus.credentialSource}).`);
  }

  app.listen(PORT, () => {
    console.log(`CloudVault API listening on http://localhost:${PORT}`);
  });
}

start();
