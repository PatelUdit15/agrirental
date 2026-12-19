import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../src/config/db.js';

const migPath = path.resolve('prisma/migrations/20261219210000_fleet_fsm_history/migration.sql');
const sql = fs.readFileSync(migPath, 'utf8');
const statements = sql
  .split(/;\s*\n/)
  .map((s) => s.replace(/^--.*$/gm, '').trim())
  .filter(Boolean);

for (const stmt of statements) {
  await prisma.$executeRawUnsafe(stmt);
}
console.log(`Applied ${statements.length} DDL statement(s) from 20261219210000_fleet_fsm_history.`);

const summary = await prisma.$queryRaw`
  SELECT fleet_status, COUNT(*)::int AS cnt FROM equipment GROUP BY fleet_status ORDER BY fleet_status
`;
console.log('Equipment fleet_status breakdown:', summary);
await prisma.$disconnect();
