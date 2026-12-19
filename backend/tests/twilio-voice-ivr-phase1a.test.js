import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import twilio from 'twilio';
import { createApp } from '../src/app.js';

let server;
let rootUrl;

const TEST_BASE = 'https://rundown-manhole-daredevil.ngrok-free.dev';
const TEST_TOKEN = 'test_ivr_phase1a_token_776655';

function sign(fullUrl, params) {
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

test('1. GET & POST /api/webhooks/twilio/voice-ivr return read-only bilingual language prompt (unsigned allowed)', async () => {
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.PUBLIC_BASE_URL = TEST_BASE;
  try {
    for (const method of ['GET', 'POST']) {
      const res = await fetch(`${rootUrl}/api/webhooks/twilio/voice-ivr`, { method });
      const xml = await res.text();
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('content-type')?.includes('text/xml'));
      assert.ok(xml.includes('Polly.Aditi'));
      assert.ok(xml.includes('हिंदी के लिए एक दबाएं।'));
      assert.ok(xml.includes('For English, press two.'));
      assert.ok(xml.includes(`${TEST_BASE}/api/webhooks/twilio/voice-ivr/language`));
    }
  } finally {
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});

test('2. /voice-ivr/language and /voice-ivr/menu strictly reject unsigned/invalid signatures (403)', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;
  process.env.PUBLIC_BASE_URL = TEST_BASE;
  try {
    for (const path of ['/api/webhooks/twilio/voice-ivr/language', '/api/webhooks/twilio/voice-ivr/menu?lang=en&repeats=0&retry=0']) {
      const r1 = await fetch(`${rootUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'Digits=1' });
      assert.equal(r1.status, 403);
      const r2 = await fetch(`${rootUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': 'bad' }, body: 'Digits=1' });
      assert.equal(r2.status, 403);
    }
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});

test('3. Hindi (1) & English (2) language selection returns 8-option equipment menu', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;
  process.env.PUBLIC_BASE_URL = TEST_BASE;
  try {
    const hiParams = { CallSid: 'CA-HI-1', Digits: '1' };
    const hiUrl = `${TEST_BASE}/api/webhooks/twilio/voice-ivr/language`;
    const hiRes = await fetch(`${rootUrl}/api/webhooks/twilio/voice-ivr/language`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': sign(hiUrl, hiParams) },
      body: new URLSearchParams(hiParams).toString(),
    });
    const hiXml = await hiRes.text();
    assert.equal(hiRes.status, 200);
    assert.ok(hiXml.includes('language="hi-IN"'));
    assert.ok(hiXml.includes('ट्रैक्टर और रोटावेटर के लिए 1 दबाएं।'));
    assert.ok(hiXml.includes('lang=hi'));

    const enParams = { CallSid: 'CA-EN-1', Digits: '2' };
    const enRes = await fetch(`${rootUrl}/api/webhooks/twilio/voice-ivr/language`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': sign(hiUrl, enParams) },
      body: new URLSearchParams(enParams).toString(),
    });
    const enXml = await enRes.text();
    assert.equal(enRes.status, 200);
    assert.ok(enXml.includes('language="en-IN"'));
    assert.ok(enXml.includes('Press 1 for Tractor and Rotavator.'));
    assert.ok(enXml.includes('Press 6 to request a manager callback.'));
    assert.ok(enXml.includes('Press 7 to repeat this menu.'));
    assert.ok(enXml.includes('Press 0 to exit.'));
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});

test('4. Equipment menu handles 1-6 read-only ack, 7 repeat cap, 0 exit, invalid retry & timeout', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;
  process.env.PUBLIC_BASE_URL = TEST_BASE;
  try {
    const postMenu = async (qs, digits) => {
      const path = `/api/webhooks/twilio/voice-ivr/menu?${qs}`;
      const params = { CallSid: 'CA-MENU-1', Digits: digits };
      const res = await fetch(`${rootUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': sign(`${TEST_BASE}${path}`, params) },
        body: new URLSearchParams(params).toString(),
      });
      return { status: res.status, xml: await res.text() };
    };

    const opt1 = await postMenu('lang=en&repeats=0&retry=0', '1');
    assert.equal(opt1.status, 200);
    assert.ok(opt1.xml.includes('You selected Tractor and Rotavator.'));
    assert.ok(opt1.xml.includes('No booking or inquiry has been saved yet.'));
    assert.ok(opt1.xml.includes('<Hangup/>'));

    const opt6Hi = await postMenu('lang=hi&repeats=0&retry=0', '6');
    assert.equal(opt6Hi.status, 200);
    assert.ok(opt6Hi.xml.includes('आपने मैनेजर कॉलबैक का अनुरोध किया है।'));

    const rep1 = await postMenu('lang=en&repeats=0&retry=0', '7');
    assert.ok(rep1.xml.includes('<Gather') && rep1.xml.includes('repeats=1'));

    const repMax = await postMenu('lang=en&repeats=2&retry=0', '7');
    assert.ok(repMax.xml.includes('Maximum menu repeats reached.') && repMax.xml.includes('<Hangup/>'));

    const exit = await postMenu('lang=en&repeats=0&retry=0', '0');
    assert.ok(exit.xml.includes('Goodbye.') && exit.xml.includes('<Hangup/>'));

    const timeout = await postMenu('lang=en&repeats=0&retry=0', '');
    assert.ok(timeout.xml.includes('We did not receive your selection.') && timeout.xml.includes('<Hangup/>'));

    const inv1 = await postMenu('lang=en&repeats=0&retry=0', '9');
    assert.ok(inv1.xml.includes('Invalid selection 9.') && inv1.xml.includes('retry=1'));

    const inv2 = await postMenu('lang=en&repeats=0&retry=1', '9');
    assert.ok(inv2.xml.includes('Invalid selection received again.') && inv2.xml.includes('<Hangup/>'));
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});
