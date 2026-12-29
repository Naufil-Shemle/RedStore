import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api, send } from './api';

const Store = createContext(null);
const key = 'redstore-guest-cart';
function guestCart() {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(data)) return [];
    const seen = new Set();
    return data.filter(i => Number.isInteger(i.productId) && i.productId > 0 && Number.isInteger(i.quantity) && i.quantity >= 1 && i.quantity <= 20 && !seen.has(i.productId) && seen.add(i.productId));
  } catch { return []; }
}
export function StoreProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState([]);
  const [catalogError, setCatalogError] = useState('');
  const [cart, setCart] = useState(guestCart);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    api('/products').then(d => setProducts(d.products)).catch(e => setCatalogError(e.message));
    (async () => {
      try {
        const { user: current } = await api('/auth/me');
        const local = guestCart();
        const data = local.length ? await send('/cart/merge', { items: local }) : await api('/cart');
        localStorage.removeItem(key);
        setUser(current); setCart(data.items);
      } catch (e) { if (e.status !== 401) setNotice(e.message); }
      finally { setLoading(false); }
    })();
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  async function authenticate(mode, values) {
    const { user: current } = await send(`/auth/${mode}`, values);
    const local = guestCart();
    try {
      const data = local.length ? await send('/cart/merge', { items: local }) : await api('/cart');
      localStorage.removeItem(key); setCart(data.items); setUser(current);
    } catch (error) {
      setUser(current);
      const data = await api('/cart'); setCart(data.items);
      setNotice(`Cart could not be merged. ${error.message}`);
    }
  }
  async function logout() {
    await send('/auth/logout');
    setUser(null); setCart([]); localStorage.removeItem(key);
  }
  async function updateCart(next) {
    if (lock.current) return false;
    lock.current = true; setBusy(true);
    try {
      if (user) setCart((await send('/cart', { items: next }, 'PUT')).items);
      else { localStorage.setItem(key, JSON.stringify(next)); setCart(next); }
      return true;
    } catch (e) { setNotice(e.message); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  async function add(productId, quantity) {
    const existing = cart.find(i => i.productId === productId);
    if ((existing?.quantity || 0) + quantity > 20) { setNotice('Maximum 20 units per product.'); return false; }
    const next = existing ? cart.map(i => i === existing ? { ...i, quantity: i.quantity + quantity } : i) : [...cart, { productId, quantity }];
    const ok = await updateCart(next);
    if (ok) setNotice('Added to cart.');
    return ok;
  }
  async function refreshCart() { if (user) setCart((await api('/cart')).items); }
  return <Store.Provider value={{ user, loading, products, catalogError, cart, busy, notice, setNotice, authenticate, logout, updateCart, add, refreshCart }}>{children}</Store.Provider>;
}
export const useStore = () => useContext(Store);
