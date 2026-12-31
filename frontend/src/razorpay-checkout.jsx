import { useState } from 'react';
import { send, money } from './api';
import { writeStorage } from './storage';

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
export const razorpayStorageKey = id => 'redstore-razorpay-' + id;

export function RazorpayCheckout({ cart, user, total, address, ready, enabled = true, pending, setPending, onComplete, onError }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  function handle(result) {
    if (['paid','review','cancelled','refunded'].includes(result.status)) {
      onComplete(result);
      return true;
    }
    return false;
  }
  async function open() {
    setBusy(true); setMessage('');
    try {
      await loadCheckout();
      const current = pending
        ? await send('/razorpay/orders/' + pending.orderId + '/resume', { items: cart })
        : await send('/razorpay/orders', { items: cart, expectedTotalPaise: total, deliveryAddress: address });
      if (handle(current)) return;
      writeStorage(razorpayStorageKey(user.id), current.orderId);
      setPending(current);
      const checkout = new window.Razorpay({
        key: current.keyId, order_id: current.razorpayOrderId, amount: current.totalPaise,
        currency: 'INR', name: 'RedStore', description: 'Test card payment', prefill: { email: user.email },
        config: { display: {
          blocks: { cards: { name: 'Pay by card', instruments: [{ method: 'card' }] } },
          sequence: ['block.cards'], preferences: { show_default_blocks: false }
        } },
        modal: { ondismiss: () => setMessage('Checkout closed. Check its status or resume when ready.') },
        handler: async response => {
          setBusy(true);
          try {
            const result = await send('/razorpay/orders/' + current.orderId + '/verify', response);
            if (!handle(result)) setMessage('Payment is awaiting capture. Check its status shortly.');
          } catch (error) { onError(error.message); } finally { setBusy(false); }
        }
      });
      checkout.on('payment.failed', () => setMessage('Payment failed. You can retry in Razorpay Checkout.'));
      checkout.open();
    } catch (error) { onError(error.message); } finally { setBusy(false); }
  }
  async function action(kind) {
    setBusy(true); setMessage('');
    try {
      const result = await send('/razorpay/orders/' + pending.orderId + '/' + kind);
      if (!handle(result)) setMessage('Payment is still pending. Check again shortly.');
    } catch (error) { onError(error.message); } finally { setBusy(false); }
  }
  return <section className="panel payment-method-card" aria-label="Razorpay Test Mode">
    <p className="payment-method-kicker">Test Mode</p>
    <h2>Razorpay card payment</h2>
    <p>Use Razorpay test cards. No real money is charged.</p>
    {pending && <div className="saved-order-summary"><strong>Saved checkout · {money(pending.totalPaise)}</strong>
      {pending.items?.map(item => <p key={item.productId}>{item.name} × {item.quantity}</p>)}</div>}
    <div className="payment-method-actions">
      <button className="btn" type="button" disabled={busy || !enabled || (!pending && (!ready || !address))} onClick={open}>
        {busy ? 'Please wait…' : pending ? 'Resume Razorpay Checkout' : 'Pay by card with Razorpay'}
      </button>
      {pending && <><button className="secondary" type="button" disabled={busy || !enabled} onClick={() => action('check')}>Check payment status</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => action('cancel')}>Cancel saved checkout</button></>}
    </div>
    {message && <p role="status">{message}</p>}
  </section>;
}
