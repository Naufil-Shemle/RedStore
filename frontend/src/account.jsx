import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useStore } from './store';
import { send } from './api';
import './account.css';

function AccountIcon({ name }) {
  const paths = {
    box: <><path d="m3 7 9-4 9 4v10l-9 4-9-4z"/><path d="m3 7 9 4 9-4M12 11v10M7.5 5l9 4"/></>,
    receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h4"/></>,
    eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3-8 8-8s8 3 8 8"/></>
  };
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function AccountDashboard({ user, busy, error, signOut }) {
  const { clearSession, setNotice } = useStore();
  const [passwordForm, setPasswordForm] = useState(false);
  const [actionError, setActionError] = useState('');
  async function changePassword(event) {
    event.preventDefault();
    try {
      await send('/auth/change-password', Object.fromEntries(new FormData(event.currentTarget)));
      clearSession(); setNotice('Password changed. Please sign in again.');
    } catch (e) { setActionError(e.message); }
  }
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map(part => part[0].toUpperCase()).join('');
  return <section className="account-shell"><div className="account-container">
    <div className="account-intro"><p className="account-kicker">Your RedStore account</p><h1>Account overview</h1><p>Manage your profile and review your purchases.</p></div>
    <div className="account-profile-card">
      <div className="account-avatar" aria-hidden="true">{initials}</div>
      <div className="account-profile-info"><span className="account-kicker">Signed in as</span><h2>{user.name}</h2><p>{user.email}</p></div>
      <button className="secondary account-signout" type="button" disabled={busy} onClick={signOut}>{busy ? 'Signing out…' : 'Sign out of all devices'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="panel account-security"><h2>Account security</h2>
      <button className="secondary" onClick={() => setPasswordForm(!passwordForm)}>Change password</button>
      {passwordForm && <form className="account-form" onSubmit={changePassword}>
        <label>Current password<input type="password" name="currentPassword" autoComplete="current-password" required/></label>
        <label>New password<input type="password" name="password" autoComplete="new-password" minLength="8" required/></label>
        <button className="btn">Update password</button>
      </form>}
      {actionError && <p role="alert">{actionError}</p>}
    </div>
    <h2 className="account-section-title">Your activity</h2>
    <div className="account-shortcuts">
      <Link className="account-shortcut" to="/payment"><span className="account-shortcut-icon"><AccountIcon name="box"/></span>
        <span><strong>Pending payment</strong><small>Resume or cancel demo checkout</small></span><span className="account-arrow" aria-hidden="true">→</span></Link>
      <Link className="account-shortcut" to="/history"><span className="account-shortcut-icon"><AccountIcon name="box"/></span>
        <span><strong>Purchase history</strong><small>View your completed orders</small></span><span className="account-arrow" aria-hidden="true">→</span></Link>
      <Link className="account-shortcut" to="/transactions"><span className="account-shortcut-icon"><AccountIcon name="receipt"/></span>
        <span><strong>Transactions</strong><small>Search and review payments</small></span><span className="account-arrow" aria-hidden="true">→</span></Link>
    </div>
  </div></section>;
}

export function Account() {
  const { user, loading, authenticate, logout, clearSession } = useStore();
  const location = useLocation(), navigate = useNavigate();
  const requestedMode = new URLSearchParams(location.search).get('mode');
  const [mode, setMode] = useState(requestedMode === 'register' ? 'register' : 'login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [resetFeedback, setResetFeedback] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const resetWait = Math.max(0, Math.ceil((retryAt - clock) / 1000));
  useEffect(() => {
    if (!retryAt || clock >= retryAt) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [retryAt, clock]);
  useEffect(() => {
    setMode(requestedMode === 'register' ? 'register' : 'login');
    setError('');
  }, [requestedMode]);
  const params = new URLSearchParams(location.search);
  const resetToken = params.get('reset');
  async function tokenAction(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget));
      await send('/auth/reset', { ...values, token: resetToken });
      if (resetToken) clearSession();
      navigate('/account', { replace: true, state: { message: 'Password reset. Sign in to continue.' } });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function forgot(event) {
    event.preventDefault();
    if (resetWait) return;
    setBusy(true); setError(''); setResetFeedback('');
    try {
      const result = await send('/auth/forgot-password', Object.fromEntries(new FormData(event.currentTarget)));
      const time = Date.now();
      setClock(time); setRetryAt(time + result.retryAfterSeconds * 1000);
      setResetFeedback('If this email is registered and eligible, a reset link will arrive shortly. Wait at least 60 seconds before requesting another.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function submit(event) {
    event.preventDefault(); setError(''); setBusy(true);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await authenticate(mode, values);
      const destination = location.state?.returnTo;
      const safeDestination = typeof destination === 'string' &&
        /^\/(history|transactions)(\?transaction=TX-[0-9A-F-]{36}|\?status=cancelled)?$/.test(destination);
      navigate(safeDestination ? destination : '/', { replace: true, state: { resumeCheckout: Boolean(location.state?.resumeCheckout) } });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function signOut() {
    setBusy(true); setError('');
    try { await logout(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  function switchMode(next) { setMode(next); setError(''); setResetFeedback(''); setShowPassword(false); }
  if (loading) return <section className="account-shell"><div className="account-container" role="status">Loading account…</div></section>;
  if (resetToken) return <section className="small-container page"><form className="panel account-form" onSubmit={tokenAction}>
    <h1>Reset password</h1>
    {resetToken && <label>New password<input type="password" name="password" minLength="8" autoComplete="new-password" required/></label>}
    {error && <p role="alert">{error}</p>}<button className="btn" disabled={busy}>Confirm</button>
  </form></section>;
  if (user) return <AccountDashboard user={user} busy={busy} error={error} signOut={signOut}/>;
  return <section className="account-shell"><div className="account-container account-auth-layout">
    <aside className="account-welcome"><p className="account-kicker">RedStore sportswear</p><h2>Your RedStore account</h2>
      <p>Manage your orders and keep track of your payments.</p>
      <img src="/images/image1.webp" alt=""/>
    </aside>
    <div className="account-form-card"><div className="account-form-icon"><AccountIcon name="user"/></div>
      <h1>{mode === 'login' ? 'Welcome back' : mode === 'forgot' ? 'Reset password' : 'Create an account'}</h1>
      {location.state?.message && <p role="status">{location.state.message}</p>}
      <p>{mode === 'login' ? 'Sign in to your RedStore account.' : 'Register to save your cart and purchase history.'}</p>
      <div className="account-mode-switch" aria-label="Account form">
        {['login','register'].map(m => <button type="button" key={m} aria-pressed={mode === m} className={mode === m ? 'selected' : ''} onClick={() => switchMode(m)}>{m === 'login' ? 'Login' : 'Sign up'}</button>)}
      </div>
      {mode === 'forgot' ? <form className="account-form" onSubmit={forgot}>
        <label>Email address<input type="email" name="email" required/></label>
        {resetFeedback && <p role="status">{resetFeedback}</p>}
        {error && <p role="alert">{error}</p>}<button className="btn" disabled={busy || resetWait > 0}>{resetWait ? `Send again in ${resetWait}s` : 'Send reset link'}</button>
        {resetWait > 0 && <p>Repeated requests may require a longer wait.</p>}
        <button type="button" className="secondary" onClick={() => switchMode('login')}>Back to login</button>
      </form> : <form className="account-form" onSubmit={submit} key={mode}>
        {mode === 'register' && <div className="account-field"><label htmlFor="account-name">Name</label><input id="account-name" name="name" autoComplete="name" minLength="2" required/></div>}
        <div className="account-field"><label htmlFor="account-email">Email address</label><input id="account-email" type="email" name="email" autoComplete="email" placeholder="you@example.com" required/></div>
        <div className="account-field"><label htmlFor="account-password">Password</label><div className="account-password">
          <input id="account-password" type={showPassword ? 'text' : 'password'} name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder={mode === 'login' ? 'Enter your password' : 'Create a password'} minLength="8" required/>
          <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}><AccountIcon name="eye"/></button>
        </div></div>
        {error && <p className="account-error" role="alert">{error}</p>}
        <button className="btn account-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Login' : 'Create account'}</button>
        {mode === 'login' && <button type="button" className="text-button" onClick={() => switchMode('forgot')}>Forgot password?</button>}
      </form>}
    </div>
  </div></section>;
}
