function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

const NAV_ITEMS = [
  { id: 'drive', label: 'My Drive', icon: '⌂' },
  { id: 'recent', label: 'Recent', icon: '◷' },
  { id: 'starred', label: 'Starred', icon: '★' },
  { id: 'shares', label: 'Shared Links', icon: '↗' },
  { id: 'trash', label: 'Trash', icon: '⌫' },
];

export function Sidebar({
  activeView,
  onSelectView,
  onNewFolder,
  onTriggerUpload,
  uploading,
  quota,
  mobileOpen,
  onCloseMobile,
}) {
  const pct =
    quota?.userLimitBytes > 0
      ? Math.min(Math.round(((quota.userUsedBytes || 0) / quota.userLimitBytes) * 100), 100)
      : 0;

  return (
    <>
      {mobileOpen && (
        <div className="sidebar-backdrop" onClick={onCloseMobile} aria-hidden="true" />
      )}
      <aside className={`drive-sidebar ${mobileOpen ? 'open' : ''}`} aria-label="Drive navigation">
        <div className="sidebar-cta-group">
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={uploading || activeView === 'trash'}
            onClick={() => {
              onTriggerUpload();
              onCloseMobile();
            }}
          >
            {uploading ? 'Uploading…' : '+ Upload file'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-block"
            disabled={activeView === 'trash'}
            onClick={() => {
              onNewFolder();
              onCloseMobile();
            }}
          >
            + New folder
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`sidebar-link ${activeView === item.id ? 'active' : ''}`}
              aria-current={activeView === item.id ? 'page' : undefined}
              onClick={() => {
                onSelectView(item.id);
                onCloseMobile();
              }}
            >
              <span className="sidebar-icon" aria-hidden="true">
                {item.icon}
              </span>
              <span className="sidebar-label">{item.label}</span>
              {item.id === 'trash' && quota?.trashCount > 0 && (
                <span className="sidebar-count">{quota.trashCount}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-storage">
          <div className="sidebar-storage-title">Storage used</div>
          <div className="quota-bar" aria-label="Personal storage usage">
            <div className={`quota-fill ${pct >= 85 ? 'warn' : ''}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="sidebar-storage-sub">
            {formatBytes(quota?.userUsedBytes || 0)} of {formatBytes(quota?.userLimitBytes || 0)} ({pct}%)
          </div>
          {quota?.trashBytes > 0 && (
            <div className="sidebar-storage-trash">
              Includes {formatBytes(quota.trashBytes)} in Trash
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
