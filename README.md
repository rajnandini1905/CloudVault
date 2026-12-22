# CloudVault — Cloud-Based File Storage System

CloudVault is a full-stack cloud file storage web application built with **React (Vite)**, **Node.js / Express**, **MongoDB (Mongoose)**, **JWT authentication**, and **private Backblaze B2 object storage** using the S3-compatible AWS SDK v3 API.

Users can create private accounts, upload files directly to a private Backblaze B2 bucket using short-lived presigned URLs, verify uploads via `HeadObject`, search/filter/sort their vault, inspect file metadata, rename files, download files via presigned attachment URLs, and permanently delete files from both Backblaze B2 and MongoDB.

---

## Features

- **JWT Authentication** — Register, sign in, session restore (`/api/auth/me`), and bcrypt password hashing.
- **Google Drive-Style Navigation (Phase 1)** — Responsive collapsible sidebar (`My Drive`, `Recent`, `Starred`, `Trash`), nested folders, breadcrumb navigation, and folder creation/rename.
- **Private Direct Uploads (3-Step Presigned Flow)** — Validates file type, size, destination folder, and storage quota on the backend, issues a short-lived presigned `PUT` URL to Backblaze B2, and verifies the stored object with `HeadObject` before marking the record `ready`.
- **Private Presigned Downloads** — Generates short-lived presigned `GET` URLs with `Content-Disposition: attachment` headers so bucket contents are never public.
- **File & Folder Management** — Search by name, filter by category (`Images`, `Documents`, `Media`, `Archives`), sort (`newest`, `recent`, `oldest`, `largest`, `smallest`, `name`), inspect metadata, rename, move (with circular folder move protection), star/unstar, and drag-and-drop uploads directly into the active folder.
- **Trash, Restore & Permanent Deletion** — Soft-deleting moves files/folders (and nested contents) to Trash without removing Backblaze B2 objects; restoring recovers them (falling back to root if the original parent is missing/trashed); permanent deletion requires explicit confirmation and removes objects from both Backblaze B2 and MongoDB.
- **Bulk Operations** — Select multiple files/folders to bulk star, unstar, move, trash, restore, or permanently delete (max 50 items per request, per-item ownership validated).
- **In-app File Preview** — Responsive `PreviewModal` supporting JPG/JPEG/PNG/WebP images, PDFs (inline presigned URL), and plain text (server-read, capped at 512 KB, safely rendered without HTML/script execution). Unsupported formats show a Download fallback. Works inside nested folders with strict auth & ownership checks.
- **Secure Public File Sharing** — Create random unguessable share links (256-bit token stored hashed as `tokenHash` in MongoDB, never plaintext) accessible without a CloudVault account at `/s/:token`. Supports `view`-only vs. `download` permissions, optional expiry dates, immediate revocation, backend enforcement (`403` on view-only download, `410` on expired/revoked), stricter rate limiting (`60 req / 15 min`), and a `Shared Links` management dashboard.
- **Per-User Access Isolation** — Every file, folder, preview, share-management, and bulk query is strictly scoped to `owner: req.user._id`.
- **Validation & Quotas** — Enforces MIME allowlist, blocked executable extensions (`.exe`, `.msi`, `.bat`, `.sh`, `.ps1`, `.js`, etc.), max single-file size (`MAX_UPLOAD_SIZE_MB`), per-user storage quota (`USER_STORAGE_QUOTA_MB`, including trashed files that still occupy B2 space), and a global storage cap (`APP_STORAGE_QUOTA_MB`).
- **Live System Status Bar** — Frontend polls `GET /api/health` to show API, MongoDB, JWT, and Backblaze B2 readiness.
- **Backblaze B2 Network Resilience** — Configures `@aws-sdk/client-s3` with `forcePathStyle: true`, `requestChecksumCalculation: 'WHEN_REQUIRED'`, `responseChecksumValidation: 'WHEN_REQUIRED'`, and an IPv4 keep-alive `NodeHttpHandler` (preventing Node 22 IPv6 blackhole timeouts on dual-stack networks).
- **Security Hardening** — `helmet`, restricted CORS (`CLIENT_ORIGIN`), `express-rate-limit` on `/api`, JSON body size cap (`1mb`), safe filename sanitization, and clean `504 STORAGE_TIMEOUT` error mapping.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 18, Vite 6, Fetch / XMLHttpRequest (upload progress), CSS |
| **Backend** | Node.js (ESM), Express 4, Helmet, CORS, Morgan, Express Rate Limit, Multer |
| **Database** | MongoDB (tested on MongoDB Community Server 8.0), Mongoose 8 |
| **Authentication** | JSON Web Tokens (`jsonwebtoken`), `bcryptjs` |
| **Object Storage** | Backblaze B2 (private S3-compatible bucket) via `@aws-sdk/client-s3` v3 & `@aws-sdk/s3-request-presigner` |

