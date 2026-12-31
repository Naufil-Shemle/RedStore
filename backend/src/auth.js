import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { HttpError, parse } from './http.js';
import { transaction } from './db.js';
import { accountEmail } from './email-templates.js';

const email = z.string().trim().email().max(254).transform(s => s.toLowerCase());
const password = z.string().min(8, 'Use at least 8 characters').max(100).refine(s => Buffer.byteLength(s, 'utf8') <= 72, 'Password must be at most 72 bytes');
const registration = z.object({ name: z.string().trim().min(2).max(80).refine(s => !Array.from(s).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127), 'Name contains invalid characters'), email, password });
const login = z.object({ email, password });
const dummyHash = bcrypt.hashSync('unused-timing-password', 12);
const options = config => ({ httpOnly: true, sameSite: 'lax', secure: config.environment === 'production', path: '/', maxAge: 12 * 60 * 60 * 1000 });
function tokenFor(user, config) {
  return jwt.sign({ version: user.session_version }, config.jwtSecret, { subject: user.id, issuer: 'redstore', audience: 'redstore-web', expiresIn: '12h', algorithm: 'HS256' });
}
export function requireUser(config, db) {
  return async (req, _res, next) => {
    let payload;
    try {
      payload = jwt.verify(req.cookies.redstore_session || '', config.jwtSecret, { issuer: 'redstore', audience: 'redstore-web', algorithms: ['HS256'] });
      if (typeof payload !== 'object' || !z.string().uuid().safeParse(payload.sub).success || !Number.isInteger(payload.version)) throw new Error('Invalid session');
    } catch { return next(new HttpError(401, 'Please sign in')); }
    try {
      const result = await db.query('SELECT session_version FROM users WHERE id=$1', [payload.sub]);
      if (!result.rowCount || result.rows[0].session_version !== payload.version) return next(new HttpError(401, 'Please sign in again'));
      req.userId = payload.sub;
      next();
    } catch (error) { next(error); }
  };
}
const hashToken = token => createHash('sha256').update(token).digest('hex');
async function issueToken(db, config, mailer, user, purpose) {
  const token = randomBytes(32).toString('hex');
  await transaction(db, async client => {
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user.id]);
    const count = await client.query("SELECT count(*)::int AS n FROM account_tokens WHERE user_id=$1 AND purpose=$2 AND created_at>now()-interval '1 hour'", [user.id,purpose]);
    if (count.rows[0].n >= 5) throw new HttpError(429, 'Too many email requests. Try again later.');
    await client.query('UPDATE account_tokens SET used_at=now() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL', [user.id,purpose]);
    await client.query("INSERT INTO account_tokens(id,user_id,purpose,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '30 minutes')", [randomUUID(),user.id,purpose,hashToken(token)]);
  });
  const url = config.origin + '/account?' + purpose + '=' + token;
  try { await mailer.send({ to: user.email, ...accountEmail(purpose, url) }); }
  catch (error) { console.error('Account email delivery failed', error.message); throw new HttpError(503, 'Email could not be sent. Please try again later.'); }
}
export function authRoutes(db, config, mailer) {
  const router = Router();
  router.post('/register', async (req, res) => {
    const input = parse(registration, req.body);
    const hash = await bcrypt.hash(input.password, 12);
    let user;
    try {
      user = (await db.query('INSERT INTO users(id,name,email,password_hash) VALUES($1,$2,$3,$4) RETURNING id,name,email,session_version', [randomUUID(),input.name,input.email,hash])).rows[0];
    } catch (error) {
      if (error.code === '23505') throw new HttpError(409, 'Email is already registered');
      throw error;
    }
    let emailSent = true;
    try { await issueToken(db, config, mailer, user, 'verify'); } catch (error) { emailSent = false; console.error('Verification email not sent', error.message); }
    res.cookie('redstore_session', tokenFor(user, config), options(config)).status(201).json({ user: { id: user.id, name: user.name, email: user.email, email_verified_at: null }, emailSent });
  });
  router.post('/login', async (req, res) => {
    const input = parse(login, req.body);
    const user = (await db.query('SELECT * FROM users WHERE email=$1', [input.email])).rows[0];
    if (!(await bcrypt.compare(input.password, user?.password_hash || dummyHash)) || !user) throw new HttpError(401, 'Invalid email or password');
    res.cookie('redstore_session', tokenFor(user, config), options(config)).json({ user: { id: user.id, name: user.name, email: user.email, email_verified_at: user.email_verified_at } });
  });
  router.get('/me', requireUser(config, db), async (req, res) => {
    res.json({ user: (await db.query('SELECT id,name,email,email_verified_at FROM users WHERE id=$1', [req.userId])).rows[0] });
  });
  router.post('/logout', requireUser(config, db), async (req, res) => {
    await db.query('UPDATE users SET session_version=session_version+1 WHERE id=$1', [req.userId]);
    res.clearCookie('redstore_session', { ...options(config), maxAge: undefined }).json({ ok: true });
  });
  router.post('/send-verification', requireUser(config, db), async (req, res) => {
    const user = (await db.query('SELECT id,email,email_verified_at FROM users WHERE id=$1', [req.userId])).rows[0];
    if (user.email_verified_at) throw new HttpError(409, 'Email is already verified');
    await issueToken(db, config, mailer, user, 'verify');
    res.json({ ok: true });
  });
  router.post('/forgot-password', async (req, res) => {
    const input = parse(z.object({ email }), req.body);
    const user = (await db.query('SELECT id,email FROM users WHERE email=$1', [input.email])).rows[0];
    if (user) try { await issueToken(db, config, mailer, user, 'reset'); } catch (error) { console.error('Reset email not sent', error.message); }
    res.json({ ok: true });
  });
  for (const purpose of ['verify','reset']) {
    router.post('/' + purpose, async (req, res) => {
      const input = parse(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), ...(purpose === 'reset' ? { password } : {}) }), req.body);
      const hash = purpose === 'reset' ? await bcrypt.hash(input.password, 12) : null;
      await transaction(db, async client => {
        const row = (await client.query('SELECT * FROM account_tokens WHERE token_hash=$1 AND purpose=$2 AND used_at IS NULL AND expires_at>now() FOR UPDATE', [hashToken(input.token),purpose])).rows[0];
        if (!row) throw new HttpError(400, 'This link is invalid or expired');
        await client.query('UPDATE account_tokens SET used_at=now() WHERE id=$1', [row.id]);
        if (purpose === 'verify') await client.query('UPDATE users SET email_verified_at=now() WHERE id=$1', [row.user_id]);
        else await client.query('UPDATE users SET password_hash=$2,session_version=session_version+1 WHERE id=$1', [row.user_id,hash]);
      });
      res.json({ ok: true });
    });
  }
  router.post('/change-password', requireUser(config, db), async (req, res) => {
    const input = parse(z.object({ currentPassword: password, password }), req.body);
    const hash = await bcrypt.hash(input.password, 12);
    await transaction(db, async client => {
      const user = (await client.query('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE', [req.userId])).rows[0];
      if (!await bcrypt.compare(input.currentPassword, user.password_hash)) throw new HttpError(400, 'Current password is incorrect');
      await client.query('UPDATE users SET password_hash=$2,session_version=session_version+1 WHERE id=$1', [req.userId,hash]);
    });
    res.clearCookie('redstore_session', { ...options(config), maxAge: undefined }).json({ ok: true });
  });
  return router;
}
