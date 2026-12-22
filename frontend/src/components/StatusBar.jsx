export function StatusBar({ health, healthError }) {
  if (healthError) {
    return (
      <div className="status-bar">
        <div className="container status-items">
          <span className="status-chip">
            <span className="dot err" />
            API: unreachable
          </span>
          <span style={{ color: 'var(--danger)' }}>{healthError}</span>
        </div>
      </div>
    );
  }

  if (!health) {
    return (
      <div className="status-bar">
        <div className="container status-items">
          <span className="status-chip">
            <span className="dot" />
            Checking system status…
          </span>
        </div>
      </div>
    );
  }

  const c = health.components || {};
  const dbEngine = 'MongoDB';
  const dbStatus = c.mongodb || c.database || 'unknown';
  const jwtConfigured = Boolean(c.jwtConfigured);
  const storageConfigured = Boolean(c.storageConfigured ?? c.s3Configured);
  const providerLabel = c.storageProvider === 's3' ? 'AWS S3' : 'Backblaze B2';
  const modeLabel =
    c.storageMode === 'presigned'
      ? 'presigned URLs'
      : storageConfigured
        ? 'configured'
        : 'not configured';

  return (
    <div className="status-bar">
      <div className="container status-items">
        <span className="status-chip">
          <span className="dot ok" />
          API: online
        </span>
        <span className="status-chip">
          <span className={`dot ${dbStatus === 'connected' ? 'ok' : 'warn'}`} />
          {dbEngine}: {dbStatus}
        </span>
        <span className="status-chip">
          <span className={`dot ${jwtConfigured ? 'ok' : 'warn'}`} />
          Auth: {jwtConfigured ? 'JWT ready' : 'not set'}
        </span>
        <span className="status-chip">
          <span className={`dot ${storageConfigured ? 'ok' : 'warn'}`} />
          {providerLabel}: {modeLabel}
        </span>
      </div>
    </div>
  );
}
