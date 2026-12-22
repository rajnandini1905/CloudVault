import multer from 'multer';

const maxMb = Math.max(Number(process.env.MAX_UPLOAD_SIZE_MB) || 25, 1);

export const uploadSingleFile = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxMb * 1024 * 1024,
    files: 1,
  },
}).single('file');

export const MAX_UPLOAD_SIZE_MB = maxMb;