*(An optional `STORAGE_PROVIDER=s3` adapter mode is also supported in `backend/src/config/s3.js` if you prefer AWS S3.)*

---

## Architecture Overview

```text
┌─────────────────────────┐        /api (JWT)        ┌────────────────────────────┐
│  React + Vite Frontend  │ ───────────────────────► │   Node.js + Express API    │
│  http://localhost:5173  │ ◄─────────────────────── │   http://localhost:5000    │
└────────────┬────────────┘   Presigned PUT / GET    └───────┬────────────┬───────┘
             │                                               │            │
             │ Direct PUT / GET                              │ Metadata   │ S3 API
             │ (short-lived signed URL)                      │ & Users    │ (Head/Delete/Sign)
             ▼                                               ▼            ▼
┌─────────────────────────┐                        ┌──────────────┐ ┌──────────────────┐
│  Backblaze B2 (Private) │                        │   MongoDB    │ │   Backblaze B2   │
│  Browser Transfer       │                        │  Users/Files │ │   Control Calls  │
└─────────────────────────┘                        └──────────────┘ └──────────────────┘
```

### Project Structure

```text
cloudvault/
├── .gitignore
├── README.md
├── backend/
│   ├── .env.example
│   ├── package.json
│   ├── package-lock.json
│   └── src/
│       ├── app.js
│       ├── server.js
│       ├── config/
│       │   ├── db.js
│       │   └── s3.js              # Backblaze B2 (+ optional S3) client, validation & limits
│       ├── controllers/
│       │   ├── authController.js
│       │   ├── fileController.js
│       │   ├── folderController.js
│       │   └── shareController.js
│       ├── middleware/
│       │   ├── auth.js            # JWT verification & DB readiness guard
│       │   ├── errorHandler.js    # Clean API, storage & timeout error responses
│       │   └── upload.js          # Multer config for legacy multipart endpoint
│       ├── models/
│       │   ├── File.js            # File metadata schema (folder, star, trash, status)
│       │   ├── Folder.js          # Nested folder schema with active sibling uniqueness
│       │   ├── ShareLink.js       # Hashed public share link tokens, expiry, permission
│       │   └── User.js            # User schema with bcrypt password hashing
│       ├── routes/
│       │   ├── authRoutes.js
│       │   ├── fileRoutes.js
│       │   ├── folderRoutes.js
│       │   ├── healthRoutes.js
│       │   ├── publicShareRoutes.js
│       │   └── shareRoutes.js
│       └── utils/
│           └── preview.js         # Safe preview MIME allowlist & bounded text reader
└── frontend/
    ├── .env.example
    ├── index.html
    ├── package.json
    ├── package-lock.json
    ├── vite.config.js             # Dev proxy /api -> http://127.0.0.1:5000
    └── src/
        ├── App.jsx
        ├── main.jsx
        ├── index.css
        ├── api/
        │   └── client.js          # API wrapper + XHR presigned upload with progress
        ├── context/
        │   └── AuthContext.jsx
        ├── components/
        │   ├── Breadcrumbs.jsx
        │   ├── BulkActionBar.jsx
        │   ├── FolderModal.jsx
        │   ├── MoveModal.jsx
        │   ├── Navbar.jsx
        │   ├── PreviewModal.jsx
        │   ├── ShareModal.jsx
        │   ├── Sidebar.jsx
        │   └── StatusBar.jsx
        └── pages/
            ├── AuthPage.jsx
            ├── DashboardPage.jsx
            ├── PublicSharePage.jsx
            └── SharesPage.jsx
```

---

## How It Works

### Authentication
1. `POST /api/auth/register` validates name/email/password (min 8 chars), rejects duplicate emails (`409`), hashes the password with `bcryptjs` (10 salt rounds), stores the user in MongoDB, and returns a signed JWT (`sub: user._id`).
2. `POST /api/auth/login` verifies credentials using `bcrypt.compare` and returns a signed JWT.
3. The frontend stores the JWT in `localStorage` (`cloudvault_token`) and attaches `Authorization: Bearer <token>` on requests.
4. `protect` middleware verifies the JWT signature and expiry, loads the current user from MongoDB, and blocks unauthenticated or invalid requests with `401`.

