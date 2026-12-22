const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export function resolveApiUrl(pathOrUrl) {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${API_BASE}${pathOrUrl}`;
}

export function getStoredToken() {
  return localStorage.getItem('cloudvault_token');
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem('cloudvault_token', token);
  } else {
    localStorage.removeItem('cloudvault_token');
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = { ...(options.headers || {}) };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }

  return data;
}

function putToPresignedUrl(url, file, headers = {}, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);

    Object.entries(headers || {}).forEach(([k, v]) => {
      if (v) xhr.setRequestHeader(k, v);
    });

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && typeof onProgress === 'function') {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        let msg = `Storage upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (parsed.error) msg = parsed.error;
        } catch {
          // XML error response from B2/S3 or empty body
        }
        const err = new Error(msg);
        err.status = xhr.status;
        reject(err);
      }
    });

    xhr.addEventListener('error', () => {
      reject(
        new Error(
          'Network or CORS error uploading to storage. Verify bucket CORS policy and API URL.'
        )
      );
    });

    xhr.send(file);
  });
}

export const api = {
  getHealth: () => request('/api/health'),
  register: (payload) =>
    request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload) =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => request('/api/auth/me'),

  // Folders
  listFolders: ({ view = 'drive', parentId = null, search = '' } = {}) => {
    const params = new URLSearchParams();
    if (view && view !== 'drive') params.set('view', view);
    if (parentId && view === 'drive') params.set('parentId', parentId);
    if (search.trim()) params.set('search', search.trim());
    const qs = params.toString();
    return request(`/api/folders${qs ? `?${qs}` : ''}`);
  },
  listAllFolders: () => request('/api/folders?all=true'),
  createFolder: ({ name, parentId = null }) =>
    request('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parentId }),
    }),
  updateFolder: (folderId, payload) =>
    request(`/api/folders/${folderId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  trashFolder: (folderId) =>
    request(`/api/folders/${folderId}/trash`, {
      method: 'POST',
    }),
  restoreFolder: (folderId) =>
    request(`/api/folders/${folderId}/restore`, {
      method: 'POST',
    }),
  deleteFolder: (folderId) =>
    request(`/api/folders/${folderId}`, {
      method: 'DELETE',
    }),

  // Files
  listFiles: ({
    view = 'drive',
    folderId = null,
    search = '',
    category = 'all',
    sort = 'newest',
  } = {}) => {
    const params = new URLSearchParams();
    if (view && view !== 'drive') params.set('view', view);
    if (folderId && view === 'drive') params.set('folderId', folderId);
    if (search.trim()) params.set('search', search.trim());
    if (category && category !== 'all') params.set('category', category);
    if (sort) params.set('sort', sort);
    const qs = params.toString();
    return request(`/api/files${qs ? `?${qs}` : ''}`);
  },
  getFileMetadata: (fileId) => request(`/api/files/${fileId}`),
  updateFile: (fileId, payload) =>
    request(`/api/files/${fileId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  renameFile: (fileId, originalName) =>
    request(`/api/files/${fileId}`, {
      method: 'PATCH',
      body: JSON.stringify({ originalName }),
    }),
  trashFile: (fileId) =>
    request(`/api/files/${fileId}/trash`, {
      method: 'POST',
    }),
  restoreFile: (fileId) =>
    request(`/api/files/${fileId}/restore`, {
      method: 'POST',
    }),
  bulkAction: (payload) =>
    request('/api/files/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  // 3-step presigned upload: init (validate & sign) -> direct PUT -> confirm (HEAD verify)
  uploadFile: async (file, onProgress, folderId = null) => {
    const mimeType = file.type || 'application/octet-stream';
    const init = await request('/api/files/init', {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name,
        mimeType,
        size: file.size,
        folderId: folderId || null,
      }),
    });

    await putToPresignedUrl(init.upload.url, file, init.upload.headers, onProgress);

    return request(`/api/files/${init.fileId}/confirm`, {
      method: 'POST',
    });
  },
  getDownloadUrl: (fileId) => request(`/api/files/${fileId}/download`),
  getPreview: (fileId) => request(`/api/files/${fileId}/preview`),
  deleteFile: (fileId) =>
    request(`/api/files/${fileId}`, {
      method: 'DELETE',
    }),

  // Secure File Sharing (owner)
  createShareLink: (fileId, payload) =>
    request(`/api/files/${fileId}/shares`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listShares: (fileId = null) => {
    const qs = fileId ? `?fileId=${encodeURIComponent(fileId)}` : '';
    return request(`/api/shares${qs}`);
  },
  updateShare: (shareId, payload) =>
    request(`/api/shares/${shareId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  revokeShare: (shareId) =>
    request(`/api/shares/${shareId}/revoke`, {
      method: 'POST',
    }),

  // Public unauthenticated share endpoints (never send JWT)
  getPublicShare: async (token) => {
    const res = await fetch(`${API_BASE}/api/public/shares/${encodeURIComponent(token)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Share link unavailable (${res.status})`);
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  },
  getPublicSharePreview: async (token) => {
    const res = await fetch(`${API_BASE}/api/public/shares/${encodeURIComponent(token)}/preview`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Unable to preview shared file (${res.status})`);
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  },
  getPublicShareDownload: async (token) => {
    const res = await fetch(`${API_BASE}/api/public/shares/${encodeURIComponent(token)}/download`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Download unavailable (${res.status})`);
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  },
};
