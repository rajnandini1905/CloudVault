import { useEffect, useState } from 'react';
import { api, resolveApiUrl } from '../api/client';

function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatDate(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PublicSharePage({ token }) {
  const [info, setInfo] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');

    async function load() {
      try {
        const meta = await api.getPublicShare(token);
        if (!active) return;
        setInfo(meta);

        const prev = await api.getPublicSharePreview(token);
        if (!active) return;
        setPreview(prev);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [token]);

  async function handleDownload() {
    setDownloading(true);
    setError('');
    try {
      const { url } = await api.getPublicShareDownload(token);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  }

  const canDownload = info?.share?.permission === 'download';

  return (
    <div className="public-share-shell">
      <header className="navbar">
        <div className="container navbar-inner">
          <a href="/" className="brand" style={{ textDecoration: 'none' }}>
            <span className="brand-mark">CV</span>
            <span>CloudVault Shared File</span>
          </a>
          <a href="/" className="btn btn-secondary btn-sm">
            Go to CloudVault
          </a>
        </div>
      </header>

      <main className="container" style={{ padding: '28px 20px 48px', flex: 1 }}>
        {loading ? (
          <div className="card empty-state">Loading shared file…</div>
        ) : error && !info ? (
          <div className="card public-error-card">
            <h2>Share link unavailable</h2>
            <p>{error}</p>
            <a href="/" className="btn btn-primary btn-sm">
              Back to CloudVault
            </a>
          </div>
        ) : (
          <div className="card public-share-card">
            <div className="public-share-header">
              <div>
                <h1 className="public-share-title">{info.file.originalName}</h1>
                <div className="public-share-meta">
                  <span>{info.file.mimeType}</span>
                  <span>·</span>
                  <span>{formatBytes(info.file.size)}</span>
                  <span>·</span>
                  <span className="share-perm-pill">
                    {canDownload ? 'View + Download' : 'View only'}
                  </span>
                  {info.share.expiresAt && (
                    <>
                      <span>·</span>
                      <span>Expires {formatDate(info.share.expiresAt)}</span>
                    </>
                  )}
                </div>
              </div>

              {canDownload && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={downloading}
                  onClick={handleDownload}
                >
                  {downloading ? 'Preparing download…' : 'Download file'}
                </button>
              )}
            </div>

            {!canDownload && (
              <div className="alert info view-only-note">
                View-only link: the download option is disabled. Content displayed in your browser
                may still be saved, printed, or screenshotted.
              </div>
            )}

            {error && <div className="alert error">{error}</div>}

            <div className="preview-body public-preview-body">
              {!preview?.previewable ? (
                <div className="preview-unsupported">
                  <div className="preview-unsupported-icon" aria-hidden="true">
                    📄
                  </div>
                  <h4>Preview not available for this file type</h4>
                  <p>
                    {canDownload
                      ? 'This format cannot be previewed in the browser. Use the Download button to save it.'
                      : 'This format cannot be previewed in the browser, and the owner set this link to view-only.'}
                  </p>
                  {canDownload && (
                    <button type="button" className="btn btn-primary" onClick={handleDownload}>
                      Download {info.file.originalName}
                    </button>
                  )}
                </div>
              ) : preview.kind === 'image' ? (
                <div className="preview-image-wrap">
                  <img
                    src={resolveApiUrl(preview.url)}
                    alt={preview.fileName}
                    className="preview-image"
                  />
                </div>
              ) : preview.kind === 'pdf' ? (
                <iframe
                  src={
                    canDownload
                      ? resolveApiUrl(preview.url)
                      : `${resolveApiUrl(preview.url)}#toolbar=0&navpanes=0`
                  }
                  title={`Preview of ${preview.fileName}`}
                  className="preview-pdf-frame"
                />
              ) : preview.kind === 'text' ? (
                <div className="preview-text-wrap">
                  {preview.truncated && (
                    <div className="alert warning" style={{ marginBottom: 10 }}>
                      Showing the first 512 KB of this file.
                      {canDownload ? ' Download to view the full content.' : ''}
                    </div>
                  )}
                  <pre className="preview-text">{preview.text}</pre>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </main>

      <footer className="footer">
        Shared securely via CloudVault · Private Backblaze B2 storage
      </footer>
    </div>
  );
}
