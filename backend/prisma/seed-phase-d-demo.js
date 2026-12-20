import 'dotenv/config';
import crypto from 'node:crypto';
import pg from 'pg';

/**
 * Idempotent, strictly additive Phase D Demonstration Seed Script.
 * - NEVER truncates, deletes, or overwrites existing users, farmers, bookings, or equipment.
 * - Only fills NULL coordinates on Indore-area villages with real geographical coordinates.
 * - Explicitly tags all fictional demo operators, groups, and spec-equipped demo machines with DEMO-*.
 */

const VILLAGE_COORDS = {
  Sanwer: { lat: 22.9765, lng: 75.8295 },
  Depalpur: { lat: 22.8492, lng: 75.5446 },
  Hatod: { lat: 22.8112, lng: 75.7365 },
  Kampel: { lat: 22.6487, lng: 76.0218 },
  Rau: { lat: 22.6258, lng: 75.8115 },
  Indore: { lat: 22.7196, lng: 75.8577 },
  Mhow: { lat: 22.5524, lng: 75.7566 },
  Kshipra: { lat: 22.8851, lng: 75.9508 },
};

const DEMO_OPERATORS = [
  {
    code: 'OPR-DEMO-01',
    extId: 'DEMO-STF-01',
    name: 'Ramesh Yadav (Demo)',
    phone: '+919800000101',
    skills: ['TRACTOR', 'ROTAVATOR', 'SEED_DRILL', 'STRAW_REAPER'],
  },
  {
    code: 'OPR-DEMO-02',
    extId: 'DEMO-STF-02',
    name: 'Suresh Chouhan (Demo)',
    phone: '+919800000102',
    skills: ['TRACTOR', 'ROTAVATOR', 'SEED_DRILL', 'COMBINE_HARVESTER'],
  },
  {
    code: 'OPR-DEMO-03',
    extId: 'DEMO-STF-03',
    name: 'Mahesh Patidar (Demo)',
    phone: '+919800000103',
    skills: ['TRACTOR', 'ROTAVATOR'],
  },
];

