import { Router } from 'express';
import { z } from 'zod';
import { transaction } from './db.js';
import { HttpError, parse } from './http.js';
import { requireUser } from './auth.js';

const productId = z.number().int().positive().max(2147483647);
export const itemsSchema = z.array(z.object({
  productId, quantity: z.number().int().min(1).max(20)
})).max(50).refine(items => new Set(items.map(i => i.productId)).size === items.length, 'Duplicate product');
export async function productRows(db, items, lock = false) {
  if (!items.length) return [];
  const result = await db.query('SELECT * FROM products WHERE id=ANY($1::int[]) ORDER BY id' + (lock ? ' FOR UPDATE' : ''), [items.map(i => i.productId)]);
  if (result.rowCount !== items.length) throw new HttpError(400, 'Unknown product');
  return result.rows;
}
export function shopRoutes(db, config) {
  const router = Router();
  router.get('/products', async (_req, res) => {
    res.json({ products: (await db.query('SELECT * FROM products ORDER BY id')).rows });
  });
  router.get('/products/:id', async (req, res) => {
    const id = parse(z.coerce.number().int().positive().max(2147483647), req.params.id);
    const result = await db.query('SELECT * FROM products WHERE id=$1', [id]);
    if (!result.rowCount) throw new HttpError(404, 'Product not found');
    res.json({ product: result.rows[0] });
  });
  router.use('/cart', requireUser(config, db));
  const getCart = async (client, id) => (await client.query('SELECT product_id AS "productId",quantity FROM cart_items WHERE user_id=$1 ORDER BY product_id', [id])).rows;
  router.get('/cart', async (req, res) => res.json({ items: await getCart(db, req.userId) }));
  router.post('/cart/merge', async (req, res) => {
    const items = parse(itemsSchema, req.body?.items);
    const result = await transaction(db, async client => {
      await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
      const found = (await client.query('SELECT id FROM products WHERE id=ANY($1::int[])', [items.map(i => i.productId)])).rows;
      const known = new Set(found.map(p => p.id));
      for (const item of items.filter(i => known.has(i.productId))) {
        await client.query('INSERT INTO cart_items(user_id,product_id,quantity) VALUES($1,$2,$3) ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=GREATEST(cart_items.quantity,EXCLUDED.quantity)', [req.userId,item.productId,item.quantity]);
      }
      return { items: await getCart(client, req.userId), skipped: items.filter(i => !known.has(i.productId)).map(i => i.productId) };
    });
    res.json(result);
  });
  router.post('/cart/items', async (req, res) => {
    const item = parse(z.object({ productId, quantity: z.number().int().min(1).max(20) }), req.body);
    const items = await transaction(db, async client => {
      await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
      await productRows(client, [item]);
      await client.query('INSERT INTO cart_items(user_id,product_id,quantity) VALUES($1,$2,$3) ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=LEAST(20,cart_items.quantity+EXCLUDED.quantity)', [req.userId,item.productId,item.quantity]);
      return getCart(client, req.userId);
    });
    res.json({ items });
  });
  for (const method of ['patch','delete']) router[method]('/cart/items/:id', async (req, res) => {
    const id = parse(z.coerce.number().int().positive().max(2147483647), req.params.id);
    const quantity = method === 'patch' ? parse(z.object({ quantity: z.number().int().min(1).max(20) }), req.body).quantity : null;
    const items = await transaction(db, async client => {
      await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
      if (method === 'delete') await client.query('DELETE FROM cart_items WHERE user_id=$1 AND product_id=$2', [req.userId,id]);
      else await client.query('UPDATE cart_items SET quantity=$3 WHERE user_id=$1 AND product_id=$2', [req.userId,id,quantity]);
      return getCart(client, req.userId);
    });
    res.json({ items });
  });
  return router;
}
