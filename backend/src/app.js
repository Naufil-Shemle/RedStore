import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import { authRoutes } from './auth.js';
import { shopRoutes } from './shop.js';
import { paymentRoutes } from './payments.js';
import { razorpayRoutes, razorpayWebhook, createRazorpayClient } from './razorpay.js';
import { historyRoutes } from './history.js';
import { HttpError } from './http.js';

export function createApp(db, config, mailer, options = {}) {
  const app = express();
  const razorpay = options.razorpayClient === undefined ? createRazorpayClient(config) : options.razorpayClient;
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: {
    scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
    frameSrc: ["'self'", 'https://*.razorpay.com'],
    connectSrc: ["'self'", 'https://*.razorpay.com'],
    imgSrc: ["'self'", 'data:', 'https://*.razorpay.com']
  } } }));
  // Razorpay signs the original request bytes. Register before JSON parsing and origin checks.
  app.post('/api/razorpay/webhook', express.raw({ type: 'application/json', limit: '64kb' }),
    razorpayWebhook(db, config, razorpay));
  app.use('/api', express.json({ limit: '32kb' }), cookieParser());
  app.use('/api', (req, _res, next) => {
    // Cookie-authenticated mutations must come from the configured browser origin.
    if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.get('origin') !== config.origin) {
      return next(new HttpError(403, 'Invalid request origin'));
    }
    next();
  });
  const limiter = (limit, windowMs) => rateLimit({ limit, windowMs, standardHeaders: 'draft-7', legacyHeaders: false,
    skip: () => config.environment === 'test', message: { error: 'Too many requests. Try again later.' } });
  app.use('/api/auth', limiter(30, 15 * 60 * 1000), authRoutes(db, config));
  app.use('/api', shopRoutes(db, config));
  app.use('/api/payments', limiter(120, 15 * 60 * 1000), paymentRoutes(db, config, mailer));
  app.use('/api/razorpay', limiter(120, 15 * 60 * 1000), razorpayRoutes(db, config, razorpay));
  app.use('/api', historyRoutes(db, config));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));
  if (config.environment === 'production') {
    const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
    app.use(express.static(dist));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || !req.accepts('html')) return next();
      res.sendFile('index.html', { root: dist });
    });
  }
  app.use((error, _req, res, _next) => {
    const status = error.status || 500;
    if (status >= 500 && !(error instanceof HttpError)) console.error(error);
    res.status(status).json({ error: status >= 500 && !(error instanceof HttpError) ? 'Internal server error' : error.message });
  });
  return app;
}
