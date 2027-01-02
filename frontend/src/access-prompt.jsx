import { useId } from 'react';
import { Link } from 'react-router-dom';
import './access-prompt.css';

export function AccessPrompt({ title = 'Sign in to continue', description = 'Create an account or sign in to continue securely.', resumeCheckout = false, returnTo }) {
  const id = useId();
  return <section className="access-prompt" aria-labelledby={id}>
    <div className="access-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v3"/>
    </svg></div>
    <div className="access-copy"><p className="access-kicker">RedStore account</p><h2 id={id}>{title}</h2>
      <p>{description}</p><p className="access-hint">You can keep browsing as a guest. Your cart stays on this device.</p>
      <div className="access-actions"><Link className="btn" to="/account?mode=login" state={{ resumeCheckout, returnTo }}>Login</Link>
        <Link className="secondary" to="/account?mode=register" state={{ resumeCheckout, returnTo }}>Create account</Link>
        <Link className="text-button" to="/products">Continue browsing</Link></div>
    </div>
  </section>;
}
