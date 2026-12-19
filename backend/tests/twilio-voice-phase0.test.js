import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import twilio from 'twilio';
import { createApp } from '../src/app.js';

let server;
let rootUrl;

const TEST_BASE = 'https://rundown-manhole-daredevil.ngrok-free.dev';
const TEST_TOKEN = 'test_twilio_voice_token_998877';

function signRequest(fullUrl, params) {
  return twilio.getExpectedTwilioSignature(TEST_TOKEN, fullUrl, params);
}

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  rootUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
});

test('1. Enforces official Twilio SDK signature validation on /voice and /voice/gather', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.PUBLIC_BASE_URL = TEST_BASE;

  try {
    delete process.env.TWILIO_AUTH_TOKEN;
    const noTokenRes = await fetch(`${rootUrl}/api/webhooks/twilio/voice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CA123',
    });
    assert.equal(noTokenRes.status, 503);

    process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;

    const missingSig = await fetch(`${rootUrl}/api/webhooks/twilio/voice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CA123',
    });
    assert.equal(missingSig.status, 403);

    const badGatherSig = await fetch(`${rootUrl}/api/webhooks/twilio/voice/gather`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': 'bad-signature',
      },
      body: 'CallSid=CA123&Digits=1',
    });
    assert.equal(badGatherSig.status, 403);
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});

test('2. POST /api/webhooks/twilio/voice returns valid TwiML greeting with Gather action URL', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;
  process.env.PUBLIC_BASE_URL = TEST_BASE;

  try {
    const params = {
      CallSid: 'CA-VOICE-TEST-001',
      From: '+17372324091',
      To: '+919826011001',
      CallStatus: 'in-progress',
    };
    const sig = signRequest(`${TEST_BASE}/api/webhooks/twilio/voice`, params);

    const res = await fetch(`${rootUrl}/api/webhooks/twilio/voice`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': sig,
      },
      body: new URLSearchParams(params).toString(),
    });
    const xml = await res.text();

    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-type').includes('text/xml'));
    assert.ok(xml.includes('<Response>'));
    assert.ok(xml.includes('<Gather'));
    assert.ok(xml.includes('numDigits="1"'));
    assert.ok(xml.includes(`action="${TEST_BASE}/api/webhooks/twilio/voice/gather"`));
    assert.ok(xml.includes('Welcome to KrishiSetu Agricultural Equipment Rental.'));
    assert.ok(xml.includes('Press 1 for tractor booking.'));
    assert.ok(xml.includes('Press 2 for seed drill booking.'));
    assert.ok(xml.includes('Press 3 for harvester booking.'));
    assert.ok(xml.includes('Press 4 to request a callback.'));
    assert.ok(xml.includes('<Hangup/>'));
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});

test('3. POST /api/webhooks/twilio/voice/gather handles Digits 1-4, empty timeout, and invalid digits', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;
  process.env.PUBLIC_BASE_URL = TEST_BASE;

  try {
    const cases = [
      { digits: '1', expected: 'You selected tractor booking.' },
      { digits: '2', expected: 'You selected seed drill booking.' },
      { digits: '3', expected: 'You selected harvester booking.' },
      { digits: '4', expected: 'You requested a callback.' },
      { digits: '', expected: 'No selection was received.' },
    ];

    for (const c of cases) {
      const params = { CallSid: 'CA-GATHER-001', Digits: c.digits };
      const sig = signRequest(`${TEST_BASE}/api/webhooks/twilio/voice/gather`, params);
      const res = await fetch(`${rootUrl}/api/webhooks/twilio/voice/gather`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Twilio-Signature': sig,
        },
        body: new URLSearchParams(params).toString(),
      });
      const xml = await res.text();
      assert.equal(res.status, 200);
      assert.ok(xml.includes(c.expected), `Missing "${c.expected}" in: ${xml}`);
      assert.ok(xml.includes('Thank you for calling KrishiSetu. Goodbye.'));
      assert.ok(xml.includes('<Hangup/>'));
    }

    // Invalid selection re-prompts once gracefully
    const badParams = { CallSid: 'CA-GATHER-002', Digits: '9' };
    const badSig = signRequest(`${TEST_BASE}/api/webhooks/twilio/voice/gather`, badParams);
    const badRes = await fetch(`${rootUrl}/api/webhooks/twilio/voice/gather`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': badSig,
      },
      body: new URLSearchParams(badParams).toString(),
    });
    const badXml = await badRes.text();
    assert.equal(badRes.status, 200);
    assert.ok(badXml.includes('Invalid selection. You pressed 9.'));
    assert.ok(badXml.includes('<Gather'));
    assert.ok(badXml.includes('retry=1'));

    // Second invalid retry hangs up cleanly
    const retrySig = signRequest(`${TEST_BASE}/api/webhooks/twilio/voice/gather?retry=1`, badParams);
    const retryRes = await fetch(`${rootUrl}/api/webhooks/twilio/voice/gather?retry=1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': retrySig,
      },
      body: new URLSearchParams(badParams).toString(),
    });
    const retryXml = await retryRes.text();
    assert.equal(retryRes.status, 200);
    assert.ok(retryXml.includes('Invalid selection received again.'));
    assert.ok(retryXml.includes('<Hangup/>'));
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});

test('4. GET and POST /api/webhooks/twilio/voice-test return static 200 text/xml without signature', async () => {
  const expectedXml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>Welcome to KrishiSetu. Your custom voice integration is working.</Say>
  <Hangup/>
</Response>`;

  for (const method of ['GET', 'POST']) {
    const res = await fetch(`${rootUrl}/api/webhooks/twilio/voice-test`, { method });
    const body = await res.text();
    assert.equal(res.status, 200, `${method} expected 200, got ${res.status}`);
    assert.ok(res.headers.get('content-type')?.includes('text/xml'), `${method} expected text/xml`);
    assert.equal(body, expectedXml);
  }
});
