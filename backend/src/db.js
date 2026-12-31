import pg from 'pg';
import { config } from './config.js';
export const pool = new pg.Pool({ connectionString: config.databaseUrl, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 });
pool.on('error', error => console.error('Idle database connection failed', error.message));
export async function transaction(db, fn) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { console.error('Database rollback failed', rollbackError.message); }
    throw error;
  } finally { client.release(); }
}
export async function pruneEphemeralRecords(db) {
  await transaction(db, async client => {
    await client.query("DELETE FROM account_tokens WHERE expires_at<now()-interval '1 day'");
    await client.query("DELETE FROM payment_code_sends WHERE created_at<now()-interval '1 day'");
  });
}
