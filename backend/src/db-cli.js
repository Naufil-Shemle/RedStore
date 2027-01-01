import { readdir, readFile } from 'node:fs/promises';
import { config } from './config.js';
import { pool, transaction } from './db.js';
import { catalog } from './catalog.js';

export async function migrate(db) {
  const directory = new URL('../migrations/', import.meta.url);
  const files = (await readdir(directory)).filter(f => f.endsWith('.sql')).sort();
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(781234901)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const file of files) {
      if ((await client.query('SELECT 1 FROM schema_migrations WHERE name=$1', [file])).rowCount) continue;
      await client.query(await readFile(new URL(file, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
      console.log(`Applied ${file}`);
    }
  });
}
export async function seed(db) {
  await transaction(db, async client => {
    for (const p of catalog) {
      await client.query(`INSERT INTO products(id,name,description,image,price_paise,featured,category,stock_quantity) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, image=EXCLUDED.image,
        price_paise=EXCLUDED.price_paise, featured=EXCLUDED.featured,category=EXCLUDED.category`, [p.id,p.name,p.description,p.image,p.pricePaise,p.featured,p.category,p.stockQuantity]);
    }
    for (const card of [
      ['DEMO-1001','2099-12-31',true,10000000], ['DEMO-1002','2099-12-31',true,2500000],
      ['DEMO-1003','2020-12-31',true,100000], ['DEMO-1004','2099-12-31',true,100],
      ['DEMO-1005','2099-12-31',false,100000]
    ]) {
      await client.query('INSERT INTO demo_cards(id,valid_until,active,balance_paise) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING', card);
    }
  });
}
if (process.argv[1] && new URL(import.meta.url).pathname.endsWith('/db-cli.js') && process.argv[1].replaceAll('\\','/').endsWith('/db-cli.js')) {
  try {
    if (!config.databaseUrl) throw new Error('DATABASE_URL is required');
    if (process.argv[2] === 'migrate') await migrate(pool);
    else if (process.argv[2] === 'seed') await seed(pool);
    else throw new Error('Use migrate or seed');
    console.log('Done');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
  finally { await pool.end(); }
}
