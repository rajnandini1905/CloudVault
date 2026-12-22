import { useState } from 'react';
import { useAuth } from '../context/AuthContext';

export function AuthPage({ health }) {
  const { login, register } = useAuth();
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const dbStatus = health?.components?.mongodb || health?.components?.database;
  const dbConnected = dbStatus === 'connected';
  const jwtConfigured = Boolean(health?.components?.jwtConfigured);
  const providerLabel =
    health?.components?.storageProvider === 's3' ? 'AWS S3' : 'Backblaze B2';

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register(name, email, password);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-layout">
      <section className="auth-intro">
        <span className="eyebrow">Secure Cloud Storage</span>
        <h1>Store, organize, and access your files securely.</h1>
        <p className="intro-copy">
          CloudVault uses React + Vite, Node.js + Express, MongoDB for users and metadata, JWT
          authentication, and private {providerLabel} storage with short-lived presigned URLs.
        </p>

        <ul className="feature-list">
          <li>
            <span className="feature-dot" />
            <span>Private per-user isolation with bcrypt &amp; JWT</span>
          </li>
          <li>
            <span className="feature-dot" />
            <span>Direct presigned uploads &amp; downloads ({providerLabel})</span>
          </li>
          <li>
            <span className="feature-dot" />
            <span>Per-user storage quotas &amp; file type/size validation</span>
          </li>
          <li>
            <span className="feature-dot" />
            <span>Search, rename, filter, sort &amp; detailed file metadata</span>
          </li>
        </ul>
      </section>

      <div className="auth-wrapper">
        <div className="card">
          <div className="auth-card-head">
            <h2>{mode === 'login' ? 'Welcome back' : 'Create your vault'}</h2>
            <p>
              {mode === 'login'
                ? 'Sign in to manage your CloudVault files.'
                : 'Register a new account to start organizing your files.'}
            </p>
          </div>

          <div className="tab-switch" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`tab-btn ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setError('');
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={`tab-btn ${mode === 'register' ? 'active' : ''}`}
              onClick={() => {
                setMode('register');
                setError('');
              }}
            >
              Create account
            </button>
          </div>

          {health && (!dbConnected || !jwtConfigured) && (
            <div className="alert warning">
              {!dbConnected && (
                <div>
                  MongoDB is not connected yet. Check <code>MONGODB_URI</code> in{' '}
                  <code>backend/.env</code> and ensure the MongoDB service is running.
                </div>
              )}
              {!jwtConfigured && (
                <div>
                  JWT authentication is not configured yet. Set <code>JWT_SECRET</code> in{' '}
                  <code>backend/.env</code>.
                </div>
              )}
            </div>
          )}

          {error && <div className="alert error">{error}</div>}

          <form onSubmit={handleSubmit}>
            {mode === 'register' && (
              <div className="field">
                <label htmlFor="name">Full name</label>
                <input
                  id="name"
                  className="input"
                  type="text"
                  autoComplete="name"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Jane Doe"
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                className="input"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            <div className="field">
              <label htmlFor="password">Password</label>
              <div className="password-wrap">
                <input
                  id="password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting
                ? 'Please wait…'
                : mode === 'login'
                  ? 'Sign in to CloudVault'
                  : 'Create account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
