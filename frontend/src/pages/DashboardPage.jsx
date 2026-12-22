import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';

const CATEGORIES = [
  { id: 'all', label: 'All files' },
  { id: 'images', label: 'Images' },
  { id: 'documents', label: 'Documents' },
  { id: 'media', label: 'Media' },
  { id: 'archives', label: 'Archives' },
];

function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getFileBadge(mimeType = '') {
  if (mimeType.startsWith('image/')) return { label: 'IMG', cls: 'badge-img' };
  if (mimeType === 'application/pdf') return { label: 'PDF', cls: 'badge-pdf' };
  if (mimeType.startsWith('video/') || mimeType.startsWith('audio/')) {
    return { label: 'MED', cls: 'badge-med' };
  }
  if (/zip|tar|gzip|rar|7z|compressed/i.test(mimeType)) {
    return { label: 'ZIP', cls: 'badge-zip' };
  }
  if (mimeType.startsWith('text/') || /word|officedocument|ms-|json/i.test(mimeType)) {
    return { label: 'DOC', cls: 'badge-doc' };
  }
  return { label: 'FILE', cls: 'badge-default' };
}

function percentUsed(used = 0, limit = 1) {
  if (!limit || limit <= 0) return 0;
  return Math.min(Math.round((used / limit) * 100), 100);
}

