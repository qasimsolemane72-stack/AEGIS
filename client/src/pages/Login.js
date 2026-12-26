import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, Loader } from 'lucide-react';
import { login, register, enableStaticDemoSession } from '../services/api';
import './Login.css';

export default function Login() {
  const navigate = useNavigate();
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const demoEnabled = process.env.REACT_APP_DEMO_MODE !== 'false';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = mode === 'login'
        ? await login(username, password)
        : await register(username, password);
      localStorage.setItem('token', res.data.token);
      localStorage.setItem('user', JSON.stringify(res.data.user));
      navigate('/');
    } catch (err) {
      setError(err.response?.data?.error || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = () => {
    setMode('login');
    setUsername('admin');
    setPassword('admin123');
  };

  return (
    <div className="page login-shell">
      <section className="hero">
        <div className="hero__frame">
          <div className="hero__glow" aria-hidden="true" />
          <div className="hero__scrim" />

          <div className="hero__top-right">
            <div className="login-chip">
              <span className="trust-dot" />
              Air-Gapped · Zero Telemetry
            </div>
          </div>

          <div className="hero__copy">
            <div className="login-kicker">AEGIS · Air-Gapped Formal Methods</div>
            <h1>Code Verifier</h1>
            <p>Sandboxed Clang AST analysis, Z3 SMT proofs, and safe C-to-Rust modernization — 100% offline.</p>
          </div>

          <div className="hero__bottom-left">
            <form className="login-form" onSubmit={handleSubmit}>
              <div className="login-brand">
                <Shield size={22} />
                <div>
                  <div className="brand-title">{mode === 'login' ? 'Sign in' : 'Create Analyst Account'}</div>
                  <div className="brand-sub">RBAC-protected local workspace</div>
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="username">Username</label>
                <input
                  id="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
              <div className="form-row">
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                />
              </div>
              {error && <div className="login-error">{error}</div>}
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? <Loader size={16} className="spin" /> : null}
                {loading ? ' Authenticating…' : mode === 'login' ? 'Sign in' : 'Register'}
              </button>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 12 }}>
                <button
                  type="button"
                  style={{ color: 'var(--text-secondary)', textDecoration: 'underline' }}
                  onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}
                >
                  {mode === 'login' ? 'Need an account?' : 'Back to sign in'}
                </button>
                {demoEnabled && mode === 'login' && (
                  <button
                    type="button"
                    style={{ color: 'var(--info)', fontWeight: 500 }}
                    onClick={fillDemo}
                  >
                    Fill Demo Admin
                  </button>
                )}
              </div>
              {demoEnabled && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ marginTop: 8, width: '100%' }}
                  onClick={() => {
                    enableStaticDemoSession();
                    navigate('/transpilation');
                  }}
                >
                  Explore Interactive Demo (No Login)
                </button>
              )}
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}
