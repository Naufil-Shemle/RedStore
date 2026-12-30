import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useStore } from './store';
import { send, money } from './api';
import { OrderSummary } from './shop-pages';
import { RazorpayCheckout } from './razorpay-checkout';
import './payment-dialog.css';
import './checkout.css';

const pendingKey = id => `redstore-pending-${id}`;
const successKey = id => `redstore-success-${id}`;
function read(key) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (value && value.totalPaise === undefined && value.totalCents !== undefined) {
      value.totalPaise = value.totalCents;
      delete value.totalCents;
    }
    return value;
  } catch { return null; }
}
function PaymentErrorDialog({ message, onDismiss }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  const insufficient = message === 'Insufficient simulated balance';
  return <dialog ref={dialog} className="payment-error-dialog" aria-labelledby="payment-error-title" aria-describedby="payment-error-description"
    onCancel={event => { event.preventDefault(); onDismiss(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onDismiss();
    }}>
    <div className="payment-error-icon" aria-hidden="true">!</div>
    <h2 id="payment-error-title">{insufficient ? 'Insufficient simulated balance' : 'Payment needs attention'}</h2>
    <p id="payment-error-description">{insufficient ? 'This demo card does not have enough balance for your order. Try another demo card or update your cart.' : message}</p>
    <button type="button" className="btn" autoFocus onClick={onDismiss}>Got it</button>
  </dialog>;
}
export function Checkout() {
  const { cart, user, products, updateCart, busy, catalogError } = useStore();
  const [editing, setEditing] = useState(false);
  const rows = cart.map(item => ({ ...item, product: products.find(p => p.id === item.productId) }));
  const ready = rows.every(item => item.product);
  const total = rows.reduce((sum, item) => sum + (item.product?.price_paise || 0) * item.quantity, 0);
  function changeQuantity(id, quantity) {
    if (quantity < 1 || quantity > 20) return;
    updateCart(cart.map(item => item.productId === id ? { ...item, quantity } : item));
  }
  function removeItem(id) { updateCart(cart.filter(item => item.productId !== id)); }
  if (!cart.length) return <Navigate to="/cart" replace/>;
  return <section className="small-container page checkout-view"><h1>Checkout</h1>
    <div className="panel checkout-summary">
      <div className="checkout-summary-heading"><div><h2>Order summary</h2><p>{editing ? 'Update quantities or remove items below.' : 'Review your items before payment.'}</p></div>
        <button type="button" className="secondary" disabled={busy || !ready} aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Done editing' : 'Edit cart'}</button>
      </div>
      {!ready ? <p role="status">{catalogError || 'Loading products…'}</p> : <>
        <div className="checkout-items">{rows.map(item => <article className="checkout-item" key={item.productId}>
          <img src={item.product.image} alt=""/>
          <div className="checkout-item-details"><h3>{item.product.name}</h3><p>{money(item.product.price_paise)} each</p>
            {editing ? <div className="checkout-item-controls">
              <div className="checkout-stepper" role="group" aria-label={`Quantity for ${item.product.name}`}>
                <button type="button" aria-label={`Decrease quantity of ${item.product.name}`} disabled={busy || item.quantity <= 1} onClick={() => changeQuantity(item.productId, item.quantity - 1)}>−</button>
                <span aria-live="polite">{item.quantity}</span>
                <button type="button" aria-label={`Increase quantity of ${item.product.name}`} disabled={busy || item.quantity >= 20} onClick={() => changeQuantity(item.productId, item.quantity + 1)}>+</button>
              </div>
              <button type="button" className="text-button" disabled={busy} onClick={() => removeItem(item.productId)}>Remove</button>
            </div> : <p>Quantity {item.quantity}</p>}
          </div><strong>{money(item.product.price_paise * item.quantity)}</strong>
        </article>)}</div>
        <div className="summary-line total"><strong>Total</strong><strong>{money(total)}</strong></div>
      </>}
    </div>
    <p>Signed in as {user.email}</p><div className="actions"><Link className="btn" aria-disabled={busy || !ready} onClick={event => { if (busy || !ready) event.preventDefault(); }} to="/payment">Continue to Payment →</Link></div>
  </section>;
}
export function Payment() {
  const { cart, user } = useStore();
  const navigate = useNavigate();
  const [pending, setPending] = useState(() => read(pendingKey(user.id)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const result = await send('/payments/intent', { ...fields, items: cart });
      const saved = { ...result, sentAt: Date.now() };
      sessionStorage.setItem(pendingKey(user.id), JSON.stringify(saved));
      navigate('/verify');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true); setError('');
    try { await send(`/payments/${pending.intentId}/cancel`); sessionStorage.removeItem(pendingKey(user.id)); setPending(null); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  if (!cart.length && !pending) return <Navigate to="/cart" replace/>;
  return <section className="small-container page"><h1>Custom Payment Gateway</h1>
    {pending ? <div className="panel"><p>Pending payment for {money(pending.totalPaise)}.</p><div className="actions">
      <Link className="btn" to="/verify">Resume verification</Link><button className="secondary" disabled={busy} onClick={cancel}>Cancel payment</button>
    </div></div> : <><OrderSummary/><RazorpayCheckout onError={setError}/><form className="panel payment-form" onSubmit={submit}>
      <h2>Demo card payment</h2><p>Only fictional demo cards are accepted. No real card details are needed.</p>
      <label>Demo card ID<input name="cardId" placeholder="DEMO-1001" pattern="DEMO-[0-9]{4}" required/></label>
      <label>Valid until<input type="date" name="validUntil" required/></label>
      <p className="hint">Try DEMO-1001 with 2099-12-31. See the README for other test cards.</p>
      <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send email code'}</button>
    </form></>}
    {error && <PaymentErrorDialog message={error} onDismiss={() => setError('')}/>}
  </section>;
}
export function Verify() {
  const { user, refreshCart, setNotice } = useStore();
  const navigate = useNavigate();
  const [pending, setPending] = useState(() => read(pendingKey(user.id)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  if (!pending) return <Navigate to="/payment" replace/>;
  const wait = Math.max(0, Math.ceil((pending.sentAt + 60000 - now) / 1000));
  async function verify(e) {
    e.preventDefault(); setBusy(true); setError('');
    const otp = new FormData(e.currentTarget).get('otp');
    try {
      const result = await send(`/payments/${pending.intentId}/verify`, { otp });
      sessionStorage.setItem(successKey(user.id), JSON.stringify(result));
      sessionStorage.removeItem(pendingKey(user.id));
      try { await refreshCart(); } catch { setNotice('Payment succeeded. Refresh the page to update your cart.'); }
      navigate('/success', { replace: true });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function resend() {
    setBusy(true); setError('');
    try {
      await send(`/payments/${pending.intentId}/resend`);
      const next = { ...pending, sentAt: Date.now() }; setPending(next);
      sessionStorage.setItem(pendingKey(user.id), JSON.stringify(next)); setNotice('A new code was sent.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true); setError('');
    try { await send(`/payments/${pending.intentId}/cancel`); sessionStorage.removeItem(pendingKey(user.id)); navigate('/payment', { replace: true }); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <section className="small-container page"><form className="panel payment-form" onSubmit={verify}>
    <h1>Verify Payment</h1><p>Enter the six-digit code sent to {user.email}.</p><p>Order total {money(pending.totalPaise)}</p>
    <label>Email code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required/></label>
    <div className="actions"><button className="btn" disabled={busy}>Confirm payment</button>
      <button className="secondary" type="button" disabled={busy || wait > 0} onClick={resend}>{wait ? `Resend in ${wait}s` : 'Resend code'}</button>
      <button className="text-button" type="button" disabled={busy} onClick={cancel}>Cancel</button></div>
  </form>{error && <PaymentErrorDialog message={error} onDismiss={() => setError('')}/>}</section>;
}
export function Success() {
  const { user } = useStore();
  const result = read(successKey(user.id));
  if (!result) return <Navigate to="/history" replace/>;
  return <section className="small-container page"><div className="panel"><h1>Payment Successful</h1>
    <p>Amount {money(result.totalPaise)}</p><p className="identifier">Order ID {result.orderId}</p>
    <p className="identifier">Transaction ID {result.transactionId}</p><p>Your receipt will be sent to {user.email}.</p>
    <div className="actions"><Link className="btn" to="/history">Purchase History</Link><Link to="/products">Continue shopping</Link></div>
  </div></section>;
}
