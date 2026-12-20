import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prisma } from '../src/config/db.js';
import { getBookingPool, closeBookingPool } from '../src/modules/booking/booking.db.js';
import {
  transitionBookingStage,
  completeBookingWithInstantInvoice,
  getBookingInvoice,
} from '../src/modules/booking/bookingLifecycleInvoice.service.js';

let pool;
let adminUser;
const createdBookingIds = [];
const createdInvoiceIds = [];

test.before(async () => {
  pool = getBookingPool();
  const u = await pool.query(`SELECT id, name FROM users WHERE "isActive" = true LIMIT 1`);
  adminUser = { id: u.rows[0]?.id || '00000000-0000-0000-0000-000000000001', role: 'SUPER_ADMIN', name: 'Phase D Audit' };
});

test.after(async () => {
  for (const invId of createdInvoiceIds) {
    await prisma.invoice.delete({ where: { id: invId } }).catch(() => {});
  }
  if (createdBookingIds.length) {
    await pool.query(`DELETE FROM booking_status_history WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM resource_allocations WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM booking_rate_snapshots WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM bookings WHERE id = ANY($1::uuid[])`, [createdBookingIds]);
  }
  await closeBookingPool();
  await prisma.$disconnect().catch(() => {});
});

async function makeConfirmedBooking({ rate = 900, qty = 4, includeSnap = true }) {
  const fld = await pool.query(`SELECT id, farmer_id, village_id FROM fields LIMIT 1`);
  const svc = await pool.query(`SELECT id, code, billing_unit::text AS billing_unit FROM rental_services WHERE code = 'SVC-SEED-DRILL' LIMIT 1`);
  const id = crypto.randomUUID();
  const code = `BKG-PD-${Date.now()}-${Math.floor(Math.random() * 999)}`;
  createdBookingIds.push(id);

  await pool.query(
    `INSERT INTO bookings (
      id, code, booking_type, status, booking_stage, farmer_id, field_id, service_id,
      estimated_quantity, estimated_duration_mins, requested_start, requested_end, original_request_at, created_at, updated_at
    ) VALUES (
      $1::uuid, $2, 'DIRECT'::"BookingType", 'CONFIRMED'::"BookingStatus", 'CONFIRMED',
      $3::uuid, $4::uuid, $5::uuid,
      $6, 180, NOW() + INTERVAL '50 days', NOW() + INTERVAL '50 days' + INTERVAL '3 hours', NOW(), NOW(), NOW()
    )`,
    [id, code, fld.rows[0].farmer_id, fld.rows[0].id, svc.rows[0].id, qty]
  );

  if (includeSnap) {
    await pool.query(
      `INSERT INTO booking_rate_snapshots (
        id, booking_id, service_id, billing_unit, applied_rate, estimated_amount, rate_source, includes_operator, includes_fuel, captured_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, 'PER_ACRE'::service_billing_unit, $4, $5, 'STANDARD', true, true, NOW()
      )`,
      [crypto.randomUUID(), id, svc.rows[0].id, rate, rate * qty]
    );
  }
  return { id, code };
}

test('1. Stage progression validates transitions & enforces mandatory safety gate before dispatch', async () => {
  const b = await makeConfirmedBooking({ rate: 900, qty: 4 });

  // Valid: CONFIRMED -> PREPARING_EQUIPMENT
  const prep = await transitionBookingStage(b.id, { targetStage: 'PREPARING_EQUIPMENT' }, adminUser);
  assert.equal(prep.booking_stage, 'PREPARING_EQUIPMENT');

  // Blocked by safety gate when checklist.safetyCleared === false
  await assert.rejects(
    () =>
      transitionBookingStage(
        b.id,
        { targetStage: 'READY_FOR_DISPATCH', checklist: { fuelCleared: true, maintenanceCleared: true, safetyCleared: false } },
        adminUser
      ),
    (err) => err.code === 'SAFETY_CHECK_FAILED'
  );

  // Valid: PREPARING_EQUIPMENT -> READY_FOR_DISPATCH -> DISPATCHED -> IN_PROGRESS
  const ready = await transitionBookingStage(
    b.id,
    { targetStage: 'READY_FOR_DISPATCH', checklist: { fuelCleared: true, maintenanceCleared: true, safetyCleared: true } },
    adminUser
  );
  assert.equal(ready.booking_stage, 'READY_FOR_DISPATCH');

  const disp = await transitionBookingStage(b.id, { targetStage: 'DISPATCHED' }, adminUser);
  assert.equal(disp.booking_stage, 'DISPATCHED');

  // Invalid jump: DISPATCHED -> CLOSED must fail
  await assert.rejects(
    () => transitionBookingStage(b.id, { targetStage: 'CLOSED' }, adminUser),
    (err) => err.code === 'INVALID_STAGE_TRANSITION'
  );

  const prog = await transitionBookingStage(b.id, { targetStage: 'IN_PROGRESS' }, adminUser);
  assert.equal(prog.booking_stage, 'IN_PROGRESS');
});

test('2. Instant decimal-safe Prisma Invoice uses original snapshot, handles partial completion & prevents duplicate invoices', async () => {
  const b = await makeConfirmedBooking({ rate: 900, qty: 5 });

  // Concurrent duplicate completion requests MUST create EXACTLY ONE Invoice
  const [r1, r2] = await Promise.all([
    completeBookingWithInstantInvoice(
      b.id,
      { actualQuantity: 3.5, discountAmount: 150, advancePaidAmount: 1000, farmerAcknowledged: true },
      adminUser
    ),
    completeBookingWithInstantInvoice(
      b.id,
      { actualQuantity: 3.5, discountAmount: 150, advancePaidAmount: 1000, farmerAcknowledged: true },
      adminUser
    ),
  ]);

  const inv = r1.invoice || r2.invoice;
  assert.ok(inv?.id, 'Expected generated invoice');
  createdInvoiceIds.push(inv.id);
  assert.equal(r1.invoice.id, r2.invoice.id, 'Both concurrent calls must resolve to the SAME invoice ID');

  // 3.5 acres * 900 = 3150; - 150 discount = 3000; - 1000 advance = 2000 outstanding
  assert.equal(Number(inv.subtotal), 3150);
  assert.equal(Number(inv.discountAmount), 150);
  assert.equal(Number(inv.totalAmount), 3000);
  assert.equal(Number(inv.paidAmount), 1000);
  assert.equal(Number(inv.outstandingAmount), 2000);
  assert.equal(inv.status, 'PARTIALLY_PAID');

  const fetched = await getBookingInvoice(b.id);
  assert.equal(fetched.id, inv.id);
  assert.equal(fetched.items.length, 1);
});

test('3. Missing rate snapshot completes operationally with invoicePending=true (never invents rate)', async () => {
  const b = await makeConfirmedBooking({ includeSnap: false });
  const res = await completeBookingWithInstantInvoice(b.id, { actualQuantity: 2 }, adminUser);
  assert.equal(res.completed, true);
  assert.equal(res.invoicePending, true);
  assert.equal(res.invoice, null);
});
