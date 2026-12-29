import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useStore } from './store';

export function Account() {
  const { user, loading, authenticate, logout } = useStore();
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const location = useLocation(), navigate = useNavigate();
  async function submit(event) {
    event.preventDefault(); setError(''); setBusy(true);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await authenticate(mode, values);
      const from = location.state?.from;
      const destination = typeof from === 'string' && from.startsWith('/') && !from.startsWith('//')
        ? from : mode === 'login' ? '/' : '/account';
      navigate(destination, { replace: true });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function signOut() {
    setBusy(true); setError('');
    try { await logout(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  if (loading) return <section className="page small-container">Loading…</section>;
  if (user) return <section className="page small-container"><div className="panel"><h1>Account</h1>
    <p>{user.name}</p><p>{user.email}</p><div className="actions"><Link className="btn" to="/history">Purchase History</Link>
      <Link to="/transactions">Transactions</Link><button className="secondary" disabled={busy} onClick={signOut}>Sign out</button></div>
    {error && <p role="alert">{error}</p>}</div></section>;
  return <section className="account-page"><div className="small-container row"><div className="col-2"><img src="/images/image1.png" alt="Sports players"/></div>
    <div className="col-2"><div className="panel auth-panel"><div className="tabs">
      {['login','register'].map(m => <button key={m} className={mode === m ? 'selected' : ''} onClick={() => { setMode(m); setError(''); }}>{m === 'login' ? 'Login' : 'Register'}</button>)}
    </div><form onSubmit={submit} key={mode}>
      {mode === 'register' && <label>Name<input name="name" autoComplete="name" minLength="2" required/></label>}
      <label>Email<input type="email" name="email" autoComplete="email" required/></label>
      <label>Password<input type="password" name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength="8" required/></label>
      {error && <p role="alert">{error}</p>}<button className="btn" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Login' : 'Register'}</button>
    </form></div></div></div></section>;
}
