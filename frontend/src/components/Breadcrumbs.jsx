export function Breadcrumbs({ view, breadcrumbs, search, onNavigateRoot, onNavigateFolder }) {
  if (view === 'recent') {
    return (
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <span className="crumb-current">Recent files</span>
      </nav>
    );
  }

  if (view === 'starred') {
    return (
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <span className="crumb-current">Starred</span>
      </nav>
    );
  }

  if (view === 'trash') {
    return (
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <span className="crumb-current">Trash</span>
      </nav>
    );
  }

  if (search?.trim()) {
    return (
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <button type="button" className="crumb-btn" onClick={onNavigateRoot}>
          My Drive
        </button>
        <span className="crumb-sep">/</span>
        <span className="crumb-current">Search results for &ldquo;{search.trim()}&rdquo;</span>
      </nav>
    );
  }

  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      <button
        type="button"
        className={`crumb-btn ${breadcrumbs.length === 0 ? 'current' : ''}`}
        onClick={onNavigateRoot}
      >
        My Drive
      </button>
      {breadcrumbs.map((crumb, idx) => {
        const isLast = idx === breadcrumbs.length - 1;
        return (
          <span key={crumb.id} className="crumb-segment">
            <span className="crumb-sep">/</span>
            {isLast ? (
              <span className="crumb-current">{crumb.name}</span>
            ) : (
              <button
                type="button"
                className="crumb-btn"
                onClick={() => onNavigateFolder(crumb.id)}
              >
                {crumb.name}
              </button>
            )}
          </span>
        );
      })}
    </nav>
  );
}
