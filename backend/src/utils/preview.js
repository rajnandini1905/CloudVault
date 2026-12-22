import path from 'path';

const SAFE_IMAGE_TYPES = new Map([
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/png', 'image/png'],
  ['image/webp', 'image/webp'],
]);

const SAFE_PREVIEW_EXT_BLOCKLIST = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.xml',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.php',
  '.jsp',
  '.asp',
]);

export const MAX_TEXT_PREVIEW_BYTES = 512 * 1024; // 512 KB

export function classifyPreview(originalName, rawMimeType) {
  const ext = path.extname(String(originalName || '')).toLowerCase();
  if (SAFE_PREVIEW_EXT_BLOCKLIST.has(ext)) {
    return { previewable: false, kind: null, contentType: null };
  }

  const mime = String(rawMimeType || '').split(';')[0].trim().toLowerCase();

  if (SAFE_IMAGE_TYPES.has(mime)) {
    return {
      previewable: true,
      kind: 'image',
      contentType: SAFE_IMAGE_TYPES.get(mime),
    };
  }

  if (mime === 'application/pdf') {
    return {
      previewable: true,
      kind: 'pdf',
      contentType: 'application/pdf',
    };
  }

  if (mime === 'text/plain') {
    return {
      previewable: true,
      kind: 'text',
      contentType: 'text/plain; charset=utf-8',
    };
  }

  return { previewable: false, kind: null, contentType: null };
}

export async function streamBodyToStringLimited(bodyStream, maxBytes = MAX_TEXT_PREVIEW_BYTES) {
  if (!bodyStream) return { text: '', truncated: false };

  const chunks = [];
  let total = 0;
  let truncated = false;

  for await (const chunk of bodyStream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (total + buf.length > maxBytes) {
      const remaining = maxBytes - total;
      if (remaining > 0) {
        chunks.push(buf.subarray(0, remaining));
        total += remaining;
      }
      truncated = true;
      if (typeof bodyStream.destroy === 'function') {
        bodyStream.destroy();
      }
      break;
    }
    chunks.push(buf);
    total += buf.length;
  }

  return {
    text: Buffer.concat(chunks, total).toString('utf8'),
    truncated,
  };
}
