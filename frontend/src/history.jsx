import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, dateTime, money } from './api';
import './history.css';

function OrderRecord({ order, transactionView = false }) {
  return <article className="history-card">
    <div className="history-card-header">
      <div><p className="history-label">{transactionView ? 'Transaction' : 'Order'}</p>
        <h2>{transactionView ? order.transaction_id : `#${order.order_id}`}</h2>
        <p className="history-date">{dateTime(order.paid_at)}</p>
      </div>
      <span className="paid-badge"><span aria-hidden="true"/> Paid</span>
    </div>
    <div className="history-items">
      {order.items.map(item => <div className="history-item" key={item.productId}>
        <img src={item.image} alt=""/>
        <div className="history-item-name"><strong>{item.name}</strong><p>Qty {item.quantity} · {money(item.unitPaise)} each</p></div>
        <strong className="history-item-price">{money(item.unitPaise * item.quantity)}</strong>
      </div>)}
    </div>
    <div className="history-card-footer">
      <div className="history-id"><p className="history-label">{transactionView ? 'Order ID' : 'Transaction ID'}</p>
        <p className="identifier">{transactionView ? order.order_id : order.transaction_id}</p></div>
      <div className="history-total"><p className="history-label">Total paid</p><strong>{money(order.total_paise)}</strong></div>
    </div>
    {!transactionView && <Link className="history-link" to={`/transactions?transaction=${encodeURIComponent(order.transaction_id)}`}>View transaction →</Link>}
  </article>;
}

export function History({ transactions = false }) {
  const [params, setParams] = useSearchParams();
  const query = transactions ? (params.get('transaction') || '').trim().toUpperCase() : '';
  const [draft, setDraft] = useState(query);
  const [orders, setOrders] = useState(null);
  const [listError, setListError] = useState('');
  const [result, setResult] = useState(null);
  const [searchVersion, setSearchVersion] = useState(0);

  useEffect(() => { setDraft(query); }, [query]);
  useEffect(() => {
    const controller = new AbortController();
    if (!query) {
      setListError('');
      api('/orders', { signal: controller.signal }).then(data => setOrders(data.orders))
        .catch(error => { if (error.name !== 'AbortError') setListError(error.message); });
    } else {
      api(`/transactions/${encodeURIComponent(query)}`, { signal: controller.signal })
        .then(data => setResult({ query, order: data.order }))
        .catch(error => {
          if (error.name !== 'AbortError') setResult({ query, error: error.status === 404 ? 'No transaction found for this ID.' : error.message });
        });
    }
    return () => controller.abort();
  }, [query, searchVersion]);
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
        <div><p className="history-label">Completed orders</p><strong>{orders.length}</strong></div>
        <div><p className="history-label">Total spent</p><strong>{money(total)}</strong></div>
      </div>}
      <h2 className="history-list-title">{transactions ? 'All transactions' : 'Completed orders'}</h2>
      {listError ? <p role="alert">{listError}</p> : !orders ? <p>Loading purchases…</p> : orders.length === 0
        ? <div className="history-message">No successful purchases yet. <Link className="history-link" to="/products">Browse products →</Link></div>
        : <div className="history-list">{orders.map(order => <OrderRecord key={order.order_id} order={order} transactionView={transactions}/>)}</div>}
    </>}
  </section>;
}