export function DashboardPage({ health }) {
  const { logout } = useAuth();
  const [files, setFiles] = useState([]);
  const [summary, setSummary] = useState({
    count: 0,
    totalBytes: 0,
    lastUploadedAt: null,
    filteredCount: 0,
    filteredBytes: 0,
  });
  const [quota, setQuota] = useState({
    userUsedBytes: 0,
    userLimitBytes: 500 * 1024 * 1024,
    appUsedBytes: 0,
    appLimitBytes: 8192 * 1024 * 1024,
    maxUploadSizeMB: 25,
  });
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('newest');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const fileInputRef = useRef(null);

  const c = health?.components || {};
  const storageProvider = c.storageProvider || 'b2';
  const providerLabel = storageProvider === 's3' ? 'AWS S3' : 'Backblaze B2';
  const storageConfigured = Boolean(c.storageConfigured ?? c.s3Configured);
  const storageMode = c.storageMode || 'unconfigured';
  const maxUploadSizeMB = quota.maxUploadSizeMB || health?.limits?.maxUploadSizeMB || 25;
  const allowedMimeTypes = health?.limits?.allowedMimeTypes || [];

  const loadFiles = useCallback(
    async (opts = {}) => {
      const query = opts.search ?? search;
      const cat = opts.category ?? category;
      const order = opts.sort ?? sort;

      setLoading(true);
      try {
        const data = await api.listFiles({ search: query, category: cat, sort: order });
        setFiles(data.files || []);
        setSummary(
          data.summary || {
            count: 0,
            totalBytes: 0,
            lastUploadedAt: null,
            filteredCount: 0,
            filteredBytes: 0,
          }
        );
        if (data.quota) {
          setQuota(data.quota);
        }
      } catch (err) {
        if (err.status === 401) {
          logout();
          return;
        }
        setFeedback({ type: 'error', message: err.message });
      } finally {
        setLoading(false);
      }
    },
    [search, category, sort, logout]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      loadFiles({ search, category, sort });
    }, 180);
    return () => clearTimeout(timer);
  }, [search, category, sort, loadFiles]);

  function validateFileClient(file) {
    if (file.size > maxUploadSizeMB * 1024 * 1024) {
      return `"${file.name}" exceeds the ${maxUploadSizeMB} MB upload limit.`;
    }
    if (allowedMimeTypes.length > 0 && file.type) {
      const lower = file.type.toLowerCase();
      const matched = allowedMimeTypes.some((rule) =>
        rule.endsWith('/') || rule.endsWith('.') ? lower.startsWith(rule) : lower === rule
      );
      if (!matched) {
        return `File type "${file.type}" is not allowed.`;
      }
    }
    if (quota.userUsedBytes + file.size > quota.userLimitBytes) {
      return `Upload would exceed your ${formatBytes(quota.userLimitBytes)} personal quota.`;
    }
    return null;
  }

  async function handleUpload(file) {
    if (!file) return;
    const clientError = validateFileClient(file);
    if (clientError) {
      setFeedback({ type: 'error', message: clientError });
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setFeedback(null);
    setUploading(true);
    setUploadProgress(0);

    try {
      await api.uploadFile(file, (pct) => setUploadProgress(pct));
      setFeedback({
        type: 'success',
        message: `Uploaded "${file.name}" to ${providerLabel}.`,
      });
      await loadFiles();
    } catch (err) {
      if (err.status === 401) {
        logout();
        return;
      }
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setUploading(false);
      setUploadProgress(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleInspect(file) {
    setFeedback(null);
    try {
      const data = await api.getFileMetadata(file.id);
      setSelectedFile(data.file);
    } catch (err) {
      if (err.status === 401) {
        logout();
        return;
      }
      setFeedback({ type: 'error', message: err.message });
    }
  }

  function openRenameModal(file) {
    setRenameTarget(file);
    setRenameValue(file.originalName);
    setFeedback(null);
  }

  async function handleRenameSubmit(e) {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;

    setRenaming(true);
    try {
      const data = await api.renameFile(renameTarget.id, renameValue.trim());
      if (selectedFile?.id === renameTarget.id) setSelectedFile(data.file);
      setFeedback({
        type: 'success',
        message: `Renamed to "${data.file.originalName}".`,
      });
      setRenameTarget(null);
      setRenameValue('');
      await loadFiles();
    } catch (err) {
      if (err.status === 401) {
        logout();
        return;
      }
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setRenaming(false);
    }
  }

  async function handleDownload(file) {
    setFeedback(null);
    setBusyId(file.id);
    try {
      const { url } = await api.getDownloadUrl(file.id);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err.status === 401) {
        logout();
        return;
      }
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(file) {
    const confirmed = window.confirm(
      `Delete "${file.originalName}" permanently from ${providerLabel}?`
    );
    if (!confirmed) return;

    setFeedback(null);
    setBusyId(file.id);
    try {
      await api.deleteFile(file.id);
      if (selectedFile?.id === file.id) setSelectedFile(null);
      setFeedback({ type: 'success', message: `Deleted "${file.originalName}".` });
      await loadFiles();
    } catch (err) {
      if (err.status === 401) {
        logout();
        return;
      }
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleUpload(file);
  }

  const hasFilters = Boolean(search.trim()) || category !== 'all';
  const userPct = percentUsed(quota.userUsedBytes, quota.userLimitBytes);
  const appPct = percentUsed(quota.appUsedBytes, quota.appLimitBytes);

  return (
    <div className="dashboard">
      <section className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Stored files</div>
          <div className="stat-value">{summary.count}</div>
          <div className="stat-sub">
            {hasFilters ? `Showing ${summary.filteredCount} matching` : 'In your private vault'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Personal storage</div>
          <div className="stat-value">{formatBytes(quota.userUsedBytes)}</div>
          <div className="quota-bar" aria-label="Personal storage usage">
            <div
              className={`quota-fill ${userPct >= 85 ? 'warn' : ''}`}
              style={{ width: `${userPct}%` }}
            />
          </div>
          <div className="stat-sub">
            {userPct}% of {formatBytes(quota.userLimitBytes)} quota
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Free-tier cap (global)</div>
          <div className="stat-value">{formatBytes(quota.appUsedBytes)}</div>
          <div className="quota-bar" aria-label="Global app storage usage">
            <div
              className={`quota-fill ${appPct >= 85 ? 'warn' : ''}`}
              style={{ width: `${appPct}%` }}
            />
          </div>
          <div className="stat-sub">
            Capped at {formatBytes(quota.appLimitBytes)} (free-tier guard)
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Storage adapter</div>
          <div
            className="stat-value stat-value-sm"
            style={{ color: storageConfigured ? 'var(--success)' : 'var(--warning)' }}
          >
            {providerLabel}
          </div>
          <div className="stat-sub">
            {storageMode === 'presigned' ? 'Direct presigned URLs' : 'Not configured'}
          </div>
        </div>
      </section>

      {health && !storageConfigured && (
        <div className="alert warning">
          <strong>{providerLabel} is not configured yet.</strong>{' '}
          {c.storageMessage || c.s3Message}
        </div>
      )}

      {feedback && (
        <div className={`alert ${feedback.type === 'error' ? 'error' : 'success'} alert-dismiss`}>
          <span>{feedback.message}</span>
          <button
            type="button"
            className="alert-close"
            aria-label="Dismiss message"
            onClick={() => setFeedback(null)}
          >
            ×
          </button>
        </div>
      )}

      <div
        className={`upload-zone ${dragActive ? 'drag-active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
      >
        <div className="upload-icon" aria-hidden="true">
          ↑
        </div>
        <h3>Upload a file to {providerLabel}</h3>
        <p>
          Drag and drop or choose a file (max {maxUploadSizeMB} MB · images, PDFs, docs, text,
          archives, MP4/MP3/WAV).
        </p>
        <input
          ref={fileInputRef}
          type="file"
          hidden
          onChange={(e) => handleUpload(e.target.files?.[0])}
        />
        <button
          type="button"
          className="btn btn-primary"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? `Uploading (${uploadProgress}%)…` : 'Select file'}
        </button>

        {uploading && (
          <div
            className="progress-track"
            role="progressbar"
            aria-valuenow={uploadProgress}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="progress-fill" style={{ width: `${uploadProgress}%` }} />
          </div>
        )}
      </div>

      <section className="card">
        <div className="toolbar">
          <div>
            <h2>Your files</h2>
            <p className="toolbar-sub">
              {loading
                ? 'Refreshing…'
                : `${files.length} file${files.length === 1 ? '' : 's'} · ${formatBytes(
                    summary.filteredBytes ?? summary.totalBytes
                  )}${summary.lastUploadedAt ? ` · Last upload ${formatDate(summary.lastUploadedAt)}` : ''}`}
            </p>
          </div>

          <div className="toolbar-controls">
            <input
              type="search"
              className="input search-input"
              placeholder="Search by file name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="input select-input"
              aria-label="Sort files"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="largest">Largest first</option>
              <option value="smallest">Smallest first</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </div>
        </div>

        <div className="chip-row" role="tablist" aria-label="Filter files by category">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={category === cat.id}
              className={`filter-chip ${category === cat.id ? 'active' : ''}`}
              onClick={() => setCategory(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="empty-state">Loading your files…</div>
        ) : files.length === 0 ? (
          <div className="empty-state">
            {hasFilters
              ? 'No files match your current search or filter.'
              : `Your vault is empty. Upload your first file above.`}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="file-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Size</th>
                  <th>Uploaded</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => {
                  const badge = getFileBadge(file.mimeType);
                  return (
                    <tr key={file.id}>
                      <td>
                        <div className="file-name-cell">
                          <span className={`file-badge ${badge.cls}`}>{badge.label}</span>
                          <button
                            type="button"
                            className="file-link"
                            onClick={() => handleInspect(file)}
                            title="View file metadata"
                          >
                            {file.originalName}
                          </button>
                        </div>
                      </td>
                      <td className="muted-cell">{file.mimeType}</td>
                      <td>{formatBytes(file.size)}</td>
                      <td className="muted-cell">{formatDate(file.createdAt)}</td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openRenameModal(file)}
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busyId === file.id}
                            onClick={() => handleDownload(file)}
                          >
                            Download
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-ghost btn-sm"
                            disabled={busyId === file.id}
                            onClick={() => handleDelete(file)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedFile && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="metadata-title"
          onClick={() => setSelectedFile(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 id="metadata-title">File metadata</h3>
              <button
                type="button"
                className="alert-close"
                aria-label="Close modal"
                onClick={() => setSelectedFile(null)}
              >
                ×
              </button>
            </div>

            <dl className="meta-list">
              <div>
                <dt>File name</dt>
                <dd>{selectedFile.originalName}</dd>
              </div>
              <div>
                <dt>Record ID</dt>
                <dd className="mono">{selectedFile.id}</dd>
              </div>
              <div>
                <dt>Storage adapter</dt>
                <dd>{selectedFile.storageProvider === 's3' ? 'AWS S3' : 'Backblaze B2'}</dd>
              </div>
              <div>
                <dt>MIME type</dt>
                <dd>{selectedFile.mimeType}</dd>
              </div>
              <div>
                <dt>Size</dt>
                <dd>
                  {formatBytes(selectedFile.size)} ({selectedFile.size.toLocaleString()} bytes)
                </dd>
              </div>
              <div>
                <dt>Uploaded</dt>
                <dd>{formatDate(selectedFile.createdAt)}</dd>
              </div>
              <div>
                <dt>Last updated</dt>
                <dd>{formatDate(selectedFile.updatedAt)}</dd>
              </div>
            </dl>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyId === selectedFile.id}
                onClick={() => handleDownload(selectedFile)}
              >
                Download
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const target = selectedFile;
                  setSelectedFile(null);
                  openRenameModal(target);
                }}
              >
                Rename
              </button>
              <button
                type="button"
                className="btn btn-danger-ghost btn-sm"
                disabled={busyId === selectedFile.id}
                onClick={() => handleDelete(selectedFile)}
              >
                Delete
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedFile(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {renameTarget && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rename-title"
          onClick={() => setRenameTarget(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 id="rename-title">Rename file</h3>
              <button
                type="button"
                className="alert-close"
                aria-label="Close modal"
                onClick={() => setRenameTarget(null)}
              >
                ×
              </button>
            </div>

            <form onSubmit={handleRenameSubmit}>
              <div className="field">
                <label htmlFor="rename-input">New file name</label>
                <input
                  id="rename-input"
                  className="input"
                  type="text"
                  required
                  maxLength={255}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setRenameTarget(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={renaming}>
                  {renaming ? 'Saving…' : 'Save name'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
