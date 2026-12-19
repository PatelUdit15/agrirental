import crypto from 'node:crypto';
import { getIntegrationPool } from './integrationPool.js';

// Reads Udit's LIVE public.resource_allocations table for authoritative
// reservation states (AVAILABLE / RESERVED / IN_USE) and overlap checks.
export async function getEquipmentReservationStates(equipmentList = []) {
  const states = {};
  let liveConnected = false;
  const activeByResource = new Map();

  try {
    const pool = getIntegrationPool();
    const ids = equipmentList.map((e) => e.id);
    if (ids.length) {
      const { rows } = await pool.query(
        `SELECT resource_id::text AS resource_id, allocation_type::text AS allocation_type,
                start_time, end_time, reference_id
         FROM resource_allocations
         WHERE resource_type = 'EQUIPMENT'
           AND status = 'ACTIVE'
           AND resource_id = ANY($1::uuid[])
           AND end_time >= NOW()`,
        [ids]
      );
      const now = Date.now();
      for (const r of rows) {
        const start = new Date(r.start_time).getTime();
        const end = new Date(r.end_time).getTime();
        if (start <= now && end >= now) {
          activeByResource.set(r.resource_id, r.allocation_type === 'BOOKING' ? 'IN_USE' : 'BLOCKED');
        } else if (!activeByResource.has(r.resource_id)) {
          activeByResource.set(r.resource_id, 'RESERVED');
        }
      }
    }
    liveConnected = true;
  } catch (err) {
    console.warn('[schedulingAdapter] Live resource_allocations unavailable:', err.message);
  }

  for (const eq of equipmentList) {
    if (eq.condition === 'UNDER_MAINTENANCE') {
      states[eq.id] = { reservationStatus: 'BLOCKED_MAINTENANCE', isSimulated: !liveConnected };
    } else if (eq.condition === 'BREAKDOWN') {
      states[eq.id] = { reservationStatus: 'BLOCKED_BREAKDOWN', isSimulated: !liveConnected };
    } else if (eq.condition === 'RETIRED') {
      states[eq.id] = { reservationStatus: 'RETIRED', isSimulated: !liveConnected };
    } else if (activeByResource.has(eq.id)) {
      states[eq.id] = { reservationStatus: activeByResource.get(eq.id), isSimulated: false };
    } else {
      states[eq.id] = { reservationStatus: 'AVAILABLE', isSimulated: !liveConnected };
    }
  }

  return { states, isSimulated: !liveConnected, source: liveConnected ? 'LIVE_UDIT_RESOURCE_ALLOCATIONS' : 'FALLBACK' };
}

export async function checkBookingOverlap({ equipmentId, startTime, endTime }) {
  try {
    const pool = getIntegrationPool();
    const { rows } = await pool.query(
      `SELECT id::text AS id, booking_id::text AS booking_id, allocation_type::text AS allocation_type,
              start_time, end_time, reference_id
       FROM resource_allocations
       WHERE resource_type = 'EQUIPMENT'
         AND resource_id = $1::uuid
         AND status = 'ACTIVE'
         AND start_time < $3::timestamptz
         AND end_time > $2::timestamptz`,
      [equipmentId, startTime, endTime]
    );
    return {
      hasOverlap: rows.length > 0,
      conflictingBookings: rows,
      equipmentId,
      startTime,
      endTime,
      isSimulated: false,
    };
  } catch (err) {
    console.warn('[schedulingAdapter] Overlap check fallback:', err.message);
    return {
      hasOverlap: false,
      conflictingBookings: [],
      equipmentId,
      startTime,
      endTime,
      isSimulated: true,
    };
  }
}

export async function createSchedulingBlock({ equipmentId, equipmentLabel, startTime, endTime, reason, referenceCode, type = 'BREAKDOWN' }) {
  const blockRef = `BLK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const effectiveStart = startTime ? new Date(startTime) : new Date();
  // Unknown ETA keeps machine blocked for 1 year horizon until repair closes
  const effectiveEnd = endTime ? new Date(endTime) : new Date(effectiveStart.getTime() + 365 * 24 * 60 * 60 * 1000);
  const allocationType = type === 'MAINTENANCE' ? 'MAINTENANCE' : 'BREAKDOWN';

  try {
    const pool = getIntegrationPool();
    const overlap = await checkBookingOverlap({
      equipmentId,
      startTime: effectiveStart.toISOString(),
      endTime: effectiveEnd.toISOString(),
    });
    const affectedBookingCount = overlap.conflictingBookings.filter((b) => b.allocation_type === 'BOOKING').length;

    let blockStart = effectiveStart;
    if (overlap.conflictingBookings.length > 0) {
      // Respect the GiST exclusion constraint while still blocking future slots after overlapping bookings end.
      const maxOverlapEndMs = Math.max(
        ...overlap.conflictingBookings.map((b) => new Date(b.end_time).getTime())
      );
      blockStart = new Date(Math.max(effectiveStart.getTime(), maxOverlapEndMs));
    }

    if (blockStart < effectiveEnd) {
      await pool.query(
        `INSERT INTO resource_allocations (
          id, resource_type, resource_id, resource_label, allocation_type,
          reference_id, start_time, end_time, status, notes, updated_at
        ) VALUES ($1::uuid, 'EQUIPMENT', $2::uuid, $3, $4::"AllocationType", $5, $6::timestamptz, $7::timestamptz, 'ACTIVE', $8, NOW())`,
        [
          crypto.randomUUID(),
          equipmentId,
          equipmentLabel || referenceCode || null,
          allocationType,
          blockRef,
          blockStart.toISOString(),
          effectiveEnd.toISOString(),
          affectedBookingCount > 0 ? `${reason} (delayed start after ${affectedBookingCount} active booking(s))` : reason,
        ]
      );
    }

    return {
      blockRef,
      affectedBookingCount,
      blockStart: blockStart < effectiveEnd ? blockStart.toISOString() : null,
      blockEnd: blockStart < effectiveEnd ? effectiveEnd.toISOString() : null,
      isSimulated: false,
    };
  } catch (err) {
    console.warn('[schedulingAdapter] Could not write live scheduling block:', err.message);
    return { blockRef, affectedBookingCount: 0, isSimulated: true };
  }
}

export async function releaseSchedulingBlock({ blockRef, equipmentId, reason }) {
  try {
    const pool = getIntegrationPool();
    if (blockRef) {
      await pool.query(
        `UPDATE resource_allocations SET status = 'RELEASED', notes = COALESCE(notes, '') || $2, updated_at = NOW()
         WHERE reference_id = $1 AND status = 'ACTIVE'`,
        [blockRef, ` | Released: ${reason}`]
      );
    } else if (equipmentId) {
      await pool.query(
        `UPDATE resource_allocations SET status = 'RELEASED', notes = COALESCE(notes, '') || $2, updated_at = NOW()
         WHERE resource_type = 'EQUIPMENT' AND resource_id = $1::uuid
           AND allocation_type IN ('MAINTENANCE', 'BREAKDOWN') AND status = 'ACTIVE'`,
        [equipmentId, ` | Released: ${reason}`]
      );
    }
    return { released: true, blockRef: blockRef || null, isSimulated: false };
  } catch (err) {
    console.warn('[schedulingAdapter] Release block fallback:', err.message);
    return { released: false, blockRef: blockRef || null, isSimulated: true };
  }
}
