import mongoose from 'mongoose';

const folderSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Folder name is required'],
      trim: true,
      minlength: [1, 'Folder name cannot be empty'],
      maxlength: [120, 'Folder name cannot exceed 120 characters'],
    },
    nameLower: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    parentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Folder',
      default: null,
      index: true,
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
  },
  {
    timestamps: true,
  }
);

folderSchema.pre('validate', function normalizeFolderName(next) {
  if (typeof this.name === 'string') {
    this.name = this.name.trim();
    this.nameLower = this.name.toLowerCase();
  }
  next();
});

// Prevent duplicate active sibling folder names (case-insensitive) while allowing duplicates in Trash
folderSchema.index(
  { owner: 1, parentId: 1, nameLower: 1 },
  {
    unique: true,
    partialFilterExpression: { isTrashed: false },
  }
);

folderSchema.index({ owner: 1, isTrashed: 1, parentId: 1, nameLower: 1 });

folderSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    name: this.name,
    parentId: this.parentId || null,
    isStarred: Boolean(this.isStarred),
    isTrashed: Boolean(this.isTrashed),
    trashedAt: this.trashedAt || null,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const Folder = mongoose.model('Folder', folderSchema);
