import { useMemo, useState } from 'react';

function collectDisabledIds(folders, movingFolderIds) {
  const disabled = new Set(movingFolderIds.map(String));
  const childrenByParent = new Map();

  for (const f of folders) {
    const pKey = f.parentId ? String(f.parentId) : 'root';
    if (!childrenByParent.has(pKey)) childrenByParent.set(pKey, []);
    childrenByParent.get(pKey).push(String(f.id));
  }

  const stack = [...disabled];
  while (stack.length > 0) {
    const curr = stack.pop();
    const kids = childrenByParent.get(curr) || [];
    for (const kid of kids) {
      if (!disabled.has(kid)) {
        disabled.add(kid);
        stack.push(kid);
      }
    }
  }

  return disabled;
}

function buildTreeRows(folders, parentKey = 'root', depth = 0, out = []) {
  const list = folders
    .filter((f) => (f.parentId ? String(f.parentId) : 'root') === parentKey)
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const folder of list) {
    out.push({ folder, depth });
    buildTreeRows(folders, String(folder.id), depth + 1, out);
  }
  return out;
}

export function MoveModal({
  title = 'Move items',
  allFolders,
  movingFolderIds = [],
  currentParentId = null,
  submitting,
  onClose,
  onSubmit,
}) {
  const [selectedId, setSelectedId] = useState(currentParentId || 'root');

  const disabledIds = useMemo(
    () => collectDisabledIds(allFolders, movingFolderIds),
    [allFolders, movingFolderIds]
  );

  const treeRows = useMemo(() => buildTreeRows(allFolders), [allFolders]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-modal-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3 id="move-modal-title">{title}</h3>
          <button type="button" className="alert-close" aria-label="Close modal" onClick={onClose}>
            ×
          </button>
        </div>

        <p className="move-hint">Choose a destination folder in your drive:</p>

        <div className="move-tree" role="listbox" aria-label="Destination folders">
          <button
            type="button"
            className={`move-option ${selectedId === 'root' ? 'selected' : ''}`}
            onClick={() => setSelectedId('root')}
          >
            <span>⌂ My Drive (root)</span>
          </button>

          {treeRows.map(({ folder, depth }) => {
            const idStr = String(folder.id);
            const isDisabled = disabledIds.has(idStr);
            return (
              <button
                key={idStr}
                type="button"
                disabled={isDisabled}
                className={`move-option ${selectedId === idStr ? 'selected' : ''}`}
                style={{ paddingLeft: `${14 + depth * 18}px` }}
                title={isDisabled ? 'Cannot move a folder into itself or its subfolder' : folder.name}
                onClick={() => setSelectedId(idStr)}
              >
                <span>📁 {folder.name}</span>
                {isDisabled && <span className="move-disabled-tag">unavailable</span>}
              </button>
            );
          })}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={submitting}
            onClick={() => onSubmit(selectedId === 'root' ? null : selectedId)}
          >
            {submitting ? 'Moving…' : 'Move here'}
          </button>
        </div>
      </div>
    </div>
  );
}
