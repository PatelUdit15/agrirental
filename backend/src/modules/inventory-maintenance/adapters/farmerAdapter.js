import { getIntegrationPool } from './integrationPool.js';

// Reads live farmers directly from Udit's public.farmers + public.villages tables.
// Never creates or duplicates the Farmer model in Rohit's schema.
export async function listFarmers(search = '') {
  try {
    const pool = getIntegrationPool();
    const q = search.trim();
    const params = [];
    let where = `WHERE f.is_active = true`;
    if (q) {
      params.push(`%${q}%`);
      where += ` AND (f.full_name ILIKE $1 OR f.phone ILIKE $1 OR f.code ILIKE $1 OR v.name ILIKE $1)`;
    }
    const { rows } = await pool.query(
      `SELECT f.id::text AS id, f.code, f.full_name AS name, f.phone, v.name AS village, v.district
       FROM farmers f
       LEFT JOIN villages v ON v.id = f.village_id
       ${where}
       ORDER BY f.full_name ASC
       LIMIT 100`,
      params
    );
    return { items: rows, isSimulated: false, source: 'LIVE_UDIT_FARMERS_TABLE' };
  } catch (err) {
    console.warn('[farmerAdapter] Unable to query live farmers:', err.message);
    return { items: [], isSimulated: true, source: 'UNAVAILABLE' };
  }
}

export async function getFarmerById(farmerId) {
  try {
    const pool = getIntegrationPool();
    const { rows } = await pool.query(
      `SELECT f.id::text AS id, f.code, f.full_name AS name, f.phone, v.name AS village, v.district
       FROM farmers f
       LEFT JOIN villages v ON v.id = f.village_id
       WHERE f.id::text = $1 OR f.code = $1
       LIMIT 1`,
      [String(farmerId)]
    );
    if (!rows.length) return null;
    return { ...rows[0], isSimulated: false };
  } catch {
    return null;
  }
}
