import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Sidebar } from '../components/Sidebar';
import { Breadcrumbs } from '../components/Breadcrumbs';
import { FolderModal } from '../components/FolderModal';
import { MoveModal } from '../components/MoveModal';
import { BulkActionBar } from '../components/BulkActionBar';
import { PreviewModal } from '../components/PreviewModal';
import { ShareModal } from '../components/ShareModal';
import { SharesPage } from './SharesPage';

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

export function DashboardPage({ health }) {
  const { logout } = useAuth();
  const [activeView, setActiveView] = useState('drive'); // drive | recent | starred | trash
  const [currentFolderId, setCurrentFolderId] = useState(null);
  const [breadcrumbs, setBreadcrumbs] = useState([]);
  const [folders, setFolders] = useState([]);
  const [allFolders, setAllFolders] = useState([]);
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
    trashCount: 0,
    trashBytes: 0,
  });
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('newest');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Selection for bulk actions
  const [selectedFileIds, setSelectedFileIds] = useState([]);
  const [selectedFolderIds, setSelectedFolderIds] = useState([]);

  // Modals
  const [selectedFile, setSelectedFile] = useState(null);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [folderModal, setFolderModal] = useState(null); // { mode: 'create'|'rename', folder? }
  const [folderSubmitting, setFolderSubmitting] = useState(false);
  const [moveModal, setMoveModal] = useState(null); // { fileIds, folderIds, title }
  const [moveSubmitting, setMoveSubmitting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(null); // { fileIds, folderIds, label }
  const [deleting, setDeleting] = useState(false);
  const [previewFile, setPreviewFile] = useState(null);
  const [shareFile, setShareFile] = useState(null);

  const [dragActive, setDragActive] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const fileInputRef = useRef(null);

  const c = health?.components || {};
  const storageProvider = c.storageProvider || 'b2';
  const providerLabel = storageProvider === 's3' ? 'AWS S3' : 'Backblaze B2';
  const storageConfigured = Boolean(c.storageConfigured ?? c.s3Configured);
  const maxUploadSizeMB = quota.maxUploadSizeMB || health?.limits?.maxUploadSizeMB || 25;
  const allowedMimeTypes = health?.limits?.allowedMimeTypes || [];

  const handleAuthError = useCallback(
    (err) => {
      if (err?.status === 401) {
        logout();
        return true;
      }
      return false;
    },
    [logout]
  );

  const loadDrive = useCallback(
    async (opts = {}) => {
      const view = opts.view ?? activeView;
      if (view === 'shares') {
        setLoading(false);
        return;
      }
      const folderId = opts.folderId !== undefined ? opts.folderId : currentFolderId;
      const query = opts.search ?? search;
      const cat = opts.category ?? category;
      const order = opts.sort ?? sort;

      setLoading(true);
      try {
        const [filesRes, foldersRes] = await Promise.all([
          api.listFiles({
            view,
            folderId: view === 'drive' ? folderId : null,
            search: query,
            category: cat,
            sort: view === 'recent' && order === 'newest' ? 'recent' : order,
          }),
          api.listFolders({
            view,
            parentId: view === 'drive' ? folderId : null,
            search: query,
          }),
        ]);

        setFiles(filesRes.files || []);
        setSummary(
          filesRes.summary || {
            count: 0,
            totalBytes: 0,
            lastUploadedAt: null,
            filteredCount: 0,
            filteredBytes: 0,
          }
        );
        if (filesRes.quota) {
          setQuota(filesRes.quota);
        }
        setFolders(cat === 'all' ? foldersRes.folders || [] : []);
        setBreadcrumbs(foldersRes.breadcrumbs || []);
      } catch (err) {
        if (handleAuthError(err)) return;
        setFeedback({ type: 'error', message: err.message });
      } finally {
        setLoading(false);
      }
    },
    [activeView, currentFolderId, search, category, sort, handleAuthError]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      loadDrive();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadDrive]);

  function clearSelection() {
    setSelectedFileIds([]);
    setSelectedFolderIds([]);
  }

  function handleSelectView(view) {
    setActiveView(view);
    if (view !== 'drive') {
      setCurrentFolderId(null);
      setBreadcrumbs([]);
    }
    setSearch('');
    setCategory('all');
    clearSelection();
    setFeedback(null);
  }

  function navigateToFolder(folderId) {
    setActiveView('drive');
    setCurrentFolderId(folderId || null);
    setSearch('');
    clearSelection();
  }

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
    if (activeView === 'trash') {
      setFeedback({ type: 'error', message: 'Switch out of Trash before uploading files.' });
      return;
    }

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
      const targetFolderId = activeView === 'drive' ? currentFolderId : null;
      await api.uploadFile(file, (pct) => setUploadProgress(pct), targetFolderId);
      setFeedback({
        type: 'success',
        message: `Uploaded "${file.name}" to ${providerLabel}.`,
      });
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setUploading(false);
      setUploadProgress(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleFolderModalSubmit(name) {
    setFolderSubmitting(true);
    setFeedback(null);
    try {
      if (folderModal?.mode === 'rename' && folderModal.folder) {
        const data = await api.updateFolder(folderModal.folder.id, { name });
        setFeedback({ type: 'success', message: `Renamed folder to "${data.folder.name}".` });
      } else {
        const parentId = activeView === 'drive' ? currentFolderId : null;
        const data = await api.createFolder({ name, parentId });
        setFeedback({ type: 'success', message: `Created folder "${data.folder.name}".` });
      }
      setFolderModal(null);
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setFolderSubmitting(false);
    }
  }

  async function openMovePicker({ fileIds = [], folderIds = [], title = 'Move items' }) {
    setFeedback(null);
    try {
      const data = await api.listAllFolders();
      setAllFolders(data.folders || []);
      setMoveModal({ fileIds, folderIds, title });
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    }
  }

  async function handleMoveSubmit(targetFolderId) {
    if (!moveModal) return;
    setMoveSubmitting(true);
    setFeedback(null);
    try {
      const { fileIds, folderIds } = moveModal;
      if (fileIds.length === 1 && folderIds.length === 0) {
        await api.updateFile(fileIds[0], { folderId: targetFolderId });
      } else if (folderIds.length === 1 && fileIds.length === 0) {
        await api.updateFolder(folderIds[0], { parentId: targetFolderId });
      } else {
        await api.bulkAction({ action: 'move', fileIds, folderIds, targetFolderId });
      }
      setFeedback({
        type: 'success',
        message: 'Moved successfully.',
      });
      setMoveModal(null);
      clearSelection();
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setMoveSubmitting(false);
    }
  }

  async function handleToggleStarFile(file) {
    setBusyId(file.id);
    setFeedback(null);
    try {
      await api.updateFile(file.id, { isStarred: !file.isStarred });
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleStarFolder(folder) {
    setBusyId(folder.id);
    setFeedback(null);
    try {
      await api.updateFolder(folder.id, { isStarred: !folder.isStarred });
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleInspect(file) {
    setFeedback(null);
    try {
      const data = await api.getFileMetadata(file.id);
      setSelectedFile(data.file);
    } catch (err) {
      if (handleAuthError(err)) return;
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
      setFeedback({ type: 'success', message: `Renamed to "${data.file.originalName}".` });
      setRenameTarget(null);
      setRenameValue('');
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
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
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleTrashFile(file) {
    setFeedback(null);
    setBusyId(file.id);
    try {
      await api.trashFile(file.id);
      if (selectedFile?.id === file.id) setSelectedFile(null);
      setFeedback({ type: 'success', message: `Moved "${file.originalName}" to Trash.` });
      clearSelection();
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleTrashFolder(folder) {
    setFeedback(null);
    setBusyId(folder.id);
    try {
      await api.trashFolder(folder.id);
      setFeedback({ type: 'success', message: `Moved folder "${folder.name}" to Trash.` });
      clearSelection();
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestoreFile(file) {
    setFeedback(null);
    setBusyId(file.id);
    try {
      await api.restoreFile(file.id);
      setFeedback({ type: 'success', message: `Restored "${file.originalName}".` });
      clearSelection();
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestoreFolder(folder) {
    setFeedback(null);
    setBusyId(folder.id);
    try {
      await api.restoreFolder(folder.id);
      setFeedback({ type: 'success', message: `Restored folder "${folder.name}".` });
      clearSelection();
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmPermanentDelete() {
    if (!deleteConfirm) return;
    setDeleting(true);
    setFeedback(null);
    try {
      const { fileIds, folderIds, label } = deleteConfirm;
      if (fileIds.length === 1 && folderIds.length === 0) {
        await api.deleteFile(fileIds[0]);
      } else if (folderIds.length === 1 && fileIds.length === 0) {
        await api.deleteFolder(folderIds[0]);
      } else {
        await api.bulkAction({ action: 'delete', fileIds, folderIds });
      }
      if (selectedFile && fileIds.includes(selectedFile.id)) {
        setSelectedFile(null);
      }
      setFeedback({ type: 'success', message: `Permanently deleted ${label}.` });
      setDeleteConfirm(null);
      clearSelection();
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setDeleting(false);
    }
  }

  async function handleBulk(action) {
    setBulkBusy(true);
    setFeedback(null);
    try {
      await api.bulkAction({
        action,
        fileIds: selectedFileIds,
        folderIds: selectedFolderIds,
      });
      const labels = {
        star: 'Starred selected items.',
        unstar: 'Removed star from selected items.',
        trash: 'Moved selected items to Trash.',
        restore: 'Restored selected items.',
      };
      setFeedback({ type: 'success', message: labels[action] || 'Bulk action completed.' });
      clearSelection();
      await loadDrive();
    } catch (err) {
      if (handleAuthError(err)) return;
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBulkBusy(false);
    }
  }

  function toggleFileSelect(id) {
    setSelectedFileIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleFolderSelect(id) {
    setSelectedFolderIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  const totalVisible = folders.length + files.length;
  const selectedCount = selectedFileIds.length + selectedFolderIds.length;
  const allSelected =
    totalVisible > 0 &&
    selectedFileIds.length === files.length &&
    selectedFolderIds.length === folders.length;

  function toggleSelectAll() {
    if (allSelected) {
      clearSelection();
    } else {
      setSelectedFolderIds(folders.map((f) => f.id));
      setSelectedFileIds(files.map((f) => f.id));
    }
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleUpload(file);
  }

  const hasFilters = Boolean(search.trim()) || category !== 'all';

  return (
    <div className="drive-layout">
      <input
        ref={fileInputRef}
        type="file"
        hidden
        onChange={(e) => handleUpload(e.target.files?.[0])}
      />

      <Sidebar
        activeView={activeView}
        onSelectView={handleSelectView}
        onNewFolder={() => setFolderModal({ mode: 'create' })}
        onTriggerUpload={() => fileInputRef.current?.click()}
        uploading={uploading}
        quota={quota}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="drive-main">
        <div className="drive-topbar">
          <button
            type="button"
            className="btn btn-secondary btn-sm mobile-menu-btn"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open Drive menu"
          >
            ☰ Menu
          </button>

          <Breadcrumbs
            view={activeView === 'shares' ? 'drive' : activeView}
            breadcrumbs={activeView === 'shares' ? [] : breadcrumbs}
            search={activeView === 'shares' ? '' : search}
            onNavigateRoot={() => navigateToFolder(null)}
            onNavigateFolder={(id) => navigateToFolder(id)}
          />
        </div>

        {activeView === 'shares' ? (
          <SharesPage onAuthError={handleAuthError} />
        ) : (
        <>
        <section className="stats-grid stats-compact">
          <div className="stat-card">
            <div className="stat-label">Stored files</div>
            <div className="stat-value">{summary.count}</div>
            <div className="stat-sub">
              {hasFilters ? `Showing ${summary.filteredCount} matching` : 'Active in My Drive'}
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-label">In Trash</div>
            <div className="stat-value">{quota.trashCount || 0}</div>
            <div className="stat-sub">{formatBytes(quota.trashBytes || 0)} recoverable</div>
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
              {storageConfigured ? 'Direct presigned URLs' : 'Not configured'}
            </div>
          </div>
        </section>

        {health && !storageConfigured && (
          <div className="alert warning">
            <strong>{providerLabel} is not configured yet.</strong>{' '}
            {c.storageMessage || c.s3Message}
          </div>
        )}

        {activeView === 'trash' && (
          <div className="alert info">
            Items in Trash stay stored in {providerLabel} so you can restore them anytime. Permanent
            deletion removes objects from both MongoDB and {providerLabel}.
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

        {activeView !== 'trash' && (
          <div
            className={`upload-zone upload-compact ${dragActive ? 'drag-active' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
          >
            <div className="upload-compact-left">
              <strong>
                Drop a file here to upload
                {activeView === 'drive' && breadcrumbs.length > 0
                  ? ` into "${breadcrumbs[breadcrumbs.length - 1].name}"`
                  : ''}
              </strong>
              <span className="muted-inline">Max {maxUploadSizeMB} MB · Private {providerLabel}</span>
            </div>
            <div className="upload-compact-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFolderModal({ mode: 'create' })}
              >
                + New folder
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? `Uploading (${uploadProgress}%)…` : 'Select file'}
              </button>
            </div>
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
        )}

        <BulkActionBar
          selectedCount={selectedCount}
          view={activeView}
          busy={bulkBusy}
          onClear={clearSelection}
          onStar={() => handleBulk('star')}
          onUnstar={() => handleBulk('unstar')}
          onMove={() =>
            openMovePicker({
              fileIds: selectedFileIds,
              folderIds: selectedFolderIds,
              title: `Move ${selectedCount} selected item${selectedCount === 1 ? '' : 's'}`,
            })
          }
          onTrash={() => handleBulk('trash')}
          onRestore={() => handleBulk('restore')}
          onDeletePermanent={() =>
            setDeleteConfirm({
              fileIds: selectedFileIds,
              folderIds: selectedFolderIds,
              label: `${selectedCount} selected item${selectedCount === 1 ? '' : 's'}`,
            })
          }
        />

        <section className="card">
          <div className="toolbar">
            <div>
              <h2>
                {activeView === 'drive'
                  ? breadcrumbs.length > 0
                    ? breadcrumbs[breadcrumbs.length - 1].name
                    : 'My Drive'
                  : activeView === 'recent'
                    ? 'Recent files'
                    : activeView === 'starred'
                      ? 'Starred'
                      : 'Trash'}
              </h2>
              <p className="toolbar-sub">
                {loading
                  ? 'Refreshing…'
                  : `${folders.length} folder${folders.length === 1 ? '' : 's'} · ${files.length} file${
                      files.length === 1 ? '' : 's'
                    } · ${formatBytes(summary.filteredBytes ?? 0)}`}
              </p>
            </div>

            <div className="toolbar-controls">
              <input
                type="search"
                className="input search-input"
                placeholder="Search files and folders…"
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
                <option value="recent">Recently accessed</option>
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
            <div className="empty-state">Loading your drive…</div>
          ) : totalVisible === 0 ? (
            <div className="empty-state">
              {hasFilters
                ? 'No items match your current search or filter.'
                : activeView === 'trash'
                  ? 'Trash is empty.'
                  : activeView === 'starred'
                    ? 'No starred files or folders yet.'
                    : activeView === 'recent'
                      ? 'No recently accessed files yet.'
                      : 'This folder is empty. Create a folder or upload a file above.'}
            </div>
          ) : (
            <div className="table-wrap">
              <table className="file-table">
                <thead>
                  <tr>
                    <th className="checkbox-col">
                      <input
                        type="checkbox"
                        aria-label="Select all items"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Size</th>
                    <th>{activeView === 'trash' ? 'Trashed' : 'Updated'}</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {folders.map((folder) => {
                    const isChecked = selectedFolderIds.includes(folder.id);
                    return (
                      <tr key={`folder-${folder.id}`} className={isChecked ? 'row-selected' : ''}>
                        <td className="checkbox-col">
                          <input
                            type="checkbox"
                            aria-label={`Select folder ${folder.name}`}
                            checked={isChecked}
                            onChange={() => toggleFolderSelect(folder.id)}
                          />
                        </td>
                        <td>
                          <div className="file-name-cell">
                            <button
                              type="button"
                              className={`star-btn ${folder.isStarred ? 'starred' : ''}`}
                              disabled={busyId === folder.id}
                              aria-label={folder.isStarred ? 'Unstar folder' : 'Star folder'}
                              onClick={() => handleToggleStarFolder(folder)}
                            >
                              {folder.isStarred ? '★' : '☆'}
                            </button>
                            <span className="file-badge badge-folder">DIR</span>
                            <button
                              type="button"
                              className="file-link"
                              disabled={folder.isTrashed}
                              onClick={() => !folder.isTrashed && navigateToFolder(folder.id)}
                              title={folder.isTrashed ? 'Restore folder to open' : 'Open folder'}
                            >
                              {folder.name}
                            </button>
                          </div>
                        </td>
                        <td className="muted-cell">Folder</td>
                        <td className="muted-cell">—</td>
                        <td className="muted-cell">
                          {formatDate(folder.isTrashed ? folder.trashedAt : folder.updatedAt)}
                        </td>
                        <td>
                          <div className="row-actions">
                            {activeView !== 'trash' ? (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => navigateToFolder(folder.id)}
                                >
                                  Open
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => setFolderModal({ mode: 'rename', folder })}
                                >
                                  Rename
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() =>
                                    openMovePicker({
                                      folderIds: [folder.id],
                                      title: `Move folder "${folder.name}"`,
                                    })
                                  }
                                >
                                  Move
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger-ghost btn-sm"
                                  disabled={busyId === folder.id}
                                  onClick={() => handleTrashFolder(folder)}
                                >
                                  Trash
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={busyId === folder.id}
                                  onClick={() => handleRestoreFolder(folder)}
                                >
                                  Restore
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger-ghost btn-sm"
                                  disabled={busyId === folder.id}
                                  onClick={() =>
                                    setDeleteConfirm({
                                      fileIds: [],
                                      folderIds: [folder.id],
                                      label: `folder "${folder.name}" and all items inside it`,
                                    })
                                  }
                                >
                                  Delete forever
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {files.map((file) => {
                    const badge = getFileBadge(file.mimeType);
                    const isChecked = selectedFileIds.includes(file.id);
                    return (
                      <tr key={`file-${file.id}`} className={isChecked ? 'row-selected' : ''}>
                        <td className="checkbox-col">
                          <input
                            type="checkbox"
                            aria-label={`Select file ${file.originalName}`}
                            checked={isChecked}
                            onChange={() => toggleFileSelect(file.id)}
                          />
                        </td>
                        <td>
                          <div className="file-name-cell">
                            <button
                              type="button"
                              className={`star-btn ${file.isStarred ? 'starred' : ''}`}
                              disabled={busyId === file.id}
                              aria-label={file.isStarred ? 'Unstar file' : 'Star file'}
                              onClick={() => handleToggleStarFile(file)}
                            >
                              {file.isStarred ? '★' : '☆'}
                            </button>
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
                        <td className="muted-cell">
                          {formatDate(
                            activeView === 'trash'
                              ? file.trashedAt
                              : activeView === 'recent'
                                ? file.lastAccessedAt
                                : file.createdAt
                          )}
                        </td>
                        <td>
                          <div className="row-actions">
                            {activeView !== 'trash' ? (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => setPreviewFile(file)}
                                >
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => setShareFile(file)}
                                >
                                  Share
                                </button>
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
                                  onClick={() =>
                                    openMovePicker({
                                      fileIds: [file.id],
                                      title: `Move "${file.originalName}"`,
                                    })
                                  }
                                >
                                  Move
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
                                  onClick={() => handleTrashFile(file)}
                                >
                                  Trash
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={busyId === file.id}
                                  onClick={() => handleRestoreFile(file)}
                                >
                                  Restore
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger-ghost btn-sm"
                                  disabled={busyId === file.id}
                                  onClick={() =>
                                    setDeleteConfirm({
                                      fileIds: [file.id],
                                      folderIds: [],
                                      label: `"${file.originalName}"`,
                                    })
                                  }
                                >
                                  Delete forever
                                </button>
                              </>
                            )}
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
        </>
        )}
      </div>

      {/* Create / Rename Folder Modal */}
      {folderModal && (
        <FolderModal
          mode={folderModal.mode}
          initialName={folderModal.folder?.name || ''}
          submitting={folderSubmitting}
          onClose={() => setFolderModal(null)}
          onSubmit={handleFolderModalSubmit}
        />
      )}

      {/* Move Modal */}
      {moveModal && (
        <MoveModal
          title={moveModal.title}
          allFolders={allFolders}
          movingFolderIds={moveModal.folderIds}
          currentParentId={activeView === 'drive' ? currentFolderId : null}
          submitting={moveSubmitting}
          onClose={() => setMoveModal(null)}
          onSubmit={handleMoveSubmit}
        />
      )}

      {/* Explicit Permanent Delete Confirmation Modal */}
      {deleteConfirm && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          onClick={() => !deleting && setDeleteConfirm(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 id="delete-modal-title">Delete permanently?</h3>
              <button
                type="button"
                className="alert-close"
                aria-label="Close modal"
                disabled={deleting}
                onClick={() => setDeleteConfirm(null)}
              >
                ×
              </button>
            </div>
            <p className="confirm-copy">
              This will permanently delete <strong>{deleteConfirm.label}</strong> from both MongoDB
              and {providerLabel}. This action cannot be undone.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={deleting}
                onClick={() => setDeleteConfirm(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger-solid btn-sm"
                disabled={deleting}
                onClick={handleConfirmPermanentDelete}
              >
                {deleting ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* File Metadata Modal */}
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
                <dt>Starred</dt>
                <dd>{selectedFile.isStarred ? 'Yes' : 'No'}</dd>
              </div>
              <div>
                <dt>Uploaded</dt>
                <dd>{formatDate(selectedFile.createdAt)}</dd>
              </div>
              <div>
                <dt>Last accessed</dt>
                <dd>{formatDate(selectedFile.lastAccessedAt)}</dd>
              </div>
            </dl>

            <div className="modal-actions">
              {!selectedFile.isTrashed ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      const target = selectedFile;
                      setSelectedFile(null);
                      setPreviewFile(target);
                    }}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      const target = selectedFile;
                      setSelectedFile(null);
                      setShareFile(target);
                    }}
                  >
                    Share
                  </button>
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
                    onClick={() => handleTrashFile(selectedFile)}
                  >
                    Move to Trash
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    const target = selectedFile;
                    setSelectedFile(null);
                    handleRestoreFile(target);
                  }}
                >
                  Restore
                </button>
              )}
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

      {/* Rename File Modal */}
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

      {/* In-app File Preview Modal */}
      {previewFile && (
        <PreviewModal
          file={previewFile}
          onClose={() => setPreviewFile(null)}
          onDownload={handleDownload}
          onAuthError={handleAuthError}
        />
      )}

      {/* Secure Share Link Modal */}
      {shareFile && (
        <ShareModal
          file={shareFile}
          onClose={() => setShareFile(null)}
          onAuthError={handleAuthError}
        />
      )}
    </div>
  );
}
