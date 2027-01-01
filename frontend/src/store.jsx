import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api, send } from './api';
import { readStorage, writeStorage } from './storage';

const Store = createContext(null);
const key = 'redstore-guest-cart';
const signal = 'redstore-cart-change';
const inventorySignal = 'redstore-inventory-change';
export const stockLimit = product => Math.max(0, Math.min(20, product?.stock_quantity ?? 0));
function guestCart() {
  try {
    const data = JSON.parse(readStorage(key) || '[]');
    if (!Array.isArray(data)) return [];
    const seen = new Set();
    return data.filter(i => Number.isInteger(i?.productId) && i.productId > 0 && i.productId <= 2147483647 && Number.isInteger(i.quantity) && i.quantity >= 1 && i.quantity <= 20 && !seen.has(i.productId) && seen.add(i.productId));
  } catch { return []; }
}
export function StoreProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState([]);
  const [catalogError, setCatalogError] = useState('');
  const [cart, setCart] = useState(guestCart);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const productRequest = useRef(0);
  const currentUser = useRef(null);
  function identify(value) { currentUser.current = value; setUser(value); }
  function clearSession() { identify(null); setCart(guestCart()); }
  async function loadProducts() {
    const request = ++productRequest.current;
    setCatalogError('');
    try {
      const data = await api('/products');
      if (request === productRequest.current) setProducts(data.products);
    } catch (error) {
      if (request === productRequest.current) setCatalogError(error.message || 'Products could not be loaded.');
    }
  }
  async function refreshInventory() {
    writeStorage(inventorySignal, String(Date.now()) + Math.random());
    await loadProducts();
  }
  async function mergeCart() {
    const local = guestCart();
    const data = local.length ? await send('/cart/merge', { items: local }) : await api('/cart');
    if (local.length) writeStorage(key, null);
    setCart(data.items);
    if (data.skipped?.length) setNotice('Unavailable products were removed from your cart.');
    else if (data.adjusted?.length) setNotice('Cart quantities were adjusted to available stock.');
  }
  useEffect(() => {
    void loadProducts();
    (async () => {
      try {
        const { user: current } = await api('/auth/me');
        identify(current);
        try { await mergeCart(); } catch (error) { setNotice(error.message); }
      } catch (error) { if (error.status !== 401) setNotice(error.message); }
      finally { setLoading(false); }
    })();
    function expired() { clearSession(); setNotice('Please sign in again.'); }
    window.addEventListener('redstore-session-expired', expired);
    return () => window.removeEventListener('redstore-session-expired', expired);
  }, []);
  useEffect(() => {
    async function sync() {
      void loadProducts();
      if (!currentUser.current) setCart(guestCart());
      else try { setCart((await api('/cart')).items); } catch { /* The next focus can retry. */ }
    }
    function storage(event) {
      if (event.key === key || event.key === signal) void sync();
      if (event.key === inventorySignal) void loadProducts();
    }
    window.addEventListener('storage', storage);
    window.addEventListener('focus', sync);
    return () => { window.removeEventListener('storage', storage); window.removeEventListener('focus', sync); };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  async function authenticate(mode, values) {
    const { user: current } = await send('/auth/' + mode, values);
    identify(current);
    try { await mergeCart(); } catch (error) { setNotice('Cart sync failed. ' + error.message); }
    if (mode === 'register') setNotice('Account created. Welcome to RedStore.');
  }
  async function logout() {
    await send('/auth/logout');
    writeStorage(key, null); clearSession(); writeStorage(signal, String(Date.now()));
  }
  async function mutate(action, guestAction) {
    if (lock.current) return false;
    lock.current = true; setBusy(true);
    try {
      if (currentUser.current) {
        setCart((await action()).items);
        writeStorage(signal, String(Date.now()) + Math.random());
      } else {
        const next = guestAction(guestCart());
        writeStorage(key, JSON.stringify(next)); setCart(next);
      }
      return true;
    } catch (error) { setNotice(error.message); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  async function add(productId, quantity) {
    const existing = cart.find(i => i.productId === productId);
    const product = products.find(p => p.id === productId);
    if ((existing?.quantity || 0) + quantity > stockLimit(product)) {
      setNotice('Requested quantity exceeds available stock or the 20-unit cart limit.'); return false;
    }
    const ok = await mutate(() => send('/cart/items', { productId, quantity }), items => {
      const found = items.find(i => i.productId === productId);
      return found ? items.map(i => i === found ? { ...i, quantity: Math.min(20, i.quantity + quantity) } : i) : [...items, { productId, quantity }];
    });
    if (ok) setNotice('Added to cart.');
    return ok;
  }
  const setQuantity = (id, quantity) => {
    const existing = cart.find(i => i.productId === id);
    const limit = stockLimit(products.find(p => p.id === id));
    if (!existing || !Number.isInteger(quantity) || quantity < 1 || quantity > 20 || (quantity > existing.quantity && quantity > limit)) {
      setNotice('Requested quantity exceeds available stock.'); return Promise.resolve(false);
    }
    return mutate(() => send('/cart/items/' + id, { quantity }, 'PATCH'), items => items.map(i => i.productId === id ? { ...i, quantity } : i));
  };
  const removeItem = id => mutate(() => api('/cart/items/' + id, { method: 'DELETE' }), items => items.filter(i => i.productId !== id));
  async function refreshCart() {
    await refreshInventory();
    if (currentUser.current) { setCart((await api('/cart')).items); writeStorage(signal, String(Date.now()) + Math.random()); }
  }
  return <Store.Provider value={{ user, loading, products, catalogError, loadProducts, refreshInventory, cart, busy, notice, setNotice, authenticate, logout, setQuantity, removeItem, add, refreshCart, setUser: identify, clearSession }}>{children}</Store.Provider>;
}
export const useStore = () => useContext(Store);
