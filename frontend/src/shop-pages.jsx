import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useStore } from './store';
import { money } from './api';
import './cart.css';

export function Quantity({ value, onChange, disabled = false }) {
  return <select aria-label="Quantity" value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
    {Array.from({ length: 20 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
  </select>;
}
export function ProductCard({ product }) {
  return <article className="col-4 product-card"><Link to={`/products/${product.id}`}>
    <img src={product.image} alt={product.name}/><h4>{product.name}</h4></Link>
    <div className="rating" aria-label="Featured sportswear">★★★★<span>☆</span></div><p>{money(product.price_cents)}</p>
  </article>;
}
export function Home() {
  const { products, catalogError } = useStore();
  return <>
    <section className="categories"><div className="small-container"><div className="row category-grid">
      {[1,2,3].map(n => <Link to="/products" className="col-3" key={n}><img src={`/images/category-${n}.jpg`} alt={`Explore sportswear category ${n}`}/></Link>)}
    </div></div></section>
    <section className="small-container">{catalogError && <p role="alert">{catalogError}</p>}
      <h2 className="title">Featured Products</h2><div className="row product-grid">{products.filter(p => p.featured).map(p => <ProductCard key={p.id} product={p}/>)}</div>
      <h2 className="title">Latest Products</h2><div className="row product-grid">{products.filter(p => !p.featured && p.id !== 13).map(p => <ProductCard key={p.id} product={p}/>)}</div>
    </section>
    <section className="offer"><div className="small-container"><div className="row">
      <div className="col-2"><img className="offer-img" src="/images/exclusive.png" alt="Smart Band 4"/></div>
      <div className="col-2"><p>Exclusively Available on RedStore</p><h1>Smart Band 4</h1><small>Track your workouts with a full-touch color display.</small><br/><Link to="/products/13" className="btn">Buy Now →</Link></div>
    </div></div></section>
    <section className="testimonial"><div className="small-container"><div className="row testimonial-grid">
      {['Sean Parker','Mike Smith','Mabel Joe'].map((name, i) => <div className="col-3" key={name}>
        <div className="rating">★★★★★</div><p>Great sportswear for everyday training.</p><img src={`/images/user-${i + 1}.png`} alt=""/><h3>{name}</h3>
      </div>)}
    </div></div></section>
    <section className="brand"><div className="small-container"><div className="row brand-grid">
      {['godrej','oppo','coca-cola','paypal','philips'].map(name => <div className="col-5" key={name}><img src={`/images/logo-${name}.png`} alt={name}/></div>)}
    </div></div></section>
  </>;
}
export function Products() {
  const { products, catalogError } = useStore();
  const [sort, setSort] = useState('default');
  const sorted = [...products].sort((a,b) => sort === 'low' ? a.price_cents - b.price_cents : sort === 'high' ? b.price_cents - a.price_cents : sort === 'name' ? a.name.localeCompare(b.name) : a.id - b.id);
  return <section className="small-container page"><div className="section-heading"><h1>All Products</h1>
    <label>Sort <select value={sort} onChange={e => setSort(e.target.value)}><option value="default">Default</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option><option value="name">Name</option></select></label></div>
    {catalogError && <p role="alert">{catalogError}</p>}<div className="row product-grid">{sorted.map(p => <ProductCard key={p.id} product={p}/>)}</div>
  </section>;
}
export function ProductDetail() {
  const { id } = useParams();
  const { products, catalogError, add, busy } = useStore();
  const [quantity, setQuantity] = useState(1);
  const [gallery, setGallery] = useState(0);
  const navigate = useNavigate();
  useEffect(() => { setQuantity(1); setGallery(0); }, [id]);
  const product = products.find(p => p.id === Number(id));
  if (!product) return <section className="page small-container"><p>{catalogError || (products.length ? 'Product not found.' : 'Loading products…')}</p></section>;
  const images = product.id === 1 ? [product.image, ...[1,2,3,4].map(n => `/images/gallery-${n}.jpg`)] : [product.image];
  async function addItem() { if (await add(product.id, quantity)) navigate('/cart'); }
  return <section className="small-container page"><p><Link to="/">Home</Link> / <Link to="/products">Products</Link> / {product.name}</p>
    <div className="row detail-row"><div className="col-2"><img className="detail-image" src={images[gallery] || product.image} alt={product.name}/>
      {images.length > 1 && <div className="thumbs">{images.map((img, i) => <button key={img} onClick={() => setGallery(i)} aria-label={`View product image ${i + 1}`} aria-pressed={gallery === i}><img src={img} alt=""/></button>)}</div>}
    </div><div className="col-2 detail-copy"><h1>{product.name}</h1><h3>{money(product.price_cents)}</h3>
      <div className="actions"><Quantity value={quantity} onChange={setQuantity}/><button className="btn" disabled={busy} onClick={addItem}>Add to Cart</button></div>
      <h3>Product Details</h3><p>{product.description}</p></div></div>
    <h2 className="title">Related Products</h2><div className="row product-grid">{products.filter(p => p.id !== product.id).slice(0,4).map(p => <ProductCard key={p.id} product={p}/>)}</div>
  </section>;
}
export function Cart() {
  const { cart, products, updateCart, busy, catalogError } = useStore();
  const rows = cart.map(i => ({ ...i, product: products.find(p => p.id === i.productId) })).filter(i => i.product);
  const total = rows.reduce((n,i) => n + i.product.price_cents * i.quantity, 0);
  const count = cart.reduce((n, i) => n + i.quantity, 0);
  const change = (id, quantity) => updateCart(cart.map(i => i.productId === id ? { ...i, quantity } : i));
  return <section className="small-container page cart-view">
    <div className="cart-heading"><div><p className="cart-kicker">RedStore shopping</p><h1>Your Cart</h1>
      <p>{count ? `${count} ${count === 1 ? 'item' : 'items'} ready for checkout` : 'Your shopping bag'}</p></div>
      {count > 0 && <Link className="secondary cart-browse-link" to="/products">Browse products →</Link>}
    </div>
    {catalogError && <p role="alert">{catalogError}</p>}
    {!cart.length ? <div className="cart-empty">
      <div className="cart-empty-icon" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 23h38l-3 31H16z"/><path d="M23 25v-7a9 9 0 0 1 18 0v7"/><path d="m49 8 2 4 4 2-4 2-2 4-2-4-4-2 4-2z"/>
      </svg></div>
      <p className="cart-kicker">Ready to shop</p><h2>Your cart is empty</h2>
      <p>Explore the RedStore collection and add your favorite sportswear to your bag.</p>
      <Link className="btn" to="/products">Browse products →</Link>
    </div> : !products.length ? <p role="status">{catalogError || 'Loading cart products…'}</p> : <div className="cart-layout">
      <div className="cart-items"><h2>Items in your bag</h2>
        {rows.map(i => <article className="cart-item" key={i.productId}>
          <Link to={`/products/${i.productId}`} className="cart-item-image"><img src={i.product.image} alt={i.product.name}/></Link>
          <div className="cart-item-info"><Link to={`/products/${i.productId}`}>{i.product.name}</Link><p>{money(i.product.price_cents)} each</p>
            <button className="text-button" disabled={busy} onClick={() => updateCart(cart.filter(c => c.productId !== i.productId))}>Remove</button></div>
          <div className="cart-item-quantity"><span>Quantity</span><Quantity value={i.quantity} disabled={busy} onChange={q => change(i.productId,q)}/></div>
          <strong className="cart-item-total">{money(i.product.price_cents * i.quantity)}</strong>
        </article>)}
      </div>
      <aside className="cart-summary"><h2>Order summary</h2><div className="summary-line"><span>Items</span><span>{count}</span></div>
        <div className="summary-line total"><strong>Total</strong><strong>{money(total)}</strong></div>
        <Link className="btn" to="/checkout">Buy Now →</Link><Link className="cart-continue" to="/products">Continue shopping</Link>
      </aside>
    </div>}
  </section>;
}
export function OrderSummary() {
  const { cart, products } = useStore();
  const rows = cart.map(i => ({ ...i, product: products.find(p => p.id === i.productId) })).filter(i => i.product);
  return <div className="panel"><h2>Order Summary</h2>{rows.map(i => <div className="summary-line" key={i.productId}>
    <span>{i.product.name} × {i.quantity}</span><strong>{money(i.product.price_cents * i.quantity)}</strong></div>)}
    <div className="summary-line total"><strong>Total</strong><strong>{money(rows.reduce((n,i) => n + i.product.price_cents * i.quantity, 0))}</strong></div></div>;
}
