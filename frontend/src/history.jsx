import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, dateTime, money } from './api';

function OrderRecord({ order }) {
  return <article className="panel order-record"><h2>Transaction</h2>
    <p className="identifier">{order.transaction_id}</p><p className="identifier">Order {order.order_id}</p>
    <p>{dateTime(order.paid_at)}</p>
    {order.items.map(i => <div className="summary-line" key={i.productId}><span>{i.name} × {i.quantity}</span><span>{money(i.unitCents * i.quantity)}</span></div>)}
    <div className="summary-line total"><strong>Total</strong><strong>{money(order.total_cents)}</strong></div>
  </article>;
}
export function History({ transactions = false }) {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  const [found, setFound] = useState(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => { api('/orders').then(d => setOrders(d.orders)).catch(e => setError(e.message)); }, []);
  async function search(e) {
    e.preventDefault(); setError(''); setFound(null); setSearching(true);
    const id = new FormData(e.currentTarget).get('transactionId').trim().toUpperCase();
    try { setFound((await api(`/transactions/${encodeURIComponent(id)}`)).order); }
    catch (e) { setError(e.message); } finally { setSearching(false); }
  }
  return <section className="small-container page"><div className="section-heading"><h1>{transactions ? 'Transactions' : 'Purchase History'}</h1>
    <Link to={transactions ? '/history' : '/transactions'}>{transactions ? 'Purchase history' : 'Transaction search'}</Link></div>
    {transactions && <><form className="panel" onSubmit={search}><label>Transaction ID<input name="transactionId" placeholder="TX-…" required maxLength="50"/></label>
      <button className="btn" disabled={searching}>Search</button></form>{found && <OrderRecord order={found}/>}</>}
    {error && <p role="alert">{error}</p>}
    {orders === null && !error && <p>Loading purchases…</p>}
    {orders?.length === 0 && <p>No successful purchases yet. <Link to="/products">Browse products</Link></p>}
    {orders?.map(order => <OrderRecord key={order.order_id} order={order}/>)}
  </section>;
}
