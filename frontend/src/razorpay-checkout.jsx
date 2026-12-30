import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, send, money } from './api';
import { useStore } from './store';

let checkoutScript;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!checkoutScript) checkoutScript = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => window.Razorpay ? resolve() : reject(new Error('Razorpay Checkout could not be loaded.'));
    script.onerror = () => reject(new Error('Razorpay Checkout could not be loaded.'));
    document.body.appendChild(script);
  }).catch(error => { checkoutScript = null; throw error; });
  return checkoutScript;
}

export function RazorpayCheckout({ onError }) {
  const { cart, user, refreshCart, setNotice } = useStore();
  const navigate = useNavigate();
  const storageKey = `redstore-razorpay-${user.id}`;
  const [enabled, setEnabled] = useState(false);
  const [order, setOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const config = await api('/razorpay/config');
        if (!active) return;
        setEnabled(config.enabled);
        const id = localStorage.getItem(storageKey);
        if (config.enabled && id) {
          try {
            const saved = await api(`/razorpay/orders/${id}`);
            if (active) setOrder(saved);
          } catch (error) {
            if (error.status === 404) localStorage.removeItem(storageKey);
            else throw error;
          }
        }
      } catch (error) { if (active && error.status !== 401) onError(error.message); }
    })();
    return () => { active = false; };
  }, [storageKey]);

  async function finish(result) {
    if (result.status !== 'paid') {
      setMessage('Payment is awaiting capture. Check its status again shortly.');
      return;
    }
    sessionStorage.setItem(`redstore-success-${user.id}`, JSON.stringify(result));
    localStorage.removeItem(storageKey);
    try { await refreshCart(); } catch { setNotice('Payment succeeded. Refresh to update your cart.'); }
    navigate('/success', { replace: true });
  }
  async function check() {
    setBusy(true); setMessage('');
    try { await finish(await send(`/razorpay/orders/${order.orderId}/check`)); }
    catch (error) { onError(error.message); } finally { setBusy(false); }
  }
  async function open() {
    setBusy(true); setMessage('');
    try {
      await loadCheckout();
      let current = order;
      if (!current) {
        current = await send('/razorpay/orders', { items: cart });
        localStorage.setItem(storageKey, current.orderId);
        setOrder(current);
      } else {
        const result = await send(`/razorpay/orders/${current.orderId}/check`);
        if (result.status === 'paid') { await finish(result); return; }
      }
      const checkout = new window.Razorpay({
        key: current.keyId, order_id: current.razorpayOrderId, amount: current.totalPaise,
        currency: 'INR', name: 'RedStore', description: 'Test card payment',
        prefill: { email: user.email },
        config: { display: {
          blocks: { cards: { name: 'Pay by card', instruments: [{ method: 'card' }] } },
          sequence: ['block.cards'], preferences: { show_default_blocks: false }
        } },
        modal: { ondismiss: () => setMessage('Checkout closed. You can resume or check payment status.') },
        handler: async response => {
          setBusy(true);
          try { await finish(await send(`/razorpay/orders/${current.orderId}/verify`, response)); }
          catch (error) { onError(error.message); }
          finally { setBusy(false); }
        }
      });
      checkout.on('payment.failed', () => setMessage('Payment failed. You can retry in Razorpay Checkout.'));
      checkout.open();
    } catch (error) { onError(error.message); } finally { setBusy(false); }
  }
  async function startNew() {
    if (!window.confirm('Check the previous payment before starting again. It may still complete at Razorpay. Continue?')) return;
    setBusy(true);
    try {
      const result = await send(`/razorpay/orders/${order.orderId}/check`);
      if (result.status === 'paid') { await finish(result); return; }
      localStorage.removeItem(storageKey);
      setOrder(null);
      setMessage('Saved checkout removed. The previous payment may still complete.');
    } catch (error) { onError(error.message); } finally { setBusy(false); }
  }
  if (!enabled) return null;
  return <section className="panel payment-form">
    <h2>Razorpay card payment</h2>
    <p>Test Mode · No real money is charged.</p>
    {order && <p>Saved order total {money(order.totalPaise)}</p>}
    <div className="actions">
      <button className="btn" type="button" disabled={busy || (!cart.length && !order)} onClick={open}>
        {busy ? 'Please wait…' : order ? 'Resume Razorpay Checkout' : 'Pay by card with Razorpay'}
      </button>
      {order && <button className="secondary" type="button" disabled={busy} onClick={check}>Check payment status</button>}
      {order && <button className="text-button" type="button" disabled={busy} onClick={startNew}>Start a new checkout</button>}
    </div>
    {message && <p role="status">{message}</p>}
  </section>;
}
