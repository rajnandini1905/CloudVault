import { useEffect, useState } from 'react';
import { api } from './api/client';
import { useAuth } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { StatusBar } from './components/StatusBar';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { PublicSharePage } from './pages/PublicSharePage';

export default function App() {
  const shareMatch = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]{16,128})$/);
  if (shareMatch) {
    return <PublicSharePage token={shareMatch[1]} />;
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const { user, loading } = useAuth();
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');

  useEffect(() => {
    let active = true;

    async function fetchHealth() {
      try {
        const data = await api.getHealth();
        if (active) {
          setHealth(data);
          setHealthError('');
        }
      } catch {
        if (active) {
          setHealth(null);
          setHealthError(
            'Unable to reach the CloudVault Express API. Make sure the backend is running on port 5000.'
          );
        }
      }
    }

    fetchHealth();
    const interval = setInterval(fetchHealth, 30000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const providerLabel =
    health?.components?.storageProvider === 's3' ? 'AWS S3 (optional)' : 'Backblaze B2';

  return (
    <div className="app-shell">
      <Navbar />
      <StatusBar health={health} healthError={healthError} />

      <main>
        <div className="container">
          {loading ? (
            <div className="card empty-state">Restoring session…</div>
          ) : user ? (
            <DashboardPage health={health} />
          ) : (
            <AuthPage health={health} />
          )}
        </div>
      </main>

      <footer className="footer">
        CloudVault · React + Vite · Express.js · MongoDB · JWT · {providerLabel}
      </footer>
    </div>
  );
}
