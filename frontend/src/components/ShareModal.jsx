import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';

function formatDate(iso) {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ShareModal({ file, onClose, onAuthError }) {
  const [permission, setPermission] = useState('view');
  const [expiresAt, setExpiresAt] = useState('');
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdUrl, setCreatedUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const loadShares = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listShares(file.id);
      setShares(data.shares || []);
    } catch (err) {
      if (onAuthError && onAuthError(err)) return;
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [file.id, onAuthError]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setCreatedUrl('');
    setCopied(false);
    setCreating(true);
    try {
      const payload = {
        permission,
        label: label.trim(),
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      };
      const data = await api.createShareLink(file.id, payload);
      setCreatedUrl(data.shareUrl);
      setLabel('');
      setExpiresAt('');
      await loadShares();
    } catch (err) {
      if (onAuthError && onAuthError(err)) return;
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(shareId) {
    setError('');
    setBusyId(shareId);
    try {
      await api.revokeShare(shareId);
      await loadShares();
    } catch (err) {
      if (onAuthError && onAuthError(err)) return;
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCopy() {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      onClick={onClose}
    >
      <div className="modal-card share-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="preview-head-meta">
            <h3 id="share-modal-title">Share &ldquo;{file.originalName}&rdquo;</h3>
            <span className="muted-inline">
              Create a private, expiring link accessible without signing in.
            </span>
          </div>
          <button type="button" className="alert-close" aria-label="Close modal" onClick={onClose}>
            ×
          </button>
        </div>

        {error && <div className="alert error">{error}</div>}

        {createdUrl && (
          <div className="alert success share-created-box">
            <div>
              <strong>Link created!</strong> Copy it now — full tokens are stored hashed and won&apos;t
              be shown again after closing.
            </div>
            <div className="share-url-row">
              <input
                type="text"
                readOnly
                className="input mono"
                value={createdUrl}
                onFocus={(e) => e.target.select()}
              />
              <button type="button" className="btn btn-primary btn-sm" onClick={handleCopy}>
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleCreate} className="share-form">
          <div className="share-form-grid">
            <div className="field">
              <label htmlFor="share-permission">Permission</label>
              <select
                id="share-permission"
                className="input"
                value={permission}
                onChange={(e) => setPermission(e.target.value)}
              >
                <option value="view">View only (no download)</option>
                <option value="download">View and download</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="share-expiry">Expires (optional)</label>
              <input
                id="share-expiry"
                className="input"
                type="datetime-local"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="share-label">Label (optional)</label>
            <input
              id="share-label"
              className="input"
              type="text"
              maxLength={80}
              placeholder="e.g. Sent to client review team"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>

          <div className="modal-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={creating}>
              {creating ? 'Creating link…' : 'Create share link'}
            </button>
          </div>
        </form>

        <div className="share-list-section">
          <h4>Existing links ({shares.length})</h4>
          {loading ? (
            <div className="muted-inline">Loading links…</div>
          ) : shares.length === 0 ? (
            <div className="muted-inline">No share links created for this file yet.</div>
          ) : (
            <div className="share-list">
              {shares.map((s) => (
                <div key={s.id} className="share-item">
                  <div className="share-item-info">
                    <div className="share-item-top">
                      <span className={`share-status-pill ${s.status}`}>{s.status}</span>
                      <span className="share-perm-pill">
                        {s.permission === 'download' ? 'View + Download' : 'View only'}
                      </span>
                      <span className="mono muted-inline">/{s.tokenHint}…</span>
                    </div>
                    <div className="muted-inline">
                      {s.label ? `${s.label} · ` : ''}
                      Expires: {formatDate(s.expiresAt)} · Views: {s.accessCount}
                    </div>
                  </div>
                  {s.status === 'active' && (
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-sm"
                      disabled={busyId === s.id}
                      onClick={() => handleRevoke(s.id)}
                    >
                      {busyId === s.id ? 'Revoking…' : 'Revoke'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="modal-actions" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
