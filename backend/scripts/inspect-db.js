import 'dotenv/config';
import pg from 'pg';

const { Client } = pg;

const client = new Client({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10000,
});

try {
  await client.connect();
  const ver = await client.query('SELECT version()');
  console.log('PostgreSQL Version:', ver.rows[0].version);

  const db = await client.query('SELECT current_database(), current_schema(), current_user');
  console.log('Connection:', db.rows[0]);

  const exts = await client.query('SELECT extname, extversion FROM pg_extension ORDER BY extname');
  console.log('Extensions:', exts.rows.map((r) => `${r.extname}@${r.extversion}`).join(', '));

  const avail = await client.query("SELECT name, default_version, installed_version FROM pg_available_extensions WHERE name IN ('btree_gist', 'pgcrypto', 'uuid-ossp')");
  console.log('Key extensions available:', avail.rows);

  const tables = await client.query(`
    SELECT table_schema, table_name
    FROM information_schema.tables
    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY table_schema, table_name
  `);
  console.log('Existing tables:', tables.rows);

  const enums = await client.query(`
    SELECT n.nspname AS schema, t.typname AS name
    FROM pg_type t
    JOIN pg_enum e ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    GROUP BY n.nspname, t.typname
    ORDER BY n.nspname, t.typname
  `);
  console.log('Existing enums:', enums.rows);
} catch (err) {
  console.error('Database inspection failed:', err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

