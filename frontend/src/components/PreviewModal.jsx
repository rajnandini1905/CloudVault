import { useEffect, useState } from 'react';
import { api } from '../api/client';

function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function PreviewModal({ file, onClose, onDownload, onAuthError }) {
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setPreview(null);

    api
      .getPreview(file.id)
      .then((data) => {
        if (active) setPreview(data);
      })
      .catch((err) => {
        if (active) {
          if (onAuthError && onAuthError(err)) return;
          setError(err.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [file.id, onAuthError]);

  useEffect(() => {
    function handleKey(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={onClose}
    >
      <div className="modal-card preview-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="preview-head-meta">
            <h3 id="preview-modal-title" className="preview-title">
              {file.originalName}
            </h3>
            <span className="muted-inline">
              {file.mimeType} · {formatBytes(file.size)}
            </span>
          </div>
          <div className="preview-head-actions">
            {onDownload && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onDownload(file)}
              >
                Download
              </button>
            )}
            <button type="button" className="alert-close" aria-label="Close preview" onClick={onClose}>
              ×
            </button>
          </div>
        </div>

        <div className="preview-body">
          {loading ? (
            <div className="empty-state">Loading preview…</div>
          ) : error ? (
            <div className="alert error" style={{ margin: 0 }}>
              {error}
            </div>
          ) : !preview?.previewable ? (
            <div className="preview-unsupported">
              <div className="preview-unsupported-icon" aria-hidden="true">
                📄
              </div>
              <h4>Preview not available for this file type</h4>
              <p>
                In-app previews support JPG, PNG, WebP images, PDF documents, and plain text files.
                You can download this file safely instead.
              </p>
              {onDownload && (
                <button type="button" className="btn btn-primary" onClick={() => onDownload(file)}>
                  Download {file.originalName}
                </button>
              )}
            </div>
          ) : preview.kind === 'image' ? (
            <div className="preview-image-wrap">
              <img src={preview.url} alt={preview.fileName} className="preview-image" />
            </div>
          ) : preview.kind === 'pdf' ? (
            <iframe
              src={preview.url}
              title={`Preview of ${preview.fileName}`}
              className="preview-pdf-frame"
            />
          ) : preview.kind === 'text' ? (
            <div className="preview-text-wrap">
              {preview.truncated && (
                <div className="alert warning" style={{ marginBottom: 10 }}>
                  Showing the first 512 KB of this file. Download to view the complete content.
                </div>
              )}
              <pre className="preview-text">{preview.text}</pre>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
