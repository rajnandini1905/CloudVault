import mongoose from 'mongoose';

const shareLinkSchema = new mongoose.Schema(
  {
    fileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'File',
      required: true,
      index: true,
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    // Store only a SHA-256 hash of the random bearer token so DB reads cannot leak active links
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },
    // Safe non-secret hint so owners can identify individual links in management views
    tokenHint: {
      type: String,
      required: true,
      maxlength: 16,
    },
    label: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    permission: {
      type: String,
      enum: ['view', 'download'],
      default: 'view',
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    accessCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastAccessedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

shareLinkSchema.index({ owner: 1, createdAt: -1 });
shareLinkSchema.index({ owner: 1, fileId: 1, isRevoked: 1 });

shareLinkSchema.methods.getStatus = function getStatus() {
  if (this.isRevoked) return 'revoked';
  if (this.expiresAt && this.expiresAt.getTime() <= Date.now()) return 'expired';
  return 'active';
};

shareLinkSchema.methods.toSafeJSON = function toSafeJSON(fileDoc = null) {
  const status = this.getStatus();
  return {
    id: this._id,
    fileId: fileDoc ? fileDoc._id : this.fileId,
    fileName: fileDoc ? fileDoc.originalName : undefined,
    mimeType: fileDoc ? fileDoc.mimeType : undefined,
    size: fileDoc ? fileDoc.size : undefined,
    fileTrashed: fileDoc ? Boolean(fileDoc.isTrashed) : undefined,
    tokenHint: this.tokenHint,
    label: this.label || '',
    permission: this.permission,
    status,
    isRevoked: Boolean(this.isRevoked),
    revokedAt: this.revokedAt || null,
    expiresAt: this.expiresAt || null,
    accessCount: this.accessCount || 0,
    lastAccessedAt: this.lastAccessedAt || null,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const ShareLink = mongoose.model('ShareLink', shareLinkSchema);