### 3-Step Upload Flow (Backblaze B2)
1. **Initialize (`POST /api/files/init`):** Backend validates the file name, MIME type (against allowlist and blocked executable extensions), integer byte size (`<= MAX_UPLOAD_SIZE_MB`), per-user quota, and global app quota (counting active `pending` reservations from the last 30 minutes). It creates a MongoDB record with `status: 'pending'`, builds a scoped unique object key (`users/<userId>/<uuid>-<sanitizedName>`), and returns a short-lived presigned `PUT` URL bound to `Content-Type` and `Content-Length`.
2. **Direct Browser Upload (`PUT <presigned-url>`):** The frontend uploads file bytes straight to Backblaze B2 using `XMLHttpRequest` with live upload progress, never sending file bytes through the Express server.
3. **Verify & Confirm (`POST /api/files/:id/confirm`):** The backend executes `HeadObjectCommand` against Backblaze B2, confirms the object exists and its actual `ContentLength` matches the declared size and limits, and transitions the MongoDB document to `status: 'ready'`. Mismatched uploads are deleted from B2 and discarded from MongoDB.

### Download Flow
1. Frontend calls `GET /api/files/:id/download` (JWT required).
2. Backend checks MongoDB ownership (`owner: req.user._id`, `status: 'ready'`).
3. Backend generates a short-lived presigned `GET` URL (`PRESIGNED_URL_EXPIRES_IN`, default 300s) with `ResponseContentDisposition: attachment` and returns it to the frontend.

### MongoDB Metadata Management
- **`users` collection:** `name`, unique lowercase `email`, hashed `password` (`select: false`), `timestamps`.
- **`files` collection:** `owner` (indexed ref to `User`), `originalName`, unique `s3Key`, `s3Bucket`, `storageProvider` (`b2` | `s3`), `status` (`pending` | `ready`), `mimeType`, `size`, `timestamps`, compound index `{ owner: 1, createdAt: -1 }`.

---

## Security & File Ownership

- **Zero secrets in source control:** All credentials live in `backend/.env`, which is excluded via `.gitignore`.
- **Private bucket only:** Direct unsigned requests to Backblaze B2 return `401`/`403`. Bucket access must remain **Private**.
- **Scoped credentials:** Use a bucket-scoped Backblaze B2 Application Key with Read & Write access (never an account-wide master key).
- **Strict ownership enforcement:** Every file endpoint queries by `{ _id: req.params.id, owner: req.user._id }`, returning `404` to other users so unauthorized accounts cannot list, inspect, rename, download, confirm, or delete someone else's files.
- **No mock storage fallback:** If storage credentials are missing, mutation and upload endpoints explicitly return `503 B2_NOT_CONFIGURED`.
- **Safe filenames & MIME rules:** Strips path segments and control characters; rejects executable extensions on both upload and rename.

---

## API Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Server, MongoDB, JWT, and storage status + active limits |
| `POST` | `/api/auth/register` | Public | Register a new user and return JWT |
| `POST` | `/api/auth/login` | Public | Authenticate user and return JWT |
| `GET` | `/api/auth/me` | JWT | Return authenticated user profile |
| `GET` | `/api/folders` | JWT | List folders (`?view=drive|starred|trash`, `?parentId=`, `?all=true`) + breadcrumbs |
| `POST` | `/api/folders` | JWT | Create a folder or nested folder (prevents case-insensitive duplicate siblings) |
| `PATCH` | `/api/folders/:id` | JWT | Rename, move (prevents circular moves), or star/unstar a folder |
| `POST` | `/api/folders/:id/trash` | JWT | Move folder and nested contents to Trash (preserves B2 objects) |
| `POST` | `/api/folders/:id/restore` | JWT | Restore folder and nested contents from Trash |
| `DELETE` | `/api/folders/:id` | JWT | Permanently delete folder, nested records, and all contained B2 objects |
| `GET` | `/api/files` | JWT | List user's `ready` files (`?view=drive|recent|starred|trash`, `?folderId=`, `?search=`, `?category=`, `?sort=`) + quota usage |
| `POST` | `/api/files/bulk` | JWT | Bulk `star`, `unstar`, `move`, `trash`, `restore`, or `delete` (max 50 items) |
| `POST` | `/api/files/init` | JWT | Validate upload (including optional `folderId`) and return presigned `PUT` URL |
| `POST` | `/api/files/:id/confirm` | JWT | Verify uploaded object with `HeadObject` and mark `ready` |
| `POST` | `/api/files/upload` | JWT | Legacy direct multipart upload endpoint (uses same validation/quotas) |
| `GET` | `/api/files/:id` | JWT | Return metadata for a single owned file (updates `lastAccessedAt`) |
| `PATCH` | `/api/files/:id` | JWT | Rename, move (`folderId`), or star/unstar (`isStarred`) an owned file |
| `POST` | `/api/files/:id/trash` | JWT | Move file to Trash (preserves B2 object) |
| `POST` | `/api/files/:id/restore` | JWT | Restore file from Trash |
| `GET` | `/api/files/:id/preview` | JWT | Return safe inline preview URL (image/PDF) or bounded plain text (never HTML/SVG/JS) |
| `GET` | `/api/files/:id/download` | JWT | Return short-lived presigned `GET` attachment URL (updates `lastAccessedAt`) |
| `POST` | `/api/files/:id/shares` | JWT | Create a public share link (`permission: view|download`, optional `expiresAt`) |
| `GET` | `/api/shares` | JWT | List owner's active, expired, and revoked share links (`?fileId=` optional) |
| `PATCH` | `/api/shares/:id` | JWT | Update permission, label, expiry, or revoke a share link |
| `POST` | `/api/shares/:id/revoke` | JWT | Immediately revoke a share link (`DELETE /api/shares/:id` also supported) |
| `GET` | `/api/public/shares/:token` | Public | Retrieve public file metadata for an active share link |
| `GET` | `/api/public/shares/:token/preview` | Public | Return backend `/content` preview path (image/PDF) or bounded plain text (never exposes B2 URLs; `410` if expired/revoked) |
| `GET` | `/api/public/shares/:token/content` | Public | Stream image/PDF bytes server-side with `no-store` & `inline` headers (checks expiry, revocation, and type on every request) |
| `GET` | `/api/public/shares/:token/download` | Public | Return presigned download URL if `permission === 'download'` (`403` for view-only) |
| `DELETE` | `/api/files/:id` | JWT | Permanently delete object from Backblaze B2, metadata, and linked share records |

