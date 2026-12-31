import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { networkKey } from './ip-key.js';
import { fileURLToPath } from 'node:url';
import { authRoutes } from './auth.js';
import { shopRoutes } from './shop.js';
import { paymentRoutes } from './payments.js';
import { historyRoutes } from './history.js';
import { HttpError } from './http.js';
import { createHash } from 'node:crypto';
import { createRazorpayClient, razorpayRoutes, razorpayWebhook } from './razorpay.js';

export function createApp(db, config, mailer, options = {}) {
  const app = express();
  const razorpay = options.razorpayClient === undefined ? createRazorpayClient(config) : options.razorpayClient;
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops || false);
  app.use(helmet({
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    contentSecurityPolicy: { directives: {
      scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
      frameSrc: ["'self'", 'https://*.razorpay.com', 'https://*.rzp.io'],
      connectSrc: ["'self'", 'https://*.razorpay.com', 'https://*.rzp.io'],
      imgSrc: ["'self'", 'data:', 'https://*.razorpay.com', 'https://*.rzp.io']
    } }
  }));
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
    keyGenerator: req => networkKey(req.ip), skip: () => config.environment === 'test' && !config.testRateLimits,
    message: { error: 'Too many requests. Try again later.' } });
  app.get('/api/health', async (_req, res) => {
    try { await db.query('SELECT 1'); res.json({ status: 'ok' }); }
    catch (error) { console.error('Health check failed', error.message); res.status(503).json({ status: 'unavailable' }); }
  });
  const failedLogin = rateLimit({ limit: 10, windowMs: 15 * 60 * 1000, skipSuccessfulRequests: true,
    standardHeaders: 'draft-7', legacyHeaders: false, skip: () => config.environment === 'test' && !config.testRateLimits,
    keyGenerator: req => createHash('sha256').update(networkKey(req.ip) + ':' + (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '')).digest('hex'),
    message: { error: 'Too many failed sign-in attempts. Try again later.' } });
  app.use('/api/auth/login', limiter(100, 15 * 60 * 1000), failedLogin);
  app.use('/api/auth/register', limiter(20, 15 * 60 * 1000));
  app.use('/api/auth/forgot-password', limiter(10, 15 * 60 * 1000));
  app.use('/api/auth/reset', limiter(20, 15 * 60 * 1000));
  app.use('/api/auth/change-password', limiter(15, 15 * 60 * 1000));
  app.use('/api/auth', authRoutes(db, config, mailer));
  app.use('/api', shopRoutes(db, config));
  app.use('/api/payments', limiter(120, 15 * 60 * 1000), paymentRoutes(db, config, mailer));
  app.use('/api/razorpay', limiter(120, 15 * 60 * 1000), razorpayRoutes(db, config, razorpay));
  app.use('/api', historyRoutes(db, config));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));
  if (config.environment === 'production') {
    const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
    app.use('/assets', express.static(`${dist}/assets`, { maxAge: '1y', immutable: true }));
    app.use(express.static(dist));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || !req.accepts('html') || /\.[^/]+$/.test(req.path)) return next();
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
