import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import pg from 'pg';
import twilio from 'twilio';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { closeVoiceIvrPool, resolveFarmerPhoneFromCall, resolvePreferredDateRange } from '../src/modules/telephony/twilioVoiceIvr.service.js';

let server;
let rootUrl;
let pool;

const TEST_BASE = 'https://rundown-manhole-daredevil.ngrok-free.dev';
const TEST_TOKEN = 'test_ivr_phase2_token_998877';
const TEST_CALL_SIDS = [];

function sign(fullUrl, params) {
  return twilio.getExpectedTwilioSignature(TEST_TOKEN, fullUrl, params);
}

async function signedPost(path, params) {
  const fullUrl = `${TEST_BASE}${path}`;
  return fetch(`${rootUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Twilio-Signature': sign(fullUrl, params),
    },
    body: new URLSearchParams(params).toString(),
  });
}

test.before(async () => {
  process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;
  process.env.PUBLIC_BASE_URL = TEST_BASE;
  pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  rootUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  // Clean up only synthetic test rows created during this run
  if (TEST_CALL_SIDS.length > 0) {
    await pool.query(`DELETE FROM twilio_voice_sessions WHERE call_sid = ANY($1::text[])`, [TEST_CALL_SIDS]);
    await pool.query(`DELETE FROM callback_tasks WHERE call_sid = ANY($1::text[])`, [TEST_CALL_SIDS]);
    await pool.query(`DELETE FROM call_logs WHERE call_sid = ANY($1::text[])`, [TEST_CALL_SIDS]);
    await pool.query(`DELETE FROM inquiries WHERE external_call_id = ANY($1::text[])`, [TEST_CALL_SIDS]);
  }
  await pool.end().catch(() => {});
  await closeVoiceIvrPool();
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
});

test('1. Unsigned requests rejected (403) on all Phase 2 mutation/processing routes', async () => {
  const routes = [
    '/api/webhooks/twilio/voice-ivr/language',
    '/api/webhooks/twilio/voice-ivr/menu?lang=hi&repeats=0&retry=0',
    '/api/webhooks/twilio/voice-ivr/date?lang=hi&svc=2&retry=0',
    '/api/webhooks/twilio/voice-ivr/quantity?lang=hi&svc=2&dateOpt=1',
    '/api/webhooks/twilio/voice-ivr/unit?lang=hi&svc=2&dateOpt=1&qty=5',
    '/api/webhooks/twilio/voice-ivr/confirm?lang=hi&svc=2&dateOpt=1&qty=5&unitOpt=2',
  ];
  for (const path of routes) {
    const res = await fetch(`${rootUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'Digits=1&CallSid=CA-BAD-SIG',
    });
    assert.equal(res.status, 403, `Expected 403 on unsigned ${path}`);
  }
});

test('2. Helper resolves farmer phone from To for outbound calls & dates in IST', () => {
  const resolved = resolveFarmerPhoneFromCall({
    Direction: 'outbound-api',
    From: '+17372324091',
    To: '+91 98260-11001',
  });
  assert.equal(resolved.sourceField, 'To');
  assert.equal(resolved.phone.normalized10, '9826011001');
  assert.equal(resolved.phone.e164, '+919826011001');

  const today = resolvePreferredDateRange('1');
  const tomorrow = resolvePreferredDateRange('2');
  const week = resolvePreferredDateRange('3');
  assert.equal(today.code, 'TODAY');
  assert.equal(tomorrow.code, 'TOMORROW');
  assert.ok(tomorrow.start > today.start);
  assert.ok(week.end > tomorrow.end);
});