---

## Local Setup Instructions

### Prerequisites
- **Node.js** 18+ (tested on v22.19.0)
- **MongoDB** (local MongoDB Community Server 8.0 or MongoDB Atlas URI)
- **Backblaze B2 account** with a **Private** bucket and a bucket-scoped Read & Write **Application Key**

### 1. Configure Backblaze B2 Bucket CORS (Keep Bucket Private)
Direct browser uploads require a CORS rule allowing your frontend origin:

```json
[
  {
    "AllowedOrigins": ["http://localhost:5173"],
    "AllowedMethods": ["HEAD", "GET", "PUT"],
    "AllowedHeaders": ["content-type", "content-length", "authorization", "range", "x-amz-*"],
    "ExposeHeaders": ["etag"],
    "MaxAgeSeconds": 300
  }
]
```

*(Apply via Backblaze B2 S3-compatible `PutBucketCors` or Backblaze CLI/console CORS settings. Do not set the bucket to Public.)*

### 2. Backend Setup

```bash
cd backend
npm install
cp .env.example .env   # On Windows PowerShell: Copy-Item .env.example .env
```

Generate a strong random `JWT_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Edit `backend/.env` with your local values (never commit this file).

### 3. Frontend Setup

```bash
cd frontend
npm install
cp .env.example .env   # Optional; leave VITE_API_BASE_URL empty to use Vite's /api proxy
```

### 4. Run Frontend & Backend

Open two terminals:

```bash
# Terminal 1 — Express backend (http://localhost:5000)
cd backend
npm run dev

# Terminal 2 — React + Vite frontend (http://localhost:5173)
cd frontend
npm run dev
```

Open **`http://localhost:5173`** in your browser. Confirm the status bar shows:
- `API: online`
- `MongoDB: connected`
- `Auth: JWT ready`
- `Backblaze B2: presigned URLs`

---

## Environment Variables (`backend/.env.example`)

