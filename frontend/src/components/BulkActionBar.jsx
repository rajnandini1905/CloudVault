export function BulkActionBar({
  selectedCount,
  view,
  busy,
  onClear,
  onStar,
  onUnstar,
  onMove,
  onTrash,
  onRestore,
  onDeletePermanent,
}) {
  if (selectedCount === 0) return null;

  return (
    <div className="bulk-bar" role="region" aria-label="Bulk actions">
      <div className="bulk-summary">
        <strong>{selectedCount}</strong> selected
        <button type="button" className="bulk-clear" onClick={onClear}>
          Clear
        </button>
      </div>

      <div className="bulk-actions">
        {view !== 'trash' ? (
          <>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onStar}>
              ★ Star
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={onUnstar}
            >
              Unstar
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onMove}>
              Move
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost btn-sm"
              disabled={busy}
              onClick={onTrash}
            >
              Move to Trash
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={onRestore}
            >
              Restore
            </button>
            <button
              type="button"
              className="btn btn-danger-solid btn-sm"
              disabled={busy}
              onClick={onDeletePermanent}
            >
              Delete permanently
            </button>
          </>
        )}
      </div>
    </div>
  );
}
