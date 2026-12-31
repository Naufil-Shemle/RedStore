import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useStore } from './store';
import { writeStorage } from './storage';
import { AccessPrompt, EmailVerificationNotice } from './access-prompt';

export function Icon({ name, size = 20 }) {
  const paths = {
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/></>,
    moon: <path d="M20 15A8 8 0 0 1 9 4a8.5 8.5 0 1 0 11 11Z"/>,
    cart: <><path d="M3 4h2l2 12h12l2-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></>,
    menu: <path d="M3 6h18M3 12h18M3 18h18"/>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
export function Layout() {
  const { user, cart, notice } = useStore();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  const [menu, setMenu] = useState(false);
  const location = useLocation();
  useEffect(() => { setMenu(false); }, [location.key]);
  useEffect(() => {
    if (location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
    else window.scrollTo(0, 0);
  }, [location.key, location.hash]);
  useEffect(() => { document.documentElement.dataset.theme = theme; writeStorage('redstore-theme', theme); }, [theme]);
  useEffect(() => {
    const name = location.pathname.split('/').filter(Boolean)[0];
    document.title = name ? name[0].toUpperCase() + name.slice(1) + ' | RedStore' : 'RedStore | Sportswear';
  }, [location.pathname]);
  const count = cart.reduce((n, i) => n + i.quantity, 0);
  return <>
    <div className={location.pathname === '/' ? 'hero-wrap' : 'nav-wrap'}>
      <div className="container"><div className="navbar app-navbar gap-2">
        <Link to="/" className="logo"><img src={theme === 'dark' ? '/images/logo-white.png' : '/images/logo.png'} alt="RedStore home" /></Link>
        <nav className={menu ? 'open' : ''} aria-label="Main navigation" onClick={event => { if (event.target.closest('a')) setMenu(false); }}><ul>
          <li><NavLink to="/" end>Home</NavLink></li><li><NavLink to="/products">Products</NavLink></li>
          <li><Link to="/#about">About</Link></li><li><Link to="/#contact">Contact</Link></li>
          <li><NavLink to="/account">{user ? 'Account' : 'Login'}</NavLink></li>
        </ul></nav>
        <button className="icon-button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}><Icon name={theme === 'light' ? 'moon' : 'sun'}/></button>
        <Link to="/cart" className="icon-button cart-link" aria-label={`Cart, ${count} items`}><Icon name="cart" size={25}/>{count > 0 && <span className="badge">{count}</span>}</Link>
        <button className="icon-button menu-button" aria-label="Toggle navigation" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="menu"/></button>
      </div></div>
      {location.pathname === '/' && <div className="container"><div className="row hero-row">
        <div className="col-2"><h1>Give Your Workout<br/> New Style</h1><p>Success isn't always about greatness. It's about consistency. Consistent hard work gains success. Greatness will come.</p><Link className="btn" to="/products">Explore Now →</Link></div>
        <div className="col-2"><img src="/images/image1.webp" alt="Sports players in action"/></div>
      </div></div>}
    </div>
    <main>
      {location.pathname === '/' && user && !user.email_verified_at && <div className="small-container">
        <EmailVerificationNotice email={user.email} accountLink/>
      </div>}
      <Outlet/>
    </main>
    <footer className="footer" id="contact"><div className="container footer-grid">
      <div id="about"><img className="footer-logo" src="/images/logo-white.png" alt="RedStore"/><p>Our purpose is to make the pleasure and benefits of sports accessible to the many.</p></div>
      <div><h3>Explore</h3><p><Link to="/products">Products</Link></p><p><Link to="/history">Purchase history</Link></p><p><Link to="/transactions">Transactions</Link></p></div>
      <div><h3>Contact</h3><p>RedStore demo storefront</p><p>For demo support, contact the project owner.</p></div>
    </div><p className="copyright">RedStore · Demo commerce</p></footer>
    {notice && <div className="toast" role="status">{notice}</div>}
  </>;
}
export function Protected() {
  const { user, loading } = useStore();
  const location = useLocation();
  if (loading) return <div className="page">Loading…</div>;
  if (user) return <Outlet/>;
  const history = ['/history','/transactions'].includes(location.pathname);
  return <div className="small-container page access-gate">
    <AccessPrompt title={history ? 'Sign in to view your purchases' : 'Sign in to continue payment'}
      description={history ? 'Purchase history and transaction details are private to your account.' : 'An account is required to complete checkout and keep your order secure.'}/>
  </div>;
}
