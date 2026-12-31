import { useId, useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { send } from './api';
import './access-prompt.css';

export function AccessPrompt({ title = 'Sign in to continue', description = 'Create an account or sign in to continue securely.' }) {
  const id = useId();
  return <section className="access-prompt" aria-labelledby={id}>
    <div className="access-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v3"/>
    </svg></div>
    <div className="access-copy"><p className="access-kicker">RedStore account</p><h2 id={id}>{title}</h2>
      <p>{description}</p><p className="access-hint">You can keep browsing as a guest. Your cart stays on this device.</p>
      <div className="access-actions"><Link className="btn" to="/account?mode=login">Login</Link>
        <Link className="secondary" to="/account?mode=register">Create account</Link>
        <Link className="text-button" to="/products">Continue browsing</Link></div>
    </div>
  </section>;
}

export function EmailVerificationNotice({ email, accountLink = false }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(v => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  async function sendLink() {
    setBusy(true); setError(''); setFeedback('');
    try {
      await send('/auth/send-verification');
      setFeedback('Verification link sent to ' + email + '. Check your inbox or spam folder.');
      setWait(60);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <section className="verification-notice" aria-labelledby={id}>
    <div className="access-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>
    </svg></div>
    <div className="access-copy"><p className="access-kicker">Account security</p><h2 id={id}>Verify your email</h2>
      <p>Confirm <strong>{email}</strong> to unlock payments and receive your receipts. The link expires after 30 minutes.</p>
      <div className="access-actions"><button className="btn" type="button" disabled={busy || wait > 0} onClick={sendLink}>
        {busy ? 'Sending…' : wait ? 'Send again in ' + wait + 's' : 'Send verification email'}</button>
        {accountLink && <Link className="secondary" to="/account">Account settings</Link>}</div>
      {feedback && <p className="access-feedback" role="status">{feedback}</p>}
      {error && <p className="access-error" role="alert">{error}</p>}
    </div>
  </section>;
}
