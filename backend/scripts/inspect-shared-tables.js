import 'dotenv/config';
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const cols = await client.query(`
  SELECT table_name, column_name, data_type, udt_name, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('users', 'roles', 'audit_logs', 'invoices', 'payments', 'notifications', 'notification_templates')
  ORDER BY table_name, ordinal_position
`);
console.log('=== KEY EXISTING COLUMNS ===');
for (const row of cols.rows) {
  console.log(`${row.table_name}.${row.column_name}: ${row.data_type} (${row.udt_name}) nullable=${row.is_nullable}`);
}

const enumVals = await client.query(`
  SELECT t.typname AS enum_name, string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder) AS vals
  FROM pg_type t
  JOIN pg_enum e ON t.oid = e.enumtypid
  JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public'
    AND t.typname IN ('AllocationStatus', 'BillingUnit', 'RoleCode', 'NotificationChannel', 'NotificationStatus', 'InvoiceStatus')
  GROUP BY t.typname
  ORDER BY t.typname
`);
console.log('=== KEY EXISTING ENUMS ===');
for (const row of enumVals.rows) {
  console.log(`${row.enum_name}: ${row.vals}`);
}

const userRows = await client.query(`SELECT id, "employeeCode", name, email, "roleId", "isActive" FROM users LIMIT 15`).catch((e) => ({ rows: [e.message] }));
const roleRows = await client.query(`SELECT id, code, name FROM roles`).catch((e) => ({ rows: [e.message] }));
const invCount = await client.query(`SELECT count(*)::int AS c FROM invoices`).catch(() => ({ rows: [{ c: 0 }] }));
console.log('=== EXISTING ROLES ===', roleRows.rows);
console.log('=== EXISTING USERS ===', userRows.rows);
console.log('=== EXISTING INVOICES COUNT ===', invCount.rows[0]);

const migs = await client.query(`SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at`).catch(() => ({ rows: [] }));
console.log('=== EXISTING MIGRATIONS ===', migs.rows);

await client.end();
