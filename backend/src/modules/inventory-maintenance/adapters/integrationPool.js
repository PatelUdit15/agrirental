import pg from 'pg';
import { env } from '../../../config/env.js';

// Read-only integration pool targeting Udit's live tables in the shared DB
// (farmers, villages, operators, resource_allocations) without duplicating models.
let pool;
export function getIntegrationPool() {
  if (!pool) {
    pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 4 });
  }
  return pool;
}

export async function closeIntegrationPool() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = undefined;
  }
}