| Variable | Example / Placeholder | Required | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | No | `development` or `production` |
| `PORT` | `5000` | No | Express server port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Yes | Comma-separated allowed CORS origins |
| `TRUST_PROXY` | `false` | No | Set `true` behind a single reverse proxy |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/cloudvault` | Yes | MongoDB connection string |
| `JWT_SECRET` | `your_random_jwt_secret_here` | Yes | Long random signing secret |
| `JWT_EXPIRES_IN` | `7d` | No | JWT expiration duration |
| `STORAGE_PROVIDER` | `b2` | Yes | `b2` (Backblaze B2) or `s3` (optional AWS S3) |
| `B2_BUCKET_NAME` | `your-private-b2-bucket-name` | Yes (for `b2`) | Private Backblaze B2 bucket name |
| `B2_ENDPOINT` | `https://s3.your-region.backblazeb2.com` | Yes (for `b2`) | Backblaze B2 S3-compatible endpoint |
| `B2_REGION` | `your-b2-region` | Yes (for `b2`) | Backblaze B2 region (e.g. `us-west-004`) |
| `B2_KEY_ID` | `your_backblaze_key_id` | Yes (for `b2`) | Scoped B2 Application Key ID |
| `B2_APPLICATION_KEY` | `your_backblaze_application_key` | Yes (for `b2`) | Scoped B2 Application Key |
| `PRESIGNED_URL_EXPIRES_IN` | `300` | No | Presigned URL lifetime in seconds (30–3600) |
| `MAX_UPLOAD_SIZE_MB` | `25` | No | Maximum single-file upload size (MB) |
| `USER_STORAGE_QUOTA_MB` | `500` | No | Per-user storage quota (MB) |
| `APP_STORAGE_QUOTA_MB` | `8192` | No | Global application storage cap (MB) |

### Frontend (`frontend/.env.example`)

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_API_BASE_URL` | *(empty)* | Leave empty locally to use Vite's `/api` proxy to port `5000`; set to your API origin in production |

---

## Testing Results

Verified locally against **MongoDB 8.0**, **Express (`:5000`)**, **React + Vite (`:5173`)**, and a live private **Backblaze B2** bucket:

- **Backend health check (`GET /api/health`):** `PASS` (`mongodb: connected`, `jwtConfigured: true`, `storageProvider: b2`, `storageConfigured: true`, `storageMode: presigned`).
- **Authentication:** `PASS` (register `201`, duplicate `409`, invalid password `401`, login `200`, `/api/auth/me` `200`, missing/invalid token `401`).
- **Real presigned `PUT` upload (API & React browser UI):** `PASS` (CORS preflight `OPTIONS PUT` `200`, direct B2 `PUT` `200` with `ETag` exposed).
- **Object verification (`HeadObject`):** `PASS` (backend `/confirm` and independent `HeadObjectCommand` confirmed exact byte size and MIME type).
- **Bucket privacy:** `PASS` (unsigned direct `GET` returned `401`).
- **Listing, search & quota tracking:** `PASS`.
- **Presigned `GET` download:** `PASS` (byte-for-byte payload match confirmed).
- **Cross-user isolation:** `PASS` (User B received `0` files on list and `404` on User A's metadata, rename, download, and delete endpoints).
- **Rename & validation:** `PASS` (blocked `.exe` with `400`, allowed valid rename with `200`).
- **Deletion (MongoDB + B2):** `PASS` (record removed from MongoDB and subsequent B2 `HeadObject` returned `NotFound/404`).
- **Backend syntax checks (`node --check`) & frontend production build (`npm run build`):** `PASS`.

All synthetic test records were removed from MongoDB and Backblaze B2 after testing.

---

## Current Limitations

- **Local development setup only:** Production deployment and HTTPS reverse-proxy setup are not configured/deployed yet.
- **View-only browser reality:** View-only share links hide the download option and return `403` on the download endpoint. Shared images and PDFs are streamed through the backend `/content` endpoint, which revalidates the share token, expiry, revocation, and preview type on each request without exposing a Backblaze B2 presigned URL. However, content rendered in a visitor's browser can still be saved, printed, or screenshotted.
- **Intentionally out of scope:** SHA-256 file integrity checksums, file version history, activity timelines, AutoVault expiration sweeps, and duplicate-file optimization are not implemented.
- **No automatic background cleanup for abandoned `pending` uploads:** Pending reservations older than 30 minutes are excluded from quota calculations, but orphaned `pending` documents/objects from aborted uploads are not automatically swept by a cron job.
- **Auth tokens stored in `localStorage`:** Simple for local SPA development; production deployments should consider `HttpOnly`, `Secure`, `SameSite` cookies.
- **Single-file uploads per action:** Bulk/multi-file upload queueing is not implemented yet.
- **Intermittent external network latency:** On dual-stack networks where IPv6 to Backblaze B2 drops packets, the backend forces IPv4 via `NodeHttpHandler` and maps network timeouts to HTTP `504`. Browser/CLI requests may still reflect local ISP latency.

---

## Future Improvements

- Automated cleanup job for expired `pending` upload records and incomplete uploads.
- Folders/tags, multi-file upload queue, and in-browser previews (images/PDFs).
- Expiring read-only share links with password/download-count limits.
- `HttpOnly` cookie session support and refresh tokens.
- Automated CI checks and integration test suite (Vitest/Supertest).
- Production deployment with HTTPS and strict production CORS origins.
