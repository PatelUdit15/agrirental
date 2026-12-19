import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import pg from 'pg';

import { env } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import {
  computeTwilioSignature,
  closeWhatsappPool,
} from '../src/modules/telephony/twilioWhatsapp.service.js';

let server;
let rootUrl;
let pool;
const createdSids = [];

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  rootUrl = `http://127.0.0.1:${server.address().port}`;
  pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });
});

test.after(async () => {
  if (createdSids.length) {
    await pool.query(`DELETE FROM whatsapp_messages WHERE message_sid = ANY($1::text[])`, [createdSids]);
  }
  await pool.end().catch(() => {});
  await closeWhatsappPool();
  await new Promise((resolve) => server.close(resolve));
});

test('1. Twilio signature validation enforces X-Twilio-Signature when TWILIO_AUTH_TOKEN is set', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.TWILIO_AUTH_TOKEN = 'test_auth_token_12345';
  process.env.PUBLIC_BASE_URL = 'https://rundown-manhole-daredevil.ngrok-free.dev';

  const sid = `SM-TEST-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  createdSids.push(sid);
  const params = {
    MessageSid: sid,
    From: 'whatsapp:+919826011001',
    To: 'whatsapp:+17372324091',
    Body: 'Hi',
    NumMedia: '0',
  };
  const bodyStr = new URLSearchParams(params).toString();

  try {
    // Missing signature -> 403
    const missingRes = await fetch(`${rootUrl}/api/webhooks/twilio/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: bodyStr,
    });
    assert.equal(missingRes.status, 403);

    // Invalid signature -> 403
    const badRes = await fetch(`${rootUrl}/api/webhooks/twilio/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': 'invalid-sig',
      },
      body: bodyStr,
    });
    assert.equal(badRes.status, 403);

    // Valid signature -> 200 TwiML
    const fullUrl = 'https://rundown-manhole-daredevil.ngrok-free.dev/api/webhooks/twilio/whatsapp';
    const validSig = computeTwilioSignature(process.env.TWILIO_AUTH_TOKEN, fullUrl, params);

    const okRes = await fetch(`${rootUrl}/api/webhooks/twilio/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': validSig,
        'x-simulated-webhook': 'true',
      },
      body: bodyStr,
    });
    const xml = await okRes.text();
    assert.equal(okRes.status, 200);
    assert.ok(okRes.headers.get('content-type').includes('text/xml'));
    assert.ok(xml.includes('Welcome to KrishiSetu! Select your preferred language:'));
    assert.ok(xml.includes('1. Hindi'));
    assert.ok(xml.includes('2. English'));

    // Duplicate retry with same MessageSid -> empty <Response></Response> and still 1 row
    const dupRes = await fetch(`${rootUrl}/api/webhooks/twilio/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': validSig,
      },
      body: bodyStr,
    });
    const dupXml = await dupRes.text();
    assert.equal(dupRes.status, 200);
    assert.ok(dupXml.includes('<Response></Response>'));

    const cnt = await pool.query(`SELECT COUNT(*)::int AS cnt FROM whatsapp_messages WHERE message_sid = $1`, [sid]);
    assert.equal(cnt.rows[0].cnt, 1);
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});
