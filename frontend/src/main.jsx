import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link, Navigate, useLocation } from 'react-router-dom';
import { StoreProvider } from './store';
import { Layout, Protected } from './layout';
import { Home, Products, ProductDetail, Cart } from './shop-pages';
import { Account } from './account';
import { Checkout, Payment, Verify, Success } from './checkout';
import { History } from './history';
import '@fontsource/poppins/latin-400.css';
import '@fontsource/poppins/latin-500.css';
import '@fontsource/poppins/latin-600.css';
import '@fontsource/poppins/latin-700.css';
import './original.css';
import './theme.css';
import './responsive.css';

function HomeOnFirstVisit({ children }) {
  const { pathname } = useLocation();
  const [visited, setVisited] = useState(() => {
    try { return sessionStorage.getItem('redstore-home-visited') === 'yes'; }
    catch { return false; }
  });
  useEffect(() => {
    if (!visited && pathname === '/') {
      try { sessionStorage.setItem('redstore-home-visited', 'yes'); } catch { /* Keep the flag in memory. */ }
      setVisited(true);
    }
  }, [pathname, visited]);
  if (!visited && pathname !== '/') return <Navigate to="/" replace/>;
  return children;
}

createRoot(document.getElementById('root')).render(<BrowserRouter><HomeOnFirstVisit><StoreProvider><Routes>
  <Route element={<Layout/>}>
    <Route index element={<Home/>}/><Route path="products" element={<Products/>}/>
    <Route path="products/:id" element={<ProductDetail/>}/><Route path="cart" element={<Cart/>}/>
    <Route path="account" element={<Account/>}/>
    <Route element={<Protected/>}>
      <Route path="checkout" element={<Checkout/>}/><Route path="payment" element={<Payment/>}/>
      <Route path="verify" element={<Verify/>}/><Route path="success" element={<Success/>}/>
      <Route path="history" element={<History/>}/><Route path="transactions" element={<History transactions/>}/>
    </Route>
    <Route path="*" element={<section className="small-container page"><h1>Page not found</h1><Link to="/">Return home</Link></section>}/>
  </Route>
</Routes></StoreProvider></HomeOnFirstVisit></BrowserRouter>);
