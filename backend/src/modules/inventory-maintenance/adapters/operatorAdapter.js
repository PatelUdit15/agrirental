import { getIntegrationPool } from './integrationPool.js';
import { prisma } from '../../../config/db.js';

// Reads live operators from Udit's public.operators and mechanics from Daksh's public.users.
export async function listOperators() {
  try {
    const pool = getIntegrationPool();
    const { rows } = await pool.query(
      `SELECT id::text AS id, code, full_name AS name, phone
       FROM operators
       WHERE is_active = true
       ORDER BY full_name ASC`
    );
    return { items: rows, isSimulated: false, source: 'LIVE_UDIT_OPERATORS_TABLE' };
  } catch {
    return { items: [], isSimulated: true, source: 'UNAVAILABLE' };
  }
}

export async function listMechanics() {
  const users = await prisma.user.findMany({
    where: { isActive: true, role: { code: 'MECHANIC' } },
    select: { id: true, employeeCode: true, name: true, phone: true },
    orderBy: { name: 'asc' },
  });
  return { items: users, isSimulated: false, source: 'LIVE_DAKSH_USERS_TABLE' };
}
