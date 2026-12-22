import mongoose from 'mongoose';

export function getMongoStatus() {
  const states = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  return states[mongoose.connection.readyState] || 'unknown';
}

export function isLocalMongoUri(uri = process.env.MONGODB_URI || '') {
  return /:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(String(uri).trim());
}

export async function connectDB(uri) {
  if (!uri) {
    throw new Error(
      'MONGODB_URI is not set. Add it to backend/.env before connecting to MongoDB.'
    );
  }

  mongoose.set('strictQuery', true);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
  });

  console.log(`MongoDB connected: ${mongoose.connection.host}`);
}
