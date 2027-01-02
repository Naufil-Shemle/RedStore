import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useStore, stockLimit } from './store';
import { api, send, money } from './api';
import { OrderSummary } from './shop-pages';
import { readStorage, writeStorage } from './storage';
import { RazorpayCheckout, razorpayStorageKey } from './razorpay-checkout';
import { AccessPrompt } from './access-prompt';
import './payment-dialog.css';
import './checkout.css';

const successKey = id => `redstore-success-${id}`;
function read(key) {
  try {
    const value = JSON.parse(readStorage(key, true) || 'null');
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
  const { cart, user, loading, products, setQuantity, removeItem, busy, catalogError } = useStore();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [addressError, setAddressError] = useState('');
  const rows = cart.map(item => ({ ...item, product: products.find(p => p.id === item.productId) }));
  const ready = rows.every(item => item.product);
  const stockReady = ready && rows.every(item => item.quantity <= stockLimit(item.product));
  const total = rows.reduce((sum, item) => sum + (item.product?.price_paise || 0) * item.quantity, 0);
  function changeQuantity(id, quantity) {
    if (quantity < 1 || quantity > 20) return;
    void setQuantity(id, quantity);
  }
  if (loading) return <div className="page" role="status">Loading checkout…</div>;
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
                <button type="button" aria-label={`Increase quantity of ${item.product.name}`} disabled={busy || item.quantity >= stockLimit(item.product)} onClick={() => changeQuantity(item.productId, item.quantity + 1)}>+</button>
              </div>
              <button type="button" className="text-button" disabled={busy} onClick={() => removeItem(item.productId)}>Remove</button>
            </div> : <p>Quantity {item.quantity}</p>}
            {item.quantity > stockLimit(item.product) && <p role="status">Stock changed. Edit the cart to continue.</p>}
          </div><strong>{money(item.product.price_paise * item.quantity)}</strong>
        </article>)}</div>
        <div className="summary-line total"><strong>Total</strong><strong>{money(total)}</strong></div>
      </>}
    </div>
    {!user ? <AccessPrompt resumeCheckout title="Sign in to complete your order"
      description="Review your cart freely. An account is needed to save your order and continue to payment."/> :
    <form onSubmit={event => {
      event.preventDefault();
      if (busy || !stockReady || catalogError) return;
      const rawAddress = String(new FormData(event.currentTarget).get('address') || '');
      if (Array.from(rawAddress).some(c => (c.charCodeAt(0) < 32 && !/[\t\r\n]/.test(c)) || c.charCodeAt(0) === 127)) {
        setAddressError('Enter a complete delivery address with at least 10 characters.');
        return;
      }
      const address = rawAddress.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim();
      if (address.length < 10) {
        setAddressError('Enter a complete delivery address with at least 10 characters.');
        return;
      }
      setAddressError('');
      writeStorage('redstore-address-' + user.id, address, true);
      navigate('/payment');
    }}>
      <label>Delivery address<textarea name="address" minLength="10" maxLength="500" required aria-invalid={Boolean(addressError)} aria-describedby={addressError ? 'address-error' : undefined} defaultValue={readStorage('redstore-address-' + user.id, true) || ''} onChange={() => setAddressError('')}/></label>
      {addressError && <p id="address-error" role="alert">{addressError}</p>}
      <p>Signed in as {user.email}</p><div className="actions"><button className="btn" disabled={busy || !stockReady || !!catalogError}>Continue to Payment →</button></div>
    </form>}
  </section>;
}
export function Payment() {
  const { cart, user, products, catalogError, loadProducts, refreshCart, setNotice } = useStore();
  const navigate = useNavigate();
  const [pending, setPending] = useState(null);
  const [gatewayPending, setGatewayPending] = useState(null);
  const [gatewayEnabled, setGatewayEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const address = readStorage('redstore-address-' + user.id, true) || '';
  const ready = cart.length > 0 && cart.every(i => i.quantity <= stockLimit(products.find(p => p.id === i.productId))) && !catalogError;
  const total = cart.reduce((sum, i) => sum + (products.find(p => p.id === i.productId)?.price_paise || 0) * i.quantity, 0);
  function completeGateway(result) {
    if (result.status === 'pending') return;
    writeStorage(razorpayStorageKey(user.id), null);
    setGatewayPending(null);
    if (result.status === 'paid') {
      writeStorage(successKey(user.id), JSON.stringify(result), true);
      writeStorage('redstore-address-' + user.id, null, true);
      navigate('/success', { replace: true, state: result });
      void refreshCart().catch(() => setNotice('Payment succeeded. Refresh to update your cart.'));
    } else if (result.status === 'review') {
      setNotice('This test payment needs review. Check Transactions before paying again.');
      navigate('/transactions', { replace: true });
    } else if (result.status === 'refunded') {
      setNotice('This test payment was refunded.');
      navigate('/history', { replace: true });
    } else setNotice(result.gatewayUnconfirmed ? 'Checkout cancelled locally. Its gateway status will be checked when available.' : 'Saved checkout cancelled.');
  }
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [demo, gateway, saved] = await Promise.all([
          api('/payments/pending'), api('/razorpay/config'), api('/razorpay/pending')
        ]);
        if (!active) return;
        setPending(demo.pending); setGatewayEnabled(gateway.enabled); setGatewayPending(saved.pending);
        const id = readStorage(razorpayStorageKey(user.id));
        if (id && !saved.pending) {
          try {
            const order = await api('/razorpay/orders/' + id);
            if (active && order.status !== 'pending') completeGateway(order);
          } catch (e) {
            if (e.status === 404) writeStorage(razorpayStorageKey(user.id), null);
            else throw e;
          }
        }
      } catch (e) { if (active) setError(e.message); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [user.id]);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await send('/payments/intent', { ...fields, items: cart, expectedTotalPaise: total, deliveryAddress: address });
      navigate('/verify');
    } catch (e) {
      setError(e.message);
      if ([409,503].includes(e.status)) {
        try { setPending((await api('/payments/pending')).pending); } catch { /* Keep the original error visible. */ }
      }
    } finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true); setError('');
    try { await send('/payments/' + pending.intentId + '/cancel'); setPending(null); }
    catch (e) { setError(e.message); if ([404,409].includes(e.status)) setPending(null); } finally { setBusy(false); }
  }
  if (loading) return <section className="small-container page" role="status">Checking pending payments…</section>;
  if (!cart.length && !pending && !gatewayPending && !error) return <Navigate to="/cart" replace/>;
  return <section className="small-container page payment-page"><h1>Choose a payment method</h1>
    {pending ? <div className="panel"><h2>Pending demo payment</h2><p>Order total {money(pending.totalPaise)}.</p><div className="actions">
      <Link className="btn" to="/verify">Resume verification</Link><button className="secondary" disabled={busy} onClick={cancel}>Cancel payment</button>
    </div></div> : <>
      {ready && <OrderSummary/>}
      {!ready && !gatewayPending && <p role="status">{catalogError || 'Cart products are unavailable.'} {catalogError && <button className="secondary" onClick={loadProducts}>Try again</button>}</p>}
      {!address && !gatewayPending && <p role="status">Add a delivery address at <Link to="/checkout">checkout</Link> before paying.</p>}
      <div className={'payment-method-grid' + (gatewayPending ? ' single-method' : '')}>
        {!gatewayPending && <form className="panel payment-form payment-method-card" onSubmit={submit}>
          <p className="payment-method-kicker">Simulated gateway</p>
          <h2>Demo card payment</h2><p>Only fictional demo cards are accepted.</p>
          <label>Demo card ID<input name="cardId" placeholder="DEMO-1001" pattern="DEMO-[0-9]{4}" required/></label>
          <label>Valid until<input type="date" name="validUntil" required/></label>
          <p className="hint">Try DEMO-1001 with 2099-12-31.</p>
          <button className="btn" disabled={busy || !ready || !address}>{busy ? 'Sending…' : 'Send email code'}</button>
        </form>}
        {gatewayEnabled || gatewayPending ? <RazorpayCheckout cart={cart} user={user} total={total} address={address} enabled={gatewayEnabled}
          ready={ready} pending={gatewayPending} setPending={setGatewayPending}
          onComplete={completeGateway} onError={setError}/> :
          <section className="panel payment-method-card"><p className="payment-method-kicker">Test Mode</p><h2>Razorpay card payment</h2>
            <p>{gatewayPending ? 'A saved checkout is waiting. Restore your test keys to check its status.' : 'Configure Razorpay test keys on the backend to enable this option.'}</p></section>}
      </div>
    </>}
    {error && <PaymentErrorDialog message={error} onDismiss={() => setError('')}/>}
  </section>;
}
export function Verify() {
  const { user, refreshCart, loadProducts, setNotice } = useStore();
  const navigate = useNavigate();
  const [pending, setPending] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    api('/payments/pending').then(data => {
      setPending(data.pending);
      setDeadline(performance.now() + (data.pending?.resendAfterSeconds || 0) * 1000);
    }).catch(e => setError(e.message)).finally(() => setLoading(false));
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (loading) return <section className="small-container page">Loading payment…</section>;
  if (!pending) return <section className="small-container page">{error && <p role="alert">{error}</p>}<Navigate to="/payment" replace/></section>;
  const wait = Math.max(0, Math.ceil((deadline - now) / 1000));
  function recover(e) { if (e.status === 404 || e.message === 'Order was cancelled') { setNotice(e.message); navigate('/payment', { replace: true }); } else setError(e.message); }
  async function verify(e) {
    e.preventDefault(); setBusy(true); setError('');
    const otp = new FormData(e.currentTarget).get('otp');
    try {
      const result = await send('/payments/' + pending.intentId + '/verify', { otp });
      writeStorage(successKey(user.id), JSON.stringify(result), true);
      writeStorage('redstore-address-' + user.id, null, true);
      navigate('/success', { replace: true, state: result });
      try { await refreshCart(); } catch { setNotice('Payment succeeded. Refresh to update your cart.'); }
    } catch (e) { if (e.status === 409) void loadProducts(); recover(e); } finally { setBusy(false); }
  }
  async function resend() {
    setBusy(true); setError('');
    try {
      const response = await send('/payments/' + pending.intentId + '/resend');
      const time = performance.now();
      setNow(time); setDeadline(time + response.resendAfterSeconds * 1000); setNotice('A new code was sent.');
    } catch (e) {
      if (e.status === 409 || e.status === 404) {
        setNotice('This payment has expired or was cancelled. Start a new payment.');
        navigate('/payment', { replace: true });
      } else recover(e);
    } finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true); setError('');
    try { await send('/payments/' + pending.intentId + '/cancel'); navigate('/payment', { replace: true }); }
    catch (e) { recover(e); } finally { setBusy(false); }
  }
  return <section className="small-container page"><form className="panel payment-form" onSubmit={verify}>
    <h1>Verify Payment</h1><p>Enter the six-digit code sent to {user.email}.</p><p>Order total {money(pending.totalPaise)}</p>
    <label>Email code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required/></label>
    <div className="actions"><button className="btn" disabled={busy}>Confirm payment</button>
      <button className="secondary" type="button" disabled={busy || wait > 0} onClick={resend}>{wait ? 'Resend in ' + wait + 's' : 'Resend code'}</button>
      <button className="text-button" type="button" disabled={busy} onClick={cancel}>Cancel</button></div>
  </form>{error && <PaymentErrorDialog message={error} onDismiss={() => setError('')}/>}</section>;
}
export function Success() {
  const { user } = useStore();
  const location = useLocation();
  const result = location.state || read(successKey(user.id));
  if (!result) return <Navigate to="/history" replace/>;
  return <section className="small-container page"><div className="panel"><h1>Payment Successful</h1>
    <p>Amount {money(result.totalPaise)}</p><p className="identifier">Order ID {result.orderId}</p>
    <p className="identifier">Transaction ID {result.transactionId}</p><p>Your receipt will be sent to {user.email}.</p>
    <div className="actions"><Link className="btn" to="/history">Purchase History</Link><Link to="/products">Continue shopping</Link></div>
  </div></section>;
}
