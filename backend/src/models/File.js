import mongoose from 'mongoose';

const fileSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    folderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Folder',
      default: null,
      index: true,
    },
    originalName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    s3Key: {
      type: String,
      required: true,
      unique: true,
    },
    s3Bucket: {
      type: String,
      required: true,
    },
    storageProvider: {
      type: String,
      enum: ['b2', 's3'],
      default: 'b2',
    },
    status: {
      type: String,
      enum: ['pending', 'ready'],
      default: 'ready',
      index: true,
    },
    mimeType: {
      type: String,
      required: true,
      default: 'application/octet-stream',
    },
    size: {
      type: Number,
      required: true,
      min: 0,
    },
    isStarred: {
      type: Boolean,
      default: false,
      index: true,
    },
    isTrashed: {
      type: Boolean,
      default: false,
      index: true,
    },
    trashedAt: {
      type: Date,
      default: null,
    },
    lastAccessedAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

fileSchema.index({ owner: 1, createdAt: -1 });
fileSchema.index({ owner: 1, isTrashed: 1, folderId: 1 });
fileSchema.index({ owner: 1, isStarred: 1, isTrashed: 1 });
fileSchema.index({ owner: 1, lastAccessedAt: -1 });

fileSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    folderId: this.folderId || null,
    originalName: this.originalName,
    storageProvider: this.storageProvider || 'b2',
    status: this.status || 'ready',
    mimeType: this.mimeType,
    size: this.size,
    isStarred: Boolean(this.isStarred),
    isTrashed: Boolean(this.isTrashed),
    trashedAt: this.trashedAt || null,
    lastAccessedAt: this.lastAccessedAt || this.updatedAt || this.createdAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const File = mongoose.model('File', fileSchema);