test('3. Full Hindi IVR flow (Seed Drill -> Tomorrow -> 8 Bigha -> Confirm) persists inquiry & deduplicates', async () => {
  const callSid = `CA-P2-TEST-${Date.now()}`;
  TEST_CALL_SIDS.push(callSid);

  // Entry
  const entry = await fetch(`${rootUrl}/api/webhooks/twilio/voice-ivr`, { method: 'GET' });
  assert.equal(entry.status, 200);
  assert.ok((await entry.text()).includes('हिंदी के लिए एक दबाएं।'));

  // Language = 1 (Hindi)
  const langRes = await signedPost('/api/webhooks/twilio/voice-ivr/language', { CallSid: callSid, Digits: '1' });
  assert.equal(langRes.status, 200);
  assert.ok((await langRes.text()).includes('voice-ivr/menu?lang=hi'));

  // Menu = 2 (Seed Drill)
  const menuRes = await signedPost('/api/webhooks/twilio/voice-ivr/menu?lang=hi&repeats=0&retry=0', {
    CallSid: callSid,
    Digits: '2',
  });
  assert.equal(menuRes.status, 200);
  assert.ok((await menuRes.text()).includes('voice-ivr/date?lang=hi&amp;svc=2'));

  // Date = 2 (Tomorrow)
  const dateRes = await signedPost('/api/webhooks/twilio/voice-ivr/date?lang=hi&svc=2&retry=0', {
    CallSid: callSid,
    Digits: '2',
  });
  assert.equal(dateRes.status, 200);
  assert.ok((await dateRes.text()).includes('voice-ivr/quantity?lang=hi&amp;svc=2&amp;dateOpt=2'));

  // Qty = 8 (Bigha to verify no guessed conversion factor)
  const qtyRes = await signedPost('/api/webhooks/twilio/voice-ivr/quantity?lang=hi&svc=2&dateOpt=2', {
    CallSid: callSid,
    Digits: '8',
  });
  assert.equal(qtyRes.status, 200);
  assert.ok((await qtyRes.text()).includes('voice-ivr/unit?lang=hi&amp;svc=2&amp;dateOpt=2&amp;qty=8'));

  // Unit = 2 (Bigha -> flags unit_conversion_required)
  const unitRes = await signedPost('/api/webhooks/twilio/voice-ivr/unit?lang=hi&svc=2&dateOpt=2&qty=8', {
    CallSid: callSid,
    Digits: '2',
  });
  assert.equal(unitRes.status, 200);
  const confirmPromptXml = await unitRes.text();
  assert.ok(confirmPromptXml.includes('बीघा'));
  assert.ok(confirmPromptXml.includes('voice-ivr/confirm?'));

  // Confirm = 1 (persist to PostgreSQL)
  const confirmPath = '/api/webhooks/twilio/voice-ivr/confirm?lang=hi&svc=2&dateOpt=2&qty=8&unitOpt=2';
  const confirmParams = {
    CallSid: callSid,
    Direction: 'outbound-api',
    From: '+17372324091',
    To: '+919826099988',
    CallStatus: 'in-progress',
    Digits: '1',
  };
  const confirmRes = await signedPost(confirmPath, confirmParams);
  assert.equal(confirmRes.status, 200);
  const confirmXml = await confirmRes.text();
  assert.ok(confirmXml.includes('आपका बुकिंग अनुरोध सफलतापूर्वक प्राप्त हो गया है।'));

  // Replay duplicate webhook -> must NOT create a second inquiry
  const dupRes = await signedPost(confirmPath, confirmParams);
  assert.equal(dupRes.status, 200);

  const inqRows = await pool.query(`SELECT * FROM inquiries WHERE external_call_id = $1`, [callSid]);
  assert.equal(inqRows.rows.length, 1);
  const inq = inqRows.rows[0];
  assert.equal(inq.provider, 'TWILIO_VOICE');
  assert.equal(inq.lifecycle_stage, 'PENDING_VERIFICATION');
  assert.equal(inq.detected_language, 'hi');
  assert.equal(inq.measurement_unit, 'BIGHA');
  assert.equal(Number(inq.estimated_quantity), 8);
  assert.ok(inq.missing_fields.includes('unit_conversion_required'));
});

test('4. Cancel (0) on confirm screen creates ZERO inquiries', async () => {
  const callSid = `CA-P2-CANCEL-${Date.now()}`;
  TEST_CALL_SIDS.push(callSid);

  const res = await signedPost('/api/webhooks/twilio/voice-ivr/confirm?lang=en&svc=1&dateOpt=1&qty=3&unitOpt=3', {
    CallSid: callSid,
    Direction: 'outbound-api',
    From: '+17372324091',
    To: '+919826099977',
    Digits: '0',
  });
  assert.equal(res.status, 200);
  assert.ok((await res.text()).includes('No booking inquiry was created'));

  const inqRows = await pool.query(`SELECT id FROM inquiries WHERE external_call_id = $1`, [callSid]);
  assert.equal(inqRows.rows.length, 0);
});

