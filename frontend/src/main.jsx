import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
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

createRoot(document.getElementById('root')).render(<BrowserRouter><StoreProvider><Routes>
  <Route element={<Layout/>}>
    <Route index element={<Home/>}/><Route path="products" element={<Products/>}/>
    <Route path="products/:id" element={<ProductDetail/>}/><Route path="cart" element={<Cart/>}/>
    <Route path="checkout" element={<Checkout/>}/>
    <Route path="account" element={<Account/>}/>
    <Route element={<Protected/>}>
      <Route path="payment" element={<Payment/>}/>
      <Route path="verify" element={<Verify/>}/><Route path="success" element={<Success/>}/>
      <Route path="history" element={<History key="purchases"/>}/><Route path="transactions" element={<History key="transactions" transactions/>}/>
    </Route>
    <Route path="*" element={<section className="small-container page"><h1>Page not found</h1><Link to="/">Return home</Link></section>}/>
  </Route>
</Routes></StoreProvider></BrowserRouter>);
