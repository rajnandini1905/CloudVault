import { useAuth } from '../context/AuthContext';

export function Navbar() {
  const { user, logout } = useAuth();

  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <div className="brand">
          <span className="brand-mark">CV</span>
          <span>CloudVault</span>
        </div>

        {user && (
          <div className="nav-actions">
            <span className="user-pill">
              Signed in as <strong>{user.name}</strong>
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={logout}>
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
