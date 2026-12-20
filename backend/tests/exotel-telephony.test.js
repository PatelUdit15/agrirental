import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import pg from 'pg';

import { env } from '../src/config/env.js';
import { prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { normalizeIndianPhone, closeTelephonyPool } from '../src/modules/telephony/exotel.service.js';

let server;
let rootUrl;
let adminToken;
let pool;
const createdCallSids = [];

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  rootUrl = `http://127.0.0.1:${server.address().port}`;
  pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });

  const admin = await prisma.user.findUnique({ where: { email: 'admin@dhartierp.local' } });
  adminToken = jwt.sign({ sub: admin.id }, env.JWT_ACCESS_SECRET, { expiresIn: '10m' });
});

test.after(async () => {
  if (createdCallSids.length) {
    await pool.query(`DELETE FROM callback_tasks WHERE call_sid = ANY($1::text[])`, [createdCallSids]);
    await pool.query(`DELETE FROM call_logs WHERE call_sid = ANY($1::text[])`, [createdCallSids]);
    await pool.query(`DELETE FROM inquiries WHERE external_call_id = ANY($1::text[])`, [createdCallSids]);
    await prisma.notification.deleteMany({
      where: { dedupeKey: { in: createdCallSids.map((s) => `exotel-call:${s}`) } },
    });
  }
  await pool.end().catch(() => {});
  await closeTelephonyPool();
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

test('1. Indian phone number normalization handles +91, 0-prefix, and spaces', () => {
  assert.equal(normalizeIndianPhone('+91 98260-11001').normalized10, '9826011001');
  assert.equal(normalizeIndianPhone('+91 98260-11001').e164, '+919826011001');
  assert.equal(normalizeIndianPhone('09826011001').e164, '+919826011001');
  assert.equal(normalizeIndianPhone('919826011001').e164, '+919826011001');
});

test('2. Exotel GET Passthru matches live farmer, creates inquiry + call_log + callback_task, deduplicates retries', async () => {
  const { rows } = await pool.query(`SELECT id, full_name, phone FROM farmers WHERE is_active = true LIMIT 1`);
  assert.ok(rows.length >= 1, 'Expected at least 1 farmer in DB');
  const farmer = rows[0];

  const sid = `SIM-EXO-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  createdCallSids.push(sid);
  const prevToken = process.env.EXOTEL_WEBHOOK_TOKEN;
  const prevAllowDev = process.env.EXOTEL_ALLOW_DEV_UNSIGNED;
  process.env.EXOTEL_WEBHOOK_TOKEN = 'test-exotel-secret-2026';
  delete process.env.EXOTEL_ALLOW_DEV_UNSIGNED;
  const tok = process.env.EXOTEL_WEBHOOK_TOKEN;
  const qs = new URLSearchParams({
    CallSid: sid,
    CallFrom: `+91${String(farmer.phone).replace(/\D/g, '').slice(-10)}`,
    CallTo: '07314800001',
    Direction: 'incoming',
    CallStatus: 'ringing',
    isSimulated: 'true',
    token: tok,
  });

  try {
    const r1 = await fetch(`${rootUrl}/api/webhooks/exotel/voice?${qs}`);
    const j1 = await r1.json();
    assert.equal(r1.status, 200);
    assert.equal(j1.data.deduplicated, false);
    assert.equal(j1.data.farmerMatched, true);
    assert.equal(j1.data.farmer.id, farmer.id);
    assert.equal(j1.data.action, 'CALLBACK_REQUEST_CREATED');

    // Duplicate retry with exact same CallSid -> deduplicated: true
    const r2 = await fetch(`${rootUrl}/api/webhooks/exotel/voice?${qs}`);
    const j2 = await r2.json();
    assert.equal(r2.status, 200);
    assert.equal(j2.data.deduplicated, true);

    // Verify exactly 1 row in each table
    const cLog = await pool.query(`SELECT COUNT(*)::int AS cnt FROM call_logs WHERE call_sid = $1`, [sid]);
    const cTask = await pool.query(`SELECT COUNT(*)::int AS cnt FROM callback_tasks WHERE call_sid = $1`, [sid]);
    const cInq = await pool.query(`SELECT COUNT(*)::int AS cnt FROM inquiries WHERE external_call_id = $1`, [sid]);
    assert.equal(cLog.rows[0].cnt, 1);
    assert.equal(cTask.rows[0].cnt, 1);
    assert.equal(cInq.rows[0].cnt, 1);
  } finally {
    if (prevToken === undefined) delete process.env.EXOTEL_WEBHOOK_TOKEN;
    else process.env.EXOTEL_WEBHOOK_TOKEN = prevToken;
    if (prevAllowDev === undefined) delete process.env.EXOTEL_ALLOW_DEV_UNSIGNED;
    else process.env.EXOTEL_ALLOW_DEV_UNSIGNED = prevAllowDev;
  }
});

test('3. Unknown caller creates callback inquiry, status webhook updates call_log, fail-closed & proxy auth enforced', async () => {
  const sid = `SIM-UNK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  createdCallSids.push(sid);

  const prevToken = process.env.EXOTEL_WEBHOOK_TOKEN;
  const prevAllowDev = process.env.EXOTEL_ALLOW_DEV_UNSIGNED;

  // Fail closed when no token configured and dev opt-in not enabled
  delete process.env.EXOTEL_WEBHOOK_TOKEN;
  delete process.env.EXOTEL_ALLOW_DEV_UNSIGNED;
  const failClosed = await fetch(`${rootUrl}/api/webhooks/exotel/voice?CallSid=FAILCLOSED1&CallFrom=09999888777`);
  assert.equal(failClosed.status, 503);

  // Even with EXOTEL_ALLOW_DEV_UNSIGNED=true, proxied requests (ngrok/X-Forwarded-For) MUST be rejected
  process.env.EXOTEL_ALLOW_DEV_UNSIGNED = 'true';
  const proxyBlocked = await fetch(`${rootUrl}/api/webhooks/exotel/voice?CallSid=PROXYBLOCK1&CallFrom=09999888777`, {
    headers: { 'X-Forwarded-For': '203.0.113.10' },
  });
  assert.equal(proxyBlocked.status, 503);

  delete process.env.EXOTEL_ALLOW_DEV_UNSIGNED;
  process.env.EXOTEL_WEBHOOK_TOKEN = 'test-secret-token-123';
  const tokQs = `&token=${encodeURIComponent(process.env.EXOTEL_WEBHOOK_TOKEN)}`;
  try {
    const r1 = await fetch(
      `${rootUrl}/api/webhooks/exotel/voice?CallSid=${sid}&CallFrom=09999888777&CallTo=07314800001&isSimulated=true${tokQs}`
    );
    const j1 = await r1.json();
    assert.equal(r1.status, 200);
    assert.equal(j1.data.farmerMatched, false);
    assert.equal(j1.data.normalizedPhone, '+919999888777');

    // Call status callback updates duration & ended status
    const rs = await fetch(`${rootUrl}/api/webhooks/exotel/call-status?token=${encodeURIComponent(process.env.EXOTEL_WEBHOOK_TOKEN)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ CallSid: sid, CallStatus: 'no-answer', DialCallDuration: 0, isSimulated: 'true' }),
    });
    const js = await rs.json();
    assert.equal(rs.status, 200);
    assert.equal(js.data.updated, true);
    assert.equal(js.data.isMissedCall, true);

    // Wrong/missing token rejected with 401
    const denied = await fetch(`${rootUrl}/api/webhooks/exotel/voice?CallSid=DENY1&CallFrom=9826000001`);
    assert.equal(denied.status, 401);
  } finally {
    if (prevToken === undefined) delete process.env.EXOTEL_WEBHOOK_TOKEN;
    else process.env.EXOTEL_WEBHOOK_TOKEN = prevToken;
    if (prevAllowDev === undefined) delete process.env.EXOTEL_ALLOW_DEV_UNSIGNED;
    else process.env.EXOTEL_ALLOW_DEV_UNSIGNED = prevAllowDev;
  }

  // Protected inbox returns calls & callbacks
  const unauth = await fetch(`${rootUrl}/api/v1/telephony/inbox`);
  assert.equal(unauth.status, 401);

  const inbox = await fetch(`${rootUrl}/api/v1/telephony/inbox`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const inboxJson = await inbox.json();
  assert.equal(inbox.status, 200);
  const task = inboxJson.data.callbacks.find((c) => c.call_sid === sid);
  assert.ok(task);

  const patch = await fetch(`${rootUrl}/api/v1/telephony/callbacks/${task.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'COMPLETED', outcome: 'CONTACTED', logAttempt: true, notes: 'Called back farmer' }),
  });
  const patchJson = await patch.json();
  assert.equal(patch.status, 200);
  assert.equal(patchJson.data.status, 'COMPLETED');
  assert.equal(patchJson.data.attempt_count, 1);
});
