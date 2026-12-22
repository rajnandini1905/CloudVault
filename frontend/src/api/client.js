const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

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
  listFiles: ({ search = '', category = 'all', sort = 'newest' } = {}) => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (category && category !== 'all') params.set('category', category);
    if (sort && sort !== 'newest') params.set('sort', sort);
    const qs = params.toString();
    return request(`/api/files${qs ? `?${qs}` : ''}`);
  },
  getFileMetadata: (fileId) => request(`/api/files/${fileId}`),
  renameFile: (fileId, originalName) =>
    request(`/api/files/${fileId}`, {
      method: 'PATCH',
      body: JSON.stringify({ originalName }),
    }),
  // 3-step presigned upload: init (validate & sign) -> direct PUT -> confirm (HEAD verify)
  uploadFile: async (file, onProgress) => {
    const mimeType = file.type || 'application/octet-stream';
    const init = await request('/api/files/init', {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name,
        mimeType,
        size: file.size,
      }),
    });

    await putToPresignedUrl(init.upload.url, file, init.upload.headers, onProgress);

    return request(`/api/files/${init.fileId}/confirm`, {
      method: 'POST',
    });
  },
  getDownloadUrl: (fileId) => request(`/api/files/${fileId}/download`),
  deleteFile: (fileId) =>
    request(`/api/files/${fileId}`, {
      method: 'DELETE',
    }),
};
