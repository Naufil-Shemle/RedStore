import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { HttpError, parse } from './http.js';

const email = z.string().trim().email().max(254).transform(s => s.toLowerCase());
const password = z.string().min(8).max(100).refine(s => Buffer.byteLength(s, 'utf8') <= 72, 'Password must be at most 72 bytes');
const registration = z.object({ name: z.string().trim().min(2).max(80), email, password });
const login = z.object({ email, password });
const dummyHash = bcrypt.hashSync('unused-timing-password', 12);
const options = config => ({ httpOnly: true, sameSite: 'lax', secure: config.environment === 'production', path: '/', maxAge: 12 * 60 * 60 * 1000 });
function tokenFor(id, config) {
  return jwt.sign({}, config.jwtSecret, { subject: id, issuer: 'redstore', audience: 'redstore-web', expiresIn: '12h', algorithm: 'HS256' });
}
export function requireUser(config) {
  return (req, _res, next) => {
    try {
      const payload = jwt.verify(req.cookies.redstore_session || '', config.jwtSecret, { issuer: 'redstore', audience: 'redstore-web', algorithms: ['HS256'] });
      if (typeof payload !== 'object' || !z.string().uuid().safeParse(payload.sub).success) throw new Error('Invalid subject');
      req.userId = payload.sub;
      next();
    } catch { next(new HttpError(401, 'Please sign in')); }
  };
}
export function authRoutes(db, config) {
  const router = Router();
  router.post('/register', async (req, res) => {
    const input = parse(registration, req.body);
    const hash = await bcrypt.hash(input.password, 12);
    const id = randomUUID();
    try {
      await db.query('INSERT INTO users(id,name,email,password_hash) VALUES($1,$2,$3,$4)', [id,input.name,input.email,hash]);
    } catch (error) {
      if (error.code === '23505') throw new HttpError(409, 'Email is already registered');
      throw error;
    }
    res.cookie('redstore_session', tokenFor(id, config), options(config)).status(201).json({ user: { id, name: input.name, email: input.email } });
  });
  router.post('/login', async (req, res) => {
    const input = parse(login, req.body);
    const result = await db.query('SELECT id,name,email,password_hash FROM users WHERE email=$1', [input.email]);
    const user = result.rows[0];
    if (!(await bcrypt.compare(input.password, user?.password_hash || dummyHash)) || !user) throw new HttpError(401, 'Invalid email or password');
    res.cookie('redstore_session', tokenFor(user.id, config), options(config)).json({ user: { id: user.id, name: user.name, email: user.email } });
  });
  router.get('/me', requireUser(config), async (req, res) => {
    const result = await db.query('SELECT id,name,email FROM users WHERE id=$1', [req.userId]);
    if (!result.rowCount) throw new HttpError(401, 'Account no longer exists');
    res.json({ user: result.rows[0] });
  });
  router.post('/logout', (_req, res) => {
    res.clearCookie('redstore_session', { ...options(config), maxAge: undefined }).json({ ok: true });
  });
  return router;
}
