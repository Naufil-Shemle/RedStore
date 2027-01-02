import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, dateTime, money, send } from './api';
import { useStore } from './store';
import './history.css';

function OrderRecord({ order, transactionView = false, onRefund }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function refund() {
    if (!window.confirm('Refund this simulated order?')) return;
    setBusy(true); setError('');
    try { await send('/orders/' + order.order_id + '/refund'); onRefund(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <article className="history-card">
    <div className="history-card-header">
      <div><p className="history-label">{transactionView ? 'Transaction' : order.is_review ? 'Payment review' : 'Order'}</p>
        <h2>{transactionView || order.is_review ? order.transaction_id : `#${order.order_id}`}</h2>
        <p className="history-date">{dateTime(order.paid_at || order.created_at)}</p>
      </div>
      <span className="paid-badge"><span aria-hidden="true"/> {order.status === 'refunded' ? 'Refunded' : order.status === 'cancelled' ? 'Cancelled' : order.status === 'payment_review' ? 'Payment under review' : order.status === 'review' ? (order.refunded_paise > 0 ? 'Partially refunded' : 'Payment under review') : 'Paid'}</span>
    </div>
    <div className="history-items">
      {order.items.map(item => <div className="history-item" key={item.productId}>
        <img src={item.image} alt=""/>
        <div className="history-item-name"><strong>{item.name}</strong><p>Qty {item.quantity} · {money(item.unitPaise)} each</p></div>
        <strong className="history-item-price">{money(item.unitPaise * item.quantity)}</strong>
      </div>)}
    </div>
    {order.delivery_address && <p className="history-date">Delivery address: {order.delivery_address}</p>}
    {order.status === 'payment_review' && <p role="status">This test payment needs review. Keep the transaction ID and contact support before paying again for this order.</p>}
    {order.refunded_paise > 0 && <p>Refunded: {order.currency && order.currency !== 'INR' ? `${order.currency} ${(order.refunded_paise / 100).toFixed(2)}` : money(order.refunded_paise)}</p>}
    <div className="history-card-footer">
      <div className="history-id"><p className="history-label">{transactionView || order.is_review || order.transaction_id ? 'Transaction ID' : 'Order ID'}</p>
        <p className="identifier">{transactionView || order.is_review ? order.transaction_id : order.order_id}</p></div>
      <div className="history-total"><p className="history-label">{order.is_review ? 'Payment amount' : ['cancelled','review'].includes(order.status) ? 'Order total' : 'Total paid'}</p><strong>{order.is_review && order.currency !== 'INR' ? `${order.currency} ${(order.payment_paise / 100).toFixed(2)}` : money(order.is_review ? order.payment_paise : order.total_paise)}</strong></div>
    </div>
    {!transactionView && order.transaction_id && <Link className="history-link" to={`/transactions?transaction=${encodeURIComponent(order.transaction_id)}`}>View transaction →</Link>}
    {!transactionView && order.status === 'paid' && order.provider === 'demo' && <button className="secondary" disabled={busy} onClick={refund}>Request demo refund</button>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

export function History({ transactions = false }) {
  const { refreshInventory } = useStore();
  const [params, setParams] = useSearchParams();
  const query = transactions ? (params.get('transaction') || '').trim().toUpperCase() : '';
  const [draft, setDraft] = useState(query);
  const [orders, setOrders] = useState(null);
  const [listError, setListError] = useState('');
  const [result, setResult] = useState(null);
  const [searchVersion, setSearchVersion] = useState(0);
  const [page, setPage] = useState(0);
  const status = transactions ? 'transactions' : params.get('status') === 'cancelled' ? 'cancelled' : 'completed';
  const [count, setCount] = useState(0);

  useEffect(() => { setDraft(query); }, [query]);
  useEffect(() => {
    const controller = new AbortController();
    if (!query) {
      setListError('');
      api('/orders?limit=20&offset=' + page * 20 + '&status=' + status, { signal: controller.signal }).then(data => { setOrders(data.orders); setCount(data.total); })
        .catch(error => { if (error.name !== 'AbortError') setListError(error.message); });
    } else {
      api(`/transactions/${encodeURIComponent(query)}`, { signal: controller.signal })
        .then(data => setResult({ query, order: data.order }))
        .catch(error => {
          if (error.name !== 'AbortError') setResult({ query, error: error.status === 404 ? 'No transaction found for this ID.' : error.message });
        });
    }
    return () => controller.abort();
  }, [query, searchVersion, page, status]);
  function search(event) {
    event.preventDefault();
    const id = draft.trim().toUpperCase();
    setResult(null);
    if (id && id === query) setSearchVersion(version => version + 1);
    setParams(id ? { transaction: id } : {});
  }
  function clear() { setDraft(''); setResult(null); setParams({}); }
  const total = orders?.reduce((sum, order) => sum + order.total_paise, 0) || 0;
  const currentResult = result?.query === query ? result : null;
  return <section className="small-container page history-page">
    <div className="history-intro"><div><p className="history-eyebrow">Your RedStore account</p>
      <h1>{transactions ? 'Transactions' : 'Purchase History'}</h1>
      <p>{transactions ? 'Find and review your payment records.' : 'Review your completed orders and receipts.'}</p></div>
      <Link className="secondary history-nav" to={transactions ? '/history' : '/transactions'}>{transactions ? 'Purchase history' : 'Transaction search'} →</Link>
    </div>
    {transactions && <form className="history-search" onSubmit={search}>
      <label htmlFor="transaction-search">Search by transaction ID</label>
      <div className="history-search-controls"><input id="transaction-search" value={draft} onChange={e => setDraft(e.target.value)} placeholder="TX-…" maxLength="50" required/>
        <button className="btn" type="submit">Search</button>
        {query && <button className="secondary" type="button" onClick={clear}>Clear</button>}
      </div><p>Only transactions belonging to your account can be retrieved.</p>
    </form>}
    {query ? <div className="history-results" aria-live="polite">
      <h2 className="history-list-title">Search result</h2>
      {!currentResult ? <p>Searching…</p> : currentResult.error ? <p className="history-message" role="status">{currentResult.error}</p>
        : <OrderRecord order={currentResult.order} transactionView/>}
    </div> : <>
      {!transactions && orders && orders.length > 0 && <div className="history-stats">
        <div><p className="history-label">Orders</p><strong>{count}</strong></div>
        <div><p className="history-label">This page</p><strong>{money(total)}</strong></div>
      </div>}
      {!transactions && <label>Order status <select value={status} onChange={event => { setPage(0); setParams(event.target.value === 'completed' ? {} : { status: event.target.value }); }}>
        <option value="completed">Completed and refunded</option><option value="cancelled">Cancelled</option>
      </select></label>}
      <h2 className="history-list-title">{transactions ? 'All transactions' : status === 'cancelled' ? 'Cancelled orders' : 'Completed orders'}</h2>
      {listError ? <p role="alert">{listError}</p> : !orders ? <p>Loading purchases…</p> : orders.length === 0
        ? <div className="history-message">No matching orders yet. <Link className="history-link" to="/products">Browse products →</Link></div>
        : <div className="history-list">{orders.map(order => <OrderRecord key={order.order_id} order={order} transactionView={transactions} onRefund={() => {
          setSearchVersion(v => v + 1); void refreshInventory();
        }}/>)}</div>}
      {count > 20 && <div className="actions"><button className="secondary" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous</button>
        <span>Page {page + 1}</span><button className="secondary" disabled={(page + 1) * 20 >= count} onClick={() => setPage(p => p + 1)}>Next</button></div>}
    </>}
  </section>;
}
