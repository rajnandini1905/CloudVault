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

export function SharesPage({ onAuthError }) {
  const [shares, setShares] = useState([]);
  const [filter, setFilter] = useState('all'); // all | active | revoked | expired
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const loadShares = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listShares();
      setShares(data.shares || []);
    } catch (err) {
      if (onAuthError && onAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }, [onAuthError]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  async function handleRevoke(share) {
    setBusyId(share.id);
    setFeedback(null);
    try {
      await api.revokeShare(share.id);
      setFeedback({ type: 'success', message: 'Share link revoked immediately.' });
      await loadShares();
    } catch (err) {
      if (onAuthError && onAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleTogglePermission(share) {
    setBusyId(share.id);
    setFeedback(null);
    try {
      const nextPerm = share.permission === 'download' ? 'view' : 'download';
      await api.updateShare(share.id, { permission: nextPerm });
      setFeedback({
        type: 'success',
        message: `Updated permission to ${nextPerm === 'download' ? 'View + Download' : 'View only'}.`,
      });
      await loadShares();
    } catch (err) {
      if (onAuthError && onAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  const visibleShares = shares.filter((s) => (filter === 'all' ? true : s.status === filter));
  const activeCount = shares.filter((s) => s.status === 'active').length;
  const revokedCount = shares.filter((s) => s.status === 'revoked').length;

  return (
    <div className="shares-page">
      <section className="stats-grid stats-compact">
        <div className="stat-card">
          <div className="stat-label">Total links</div>
          <div className="stat-value">{shares.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Active links</div>
          <div className="stat-value" style={{ color: 'var(--success)' }}>
            {activeCount}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Revoked links</div>
          <div className="stat-value" style={{ color: 'var(--text-muted)' }}>
            {revokedCount}
          </div>
        </div>
      </section>

      {feedback && (
        <div className={`alert ${feedback.type === 'error' ? 'error' : 'success'} alert-dismiss`}>
          <span>{feedback.message}</span>
          <button
            type="button"
            className="alert-close"
            aria-label="Dismiss"
            onClick={() => setFeedback(null)}
          >
            ×
          </button>
        </div>
      )}

      <section className="card">
        <div className="toolbar">
          <div>
            <h2>Shared Links</h2>
            <p className="toolbar-sub">
              Manage active, expired, and revoked public links. Full tokens are hashed and never
              stored in plaintext.
            </p>
          </div>
          <div className="chip-row" style={{ margin: 0 }}>
            {['all', 'active', 'expired', 'revoked'].map((st) => (
              <button
                key={st}
                type="button"
                className={`filter-chip ${filter === st ? 'active' : ''}`}
                onClick={() => setFilter(st)}
              >
                {st[0].toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="empty-state">Loading share links…</div>
        ) : visibleShares.length === 0 ? (
          <div className="empty-state">
            No {filter === 'all' ? '' : `${filter} `}share links found. Use the Share button on any
            file to create one.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="file-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Status</th>
                  <th>Permission</th>
                  <th>Expires</th>
                  <th>Accesses</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleShares.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="file-name-cell">
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {s.fileName || 'Deleted file'}
                            {s.fileTrashed && (
                              <span className="muted-inline" style={{ marginLeft: 6 }}>
                                (in Trash)
                              </span>
                            )}
                          </div>
                          <div className="muted-inline">
                            <span className="mono">/{s.tokenHint}…</span>
                            {s.label ? ` · ${s.label}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`share-status-pill ${s.status}`}>{s.status}</span>
                    </td>
                    <td>
                      <span className="share-perm-pill">
                        {s.permission === 'download' ? 'View + Download' : 'View only'}
                      </span>
                    </td>
                    <td className="muted-cell">{formatDate(s.expiresAt)}</td>
                    <td>{s.accessCount}</td>
                    <td>
                      <div className="row-actions">
                        {s.status === 'active' && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busyId === s.id}
                              onClick={() => handleTogglePermission(s)}
                            >
                              {s.permission === 'download' ? 'Set view-only' : 'Allow download'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              disabled={busyId === s.id}
                              onClick={() => handleRevoke(s)}
                            >
                              Revoke
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
