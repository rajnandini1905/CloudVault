import { useEffect, useState } from 'react';

export function FolderModal({ mode, initialName = '', submitting, onClose, onSubmit }) {
  const [name, setName] = useState(initialName);

  useEffect(() => {
    setName(initialName);
  }, [initialName]);

  const title = mode === 'rename' ? 'Rename folder' : 'New folder';
  const cta = mode === 'rename' ? 'Save name' : 'Create folder';

  function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    onSubmit(name.trim());
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-modal-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3 id="folder-modal-title">{title}</h3>
          <button type="button" className="alert-close" aria-label="Close modal" onClick={onClose}>
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="folder-name-input">Folder name</label>
            <input
              id="folder-name-input"
              className="input"
              type="text"
              required
              maxLength={120}
              placeholder="e.g. Projects"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>

          <div className="modal-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? 'Saving…' : cta}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
