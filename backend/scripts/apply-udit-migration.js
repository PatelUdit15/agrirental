import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const sqlPath = path.resolve(
  'prisma/migrations/20261219130000_booking_fleet/migration.sql'
);
const sql = fs.readFileSync(sqlPath, 'utf8');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  // Safety check: ensure we do NOT re-run blindly or touch Daksh's tables
  const existing = await client.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('villages', 'bookings', 'resource_allocations')
  `);
  if (existing.rows.length > 0) {
    console.log('Udit tables already exist:', existing.rows.map((r) => r.table_name));
    console.log('Skipping migration to stay non-destructive.');
  } else {
    console.log('Applying additive migration 20261219130000_booking_fleet...');
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');
    console.log('Migration applied successfully!');
  }

  // Verify exclusion constraint exists
  const constraint = await client.query(`
    SELECT conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conname = 'no_overlapping_active_allocations'
  `);
  console.log('Exclusion constraint:', constraint.rows);

  const count = await client.query(`
    SELECT COUNT(*)::int AS total_tables
    FROM information_schema.tables
    WHERE table_schema = 'public'
  `);
  console.log('Total public tables now:', count.rows[0].total_tables);
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('Migration failed and rolled back:', err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}