test('5. Option 6 (callback request) persists callback-only inquiry & HIGH priority task', async () => {
  const callSid = `CA-P2-CBK-${Date.now()}`;
  TEST_CALL_SIDS.push(callSid);

  const res = await signedPost('/api/webhooks/twilio/voice-ivr/menu?lang=en&repeats=0&retry=0', {
    CallSid: callSid,
    Direction: 'outbound-api',
    From: '+17372324091',
    To: '+919826099966',
    Digits: '6',
  });
  assert.equal(res.status, 200);
  assert.ok((await res.text()).includes('callback request has been recorded'));

  const cbRows = await pool.query(`SELECT priority, status FROM callback_tasks WHERE call_sid = $1`, [callSid]);
  assert.equal(cbRows.rows.length, 1);
  assert.equal(cbRows.rows[0].priority, 'HIGH');
  assert.equal(cbRows.rows[0].status, 'PENDING');
});

test('6. Exact live failing payload (hi, Seed Drill, next 7 days, 4 Acres) + English registered farmer + listVoiceInquiries', async () => {
  const { listVoiceInquiries, closeVoiceSessionPool } = await import('../src/modules/telephony/twilioVoiceSession.service.js');
  const sidHi = `CA-P2-EXACT-HI-${Date.now()}`;
  const sidEn = `CA-P2-EXACT-EN-${Date.now()}`;
  TEST_CALL_SIDS.push(sidHi, sidEn);

  // Unknown farmer, exact query params from failing 08:36:27 IST call
  const rHi = await signedPost('/api/webhooks/twilio/voice-ivr/confirm?lang=hi&svc=2&dateOpt=3&qty=4&unitOpt=1', {
    CallSid: sidHi,
    Direction: 'outbound-api',
    From: '+17372324091',
    To: '+919664919302',
    CallStatus: 'in-progress',
    Digits: '1',
  });
  assert.equal(rHi.status, 200);
  const xmlHi = await rHi.text();
  assert.ok(xmlHi.includes('आपका बुकिंग अनुरोध सफलतापूर्वक प्राप्त हो गया है।'));

  // English flow with broken/unavailable Combine Harvester (svc=3) MUST STILL save pending inquiry!
  const farmer = await pool.query(`SELECT id, phone FROM farmers WHERE is_active = true LIMIT 1`);
  const rEn = await signedPost('/api/webhooks/twilio/voice-ivr/confirm?lang=en&svc=3&dateOpt=1&qty=5&unitOpt=1', {
    CallSid: sidEn,
    Direction: 'outbound-api',
    From: '+17372324091',
    To: farmer.rows[0].phone,
    CallStatus: 'in-progress',
    Digits: '1',
  });
  assert.equal(rEn.status, 200);
  const xmlEn = await rEn.text();
  assert.ok(xmlEn.includes('successfully received'));

  // Duplicate webhook replay MUST return success (never failure message) & NOT duplicate DB row
  const rDup = await signedPost('/api/webhooks/twilio/voice-ivr/confirm?lang=hi&svc=2&dateOpt=3&qty=4&unitOpt=1', {
    CallSid: sidHi,
    Direction: 'outbound-api',
    From: '+17372324091',
    To: '+919664919302',
    CallStatus: 'in-progress',
    Digits: '1',
  });
  assert.equal(rDup.status, 200);
  assert.ok((await rDup.text()).includes('आपका बुकिंग अनुरोध सफलतापूर्वक प्राप्त हो गया है।'));
  const countHi = await pool.query(`SELECT COUNT(*)::int AS c FROM inquiries WHERE external_call_id = $1`, [sidHi]);
  assert.equal(countHi.rows[0].c, 1);

  // Confirm both appear cleanly in Booking Manager's Communication Inbox query
  const inboxRows = await listVoiceInquiries({ limit: 20 });
  assert.ok(inboxRows.some((row) => row.external_call_id === sidHi));
  assert.ok(inboxRows.some((row) => row.external_call_id === sidEn && row.farmer_id === farmer.rows[0].id));
  await closeVoiceSessionPool();
});
