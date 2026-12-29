import { Router } from 'express';
import { z } from 'zod';
import { transaction } from './db.js';
import { HttpError, parse } from './http.js';
import { requireUser } from './auth.js';

export const itemsSchema = z.array(z.object({
  productId: z.number().int().positive(), quantity: z.number().int().min(1).max(20)
})).max(50).refine(items => new Set(items.map(i => i.productId)).size === items.length, 'Duplicate product');
export async function productRows(db, items) {
  if (!items.length) return [];
  const result = await db.query('SELECT * FROM products WHERE id=ANY($1::int[])', [items.map(i => i.productId)]);
  if (result.rowCount !== items.length) throw new HttpError(400, 'Unknown product');
  return result.rows;
}
export function shopRoutes(db, config) {
  const router = Router();
  router.get('/products', async (_req, res) => {
    res.json({ products: (await db.query('SELECT * FROM products ORDER BY id')).rows });
  });
  router.get('/products/:id', async (req, res) => {
    const id = parse(z.coerce.number().int().positive(), req.params.id);
    const result = await db.query('SELECT * FROM products WHERE id=$1', [id]);
    if (!result.rowCount) throw new HttpError(404, 'Product not found');
    res.json({ product: result.rows[0] });
  });
  router.use('/cart', requireUser(config));
  router.get('/cart', async (req, res) => {
    const result = await db.query('SELECT product_id AS "productId",quantity FROM cart_items WHERE user_id=$1 ORDER BY product_id', [req.userId]);
    res.json({ items: result.rows });
  });
  for (const mode of ['replace', 'merge']) {
    router[mode === 'replace' ? 'put' : 'post'](mode === 'replace' ? '/cart' : '/cart/merge', async (req, res) => {
      const items = parse(itemsSchema, req.body.items);
      const result = await transaction(db, async client => {
        await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
        await productRows(client, items);
        if (mode === 'replace') await client.query('DELETE FROM cart_items WHERE user_id=$1', [req.userId]);
        for (const item of items) {
          await client.query(`INSERT INTO cart_items(user_id,product_id,quantity) VALUES($1,$2,$3)
            ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=LEAST(20,cart_items.quantity+EXCLUDED.quantity)`, [req.userId,item.productId,item.quantity]);
        }
        return (await client.query('SELECT product_id AS "productId",quantity FROM cart_items WHERE user_id=$1 ORDER BY product_id', [req.userId])).rows;
      });
      res.json({ items: result });
    });
  }
  return router;
}
