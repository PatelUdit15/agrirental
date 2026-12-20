import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/db.js';
import { getBookingPool, closeBookingPool } from '../src/modules/booking/booking.db.js';
import { completeBookingWithInstantInvoice } from '../src/modules/booking/bookingLifecycleInvoice.service.js';

let server;
let baseUrl;
let pool;
let bookingToken;
let accountantToken;
let operatorToken;
let bookingUser;
const createdBookingIds = [];
const createdInvoiceIds = [];

function sign(u) {
  return jwt.sign({ sub: u.id, role: u.role.code, email: u.email }, env.JWT_ACCESS_SECRET, { expiresIn: '1h' });
}

test.before(async () => {
  pool = getBookingPool();
  const users = await prisma.user.findMany({ where: { isActive: true }, include: { role: true } });
  bookingUser = users.find((u) => u.role.code === 'BOOKING_MANAGER') || users[0];
  const accUser = users.find((u) => u.role.code === 'ACCOUNTANT' || u.role.code === 'SUPER_ADMIN');
  const opUser = users.find((u) => u.role.code === 'OPERATOR');

  bookingToken = sign(bookingUser);
  accountantToken = accUser ? sign(accUser) : null;
  operatorToken = opUser ? sign(opUser) : null;

  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  for (const invId of createdInvoiceIds) {
    await prisma.invoice.delete({ where: { id: invId } }).catch(() => {});
  }
  if (createdBookingIds.length) {
    await pool.query(`DELETE FROM booking_status_history WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM booking_rate_snapshots WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM bookings WHERE id = ANY($1::uuid[])`, [createdBookingIds]);
  }
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  await closeBookingPool();
  await prisma.$disconnect().catch(() => {});
});

test('Booking Manager invoice view, PDF download, idempotency & strict Finance RBAC isolation', async () => {
  const fld = await pool.query(`SELECT id, farmer_id FROM fields LIMIT 1`);
  const svc = await pool.query(`SELECT id FROM rental_services WHERE code = 'SVC-SEED-DRILL' LIMIT 1`);
  const bookingId = crypto.randomUUID();
  const code = `BKG-PDF-${Date.now()}`;
  createdBookingIds.push(bookingId);

  await pool.query(
    `INSERT INTO bookings (
      id, code, booking_type, status, booking_stage, farmer_id, field_id, service_id,
      estimated_quantity, estimated_duration_mins, requested_start, requested_end, original_request_at, created_at, updated_at
    ) VALUES (
      $1::uuid, $2, 'DIRECT'::"BookingType", 'CONFIRMED'::"BookingStatus", 'CONFIRMED',
      $3::uuid, $4::uuid, $5::uuid,
      3.5, 180, NOW() + INTERVAL '40 days', NOW() + INTERVAL '40 days' + INTERVAL '3 hours', NOW(), NOW(), NOW()
    )`,
    [bookingId, code, fld.rows[0].farmer_id, fld.rows[0].id, svc.rows[0].id]
  );
  await pool.query(
    `INSERT INTO booking_rate_snapshots (
      id, booking_id, service_id, billing_unit, applied_rate, estimated_amount, rate_source, includes_operator, includes_fuel, captured_at
    ) VALUES (
      $1::uuid, $2::uuid, $3::uuid, 'PER_ACRE'::service_billing_unit, 900, 3150, 'STANDARD', true, true, NOW()
    )`,
    [crypto.randomUUID(), bookingId, svc.rows[0].id]
  );

  // 1. Complete work -> instant invoice (3.5 * 900 = 3150, -150 disc = 3000 total, 1000 advance = 2000 outstanding)
  const comp = await completeBookingWithInstantInvoice(
    bookingId,
    { actualQuantity: 3.5, discountAmount: 150, advancePaidAmount: 1000, farmerAcknowledged: true },
    { id: bookingUser.id, role: bookingUser.role.code, name: bookingUser.name }
  );
  const inv = comp.invoice;
  createdInvoiceIds.push(inv.id);
  assert.equal(Number(inv.totalAmount), 3000);
  assert.equal(Number(inv.paidAmount), 1000);
  assert.equal(Number(inv.outstandingAmount), 2000);
  assert.equal(inv.status, 'PARTIALLY_PAID');

  // 2. Booking Manager CAN view booking-scoped invoice (200)
  const bmView = await fetch(`${baseUrl}/api/v1/booking/bookings/${bookingId}/invoice`, {
    headers: { authorization: `Bearer ${bookingToken}` },
  });
  assert.equal(bmView.status, 200);
  const bmJson = await bmView.json();
  assert.equal(bmJson.data.invoice.invoiceNumber, inv.invoiceNumber);
  assert.equal(Number(bmJson.data.invoice.outstandingAmount), 2000);

  // 3. Booking Manager CAN download real PDF twice without creating duplicate invoices
  const pdf1 = await fetch(`${baseUrl}/api/v1/booking/bookings/${bookingId}/invoice/pdf`, {
    headers: { authorization: `Bearer ${bookingToken}` },
  });
  assert.equal(pdf1.status, 200);
  assert.ok(pdf1.headers.get('content-type')?.includes('application/pdf'));
  assert.ok(pdf1.headers.get('content-disposition')?.includes(inv.invoiceNumber));
  const buf = Buffer.from(await pdf1.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(buf.length > 1500, `Expected non-empty PDF, got ${buf.length} bytes`);

  const pdf2 = await fetch(`${baseUrl}/api/v1/booking/bookings/${bookingId}/invoice/pdf`, {
    headers: { authorization: `Bearer ${bookingToken}` },
  });
  assert.equal(pdf2.status, 200);
  const invCount = await prisma.invoice.count({ where: { bookingId } });
  assert.equal(invCount, 1, 'Repeated PDF downloads must never duplicate invoices');

  // Save sample PDF artifact for inspection
  const sampleDir = '/home/bunty/.gemini/antigravity/brain/14447b48-95b7-4967-8da0-32d1b2dc7d5f/scratch';
  fs.mkdirSync(sampleDir, { recursive: true });
  fs.writeFileSync(path.join(sampleDir, 'sample-booking-invoice.pdf'), buf);

  // 4. Booking Manager STILL gets 403 on unrestricted Finance module APIs!
  if (bookingUser.role.code === 'BOOKING_MANAGER') {
    const finList = await fetch(`${baseUrl}/api/v1/finance/invoices`, {
      headers: { authorization: `Bearer ${bookingToken}` },
    });
    assert.equal(finList.status, 403, 'Booking Manager must NOT gain unrestricted Finance list access');
    const finDetail = await fetch(`${baseUrl}/api/v1/finance/invoices/${inv.id}`, {
      headers: { authorization: `Bearer ${bookingToken}` },
    });
    assert.equal(finDetail.status, 403, 'Booking Manager must NOT gain unrestricted Finance detail access');
  }

  // 5. Accountant/Super Admin retains existing Finance invoice access
  if (accountantToken) {
    const finOk = await fetch(`${baseUrl}/api/v1/finance/invoices/${inv.id}`, {
      headers: { authorization: `Bearer ${accountantToken}` },
    });
    assert.equal(finOk.status, 200);
  }

  // 6. Unauthorized role (OPERATOR) & unauthenticated requests rejected
  const unauth = await fetch(`${baseUrl}/api/v1/booking/bookings/${bookingId}/invoice/pdf`);
  assert.equal(unauth.status, 401);
  if (operatorToken) {
    const opBlocked = await fetch(`${baseUrl}/api/v1/booking/bookings/${bookingId}/invoice`, {
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    assert.equal(opBlocked.status, 403);
  }
});