async function run() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    // 1. Fill NULL village coordinates only (never overwrite existing coordinates)
    let coordsUpdated = 0;
    for (const [name, c] of Object.entries(VILLAGE_COORDS)) {
      const r = await pool.query(
        `UPDATE villages SET latitude = $2, longitude = $3, updated_at = NOW()
         WHERE LOWER(name) = LOWER($1) AND (latitude IS NULL OR longitude IS NULL)`,
        [name, c.lat, c.lng]
      );
      coordsUpdated += r.rowCount || 0;
    }

    const vRes = await pool.query(`SELECT id, name, latitude, longitude FROM villages ORDER BY name LIMIT 1`);
    const homeVillage = vRes.rows[0] || null;

    // 2. Seed clearly labeled demo operators + real operator_skills
    let opCreated = 0;
    let skillCreated = 0;
    for (const op of DEMO_OPERATORS) {
      const opIns = await pool.query(
        `INSERT INTO operators (
          id, code, external_staff_id, full_name, phone, home_village_id,
          working_days, is_active, notes, created_at, updated_at
        ) VALUES (
          $1::uuid, $2, $3, $4, $5, $6::uuid,
          ARRAY[0,1,2,3,4,5,6], true, '[DEMO] Seeded for Phase D scheduling demonstration', NOW(), NOW()
        )
        ON CONFLICT (code) DO NOTHING
        RETURNING id`,
        [crypto.randomUUID(), op.code, op.extId, op.name, op.phone, homeVillage?.id || null]
      );
      if (opIns.rows.length) opCreated += 1;

      const opRow = await pool.query(`SELECT id FROM operators WHERE code = $1 LIMIT 1`, [op.code]);
      const opId = opRow.rows[0]?.id;
      if (opId) {
        for (const kind of op.skills) {
          const sRes = await pool.query(
            `INSERT INTO operator_skills (id, operator_id, resource_kind, proficiency_level, certified_at, created_at)
             SELECT $1::uuid, $2::uuid, $3::"ResourceKind", 'CERTIFIED', NOW(), NOW()
             WHERE NOT EXISTS (
               SELECT 1 FROM operator_skills WHERE operator_id = $2::uuid AND resource_kind = $3::"ResourceKind"
             )`,
            [crypto.randomUUID(), opId, kind]
          );
          skillCreated += sRes.rowCount || 0;
        }
      }
    }

    // 3. Seed 1 demo Sarpanch farmer group linked to existing farmers
    let groupCreated = 0;
    if (homeVillage) {
      const gIns = await pool.query(
        `INSERT INTO farmer_groups (
          id, code, name, village_id, representative_name, representative_phone,
          sarpanch_contact, notes, is_active, created_at, updated_at
        ) VALUES (
          $1::uuid, 'GRP-DEMO-01', $2, $3::uuid, 'Sarpanch Demo Leader', '+919800000201',
          '+919800000201', '[DEMO] Sarpanch bulk booking demo group', true, NOW(), NOW()
        )
        ON CONFLICT (code) DO NOTHING
        RETURNING id`,
        [crypto.randomUUID(), `${homeVillage.name} Demo Farmers Group`, homeVillage.id]
      );
      if (gIns.rows.length) groupCreated += 1;

      const gRow = await pool.query(`SELECT id FROM farmer_groups WHERE code = 'GRP-DEMO-01' LIMIT 1`);
      const gid = gRow.rows[0]?.id;
      if (gid) {
        const farmers = await pool.query(`SELECT id FROM farmers WHERE is_active = true LIMIT 5`);
        for (const f of farmers.rows) {
          await pool.query(
            `INSERT INTO farmer_group_members (id, group_id, farmer_id, joined_at, is_active)
             SELECT $1::uuid, $2::uuid, $3::uuid, NOW(), true
             WHERE NOT EXISTS (
               SELECT 1 FROM farmer_group_members WHERE group_id = $2::uuid AND farmer_id = $3::uuid
             )`,
            [crypto.randomUUID(), gid, f.id]
          );
        }
      }
    }

    // 4. Seed 3 clearly labeled DEMO equipment units with verified specs (never altering existing real machines!)
    const tractorType = await pool.query(`SELECT id FROM equipment_types WHERE code = 'TRACTOR' LIMIT 1`);
    const drillType = await pool.query(`SELECT id FROM equipment_types WHERE code = 'SEED_DRILL' LIMIT 1`);
    let eqDemoCreated = 0;

    if (tractorType.rows[0]) {
      const tr35 = await pool.query(
        `INSERT INTO equipment (
          id, "equipmentCode", name, category, "equipmentTypeId", manufacturer, model,
          condition, "isActive", rated_hp, pto_rpm, hitch_type, hydraulic_flow_lpm,
          notes, "createdAt", "updatedAt"
        ) VALUES (
          $1::uuid, 'EQ-DEMO-TR35', 'Demo Tractor 35 HP (Low-HP Test)', 'HEAVY_MACHINE', $2::uuid,
          'Demo Make', 'D-35', 'ACTIVE', true, 35, 540, 'CAT-1', 20,
          '[DEMO] Fictional low-HP tractor for HP/hitch incompatibility demonstration', NOW(), NOW()
        )
        ON CONFLICT ("equipmentCode") DO NOTHING RETURNING id`,
        [crypto.randomUUID(), tractorType.rows[0].id]
      );
      eqDemoCreated += tr35.rowCount || 0;

      const tr55 = await pool.query(
        `INSERT INTO equipment (
          id, "equipmentCode", name, category, "equipmentTypeId", manufacturer, model,
          condition, "isActive", rated_hp, pto_rpm, hitch_type, hydraulic_flow_lpm,
          notes, "createdAt", "updatedAt"
        ) VALUES (
          $1::uuid, 'EQ-DEMO-TR55', 'Demo Tractor 55 HP (Heavy-Duty Test)', 'HEAVY_MACHINE', $2::uuid,
          'Demo Make', 'D-55', 'ACTIVE', true, 55, 540, 'CAT-2', 38,
          '[DEMO] Fictional high-HP tractor compatible with 45+ HP attachments', NOW(), NOW()
        )
        ON CONFLICT ("equipmentCode") DO NOTHING RETURNING id`,
        [crypto.randomUUID(), tractorType.rows[0].id]
      );
      eqDemoCreated += tr55.rowCount || 0;
    }

    if (drillType.rows[0]) {
      const sd45 = await pool.query(
        `INSERT INTO equipment (
          id, "equipmentCode", name, category, "equipmentTypeId", manufacturer, model,
          condition, "isActive", min_required_hp, max_permitted_hp, required_pto_rpm,
          required_hitch_type, required_hydraulic_flow_lpm,
          notes, "createdAt", "updatedAt"
        ) VALUES (
          $1::uuid, 'EQ-DEMO-SD45', 'Demo Heavy Seed Drill (45+ HP)', 'ATTACHMENT', $2::uuid,
          'Demo Make', 'SD-45', 'ACTIVE', true, 45, 75, 540, 'CAT-2', 25,
          '[DEMO] Requires >=45 HP, 540 RPM PTO, CAT-2 hitch, >=25 L/min hydraulics', NOW(), NOW()
        )
        ON CONFLICT ("equipmentCode") DO NOTHING RETURNING id`,
        [crypto.randomUUID(), drillType.rows[0].id]
      );
      eqDemoCreated += sd45.rowCount || 0;
    }

    console.log('PHASE D DEMO SEED COMPLETE:', { coordsUpdated, opCreated, skillCreated, groupCreated, eqDemoCreated });
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error('DEMO SEED FAILED:', err.message);
  process.exit(1);
});
