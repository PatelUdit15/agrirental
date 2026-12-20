import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import twilio from 'twilio';
import { createApp } from '../src/app.js';
import {
  SMS_TEMPLATE_MAP,
  mapTwilioStatusToNotificationStatus,
  redactSid,
  previewSmsMessage,
  buildBookingConfirmationSmsMessages,
  sendBookingConfirmationSms,
  sendAuthorizedTwilioSms,
  triggerAutomatedBookingSms,
  getTwilioSmsConfigStatus,
} from '../src/modules/telephony/twilioSms.service.js';

let server;
let rootUrl;

const TEST_BASE = 'https://rundown-manhole-daredevil.ngrok-free.dev';
const TEST_TOKEN = 'test_sms_token_112233';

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

test('1. Template mappings match Twilio trial keys and ACCOUNT_ALERT is disabled by default', () => {
  assert.equal(SMS_TEMPLATE_MAP.BOOKING_CONFIRMED.templateKey, 'sms_order_confirmation');
  assert.equal(SMS_TEMPLATE_MAP.BOOKING_REMINDER.templateKey, 'sms_appointment_reminders');
  assert.equal(SMS_TEMPLATE_MAP.EQUIPMENT_DISPATCH.templateKey, 'sms_delivery_updates');
  assert.equal(SMS_TEMPLATE_MAP.CUSTOMER_SUPPORT.templateKey, 'sms_customer_support');
  assert.equal(SMS_TEMPLATE_MAP.FEEDBACK_REQUEST.templateKey, 'sms_feedback_surveys');
  assert.equal(SMS_TEMPLATE_MAP.ACCOUNT_ALERT.templateKey, 'sms_account_alerts');
  assert.equal(SMS_TEMPLATE_MAP.ACCOUNT_ALERT.enabledInTrial, false);

  const preview = previewSmsMessage({ eventType: 'BOOKING_CONFIRMED', farmerName: 'Ramesh', bookingCode: 'BKG-1' });
  assert.equal(preview.mode, 'TRIAL_TEMPLATE');
  assert.equal(preview.containsBookingDetails, false);
  assert.equal(preview.body, 'sms_order_confirmation');
});

test('2. Honest status mapping never marks queued/accepted as DELIVERED & redacts SIDs', () => {
  assert.equal(mapTwilioStatusToNotificationStatus('queued'), 'QUEUED');
  assert.equal(mapTwilioStatusToNotificationStatus('accepted'), 'QUEUED');
  assert.equal(mapTwilioStatusToNotificationStatus('sending'), 'QUEUED');
  assert.equal(mapTwilioStatusToNotificationStatus('sent'), 'SENT');
  assert.equal(mapTwilioStatusToNotificationStatus('delivered'), 'DELIVERED');
  assert.equal(mapTwilioStatusToNotificationStatus('failed'), 'FAILED');
  assert.equal(mapTwilioStatusToNotificationStatus('undelivered'), 'FAILED');

  const redacted = redactSid('SM1977bccd1234567890abcdef12345678');
  assert.ok(redacted.includes('…'));
  assert.ok(!redacted.includes('1234567890abcdef'));
});

test('3. Consent required, disabled trial template rejected, auto-send off by default', async () => {
  await assert.rejects(
    () => sendAuthorizedTwilioSms({ toPhone: '+919664919302', eventType: 'BOOKING_CONFIRMED', consentConfirmed: false }),
    (err) => err.code === 'CONSENT_REQUIRED'
  );

  const prevMode = process.env.TWILIO_SMS_MODE;
  process.env.TWILIO_SMS_MODE = 'TRIAL_TEMPLATE';
  try {
    await assert.rejects(
      () => sendAuthorizedTwilioSms({ toPhone: '+919664919302', eventType: 'ACCOUNT_ALERT', consentConfirmed: true }),
      (err) => err.code === 'TEMPLATE_DISABLED_IN_TRIAL'
    );
  } finally {
    if (prevMode === undefined) delete process.env.TWILIO_SMS_MODE;
    else process.env.TWILIO_SMS_MODE = prevMode;
  }

  const prevAuto = process.env.TWILIO_SMS_AUTO_SEND;
  delete process.env.TWILIO_SMS_AUTO_SEND;
  try {
    const res = await triggerAutomatedBookingSms({
      eventType: 'BOOKING_CONFIRMED',
      toPhone: '+919664919302',
      bookingId: '00000000-0000-0000-0000-000000000001',
      consentConfirmed: true,
    });
    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'AUTO_SEND_DISABLED');
    assert.equal(getTwilioSmsConfigStatus().autoSendEnabled, false);
  } finally {
    if (prevAuto !== undefined) process.env.TWILIO_SMS_AUTO_SEND = prevAuto;
  }
});

test('4. SMS status webhook enforces Twilio signature & protected SMS routes require auth', async () => {
  // Protected endpoints require JWT
  for (const [method, path] of [
    ['GET', '/api/v1/telephony/sms/status'],
    ['GET', '/api/v1/telephony/sms/history'],
    ['POST', '/api/v1/telephony/sms/send'],
  ]) {
    const r = await fetch(`${rootUrl}${path}`, { method });
    assert.equal(r.status, 401, `Expected 401 on unauthenticated ${method} ${path}`);
  }

  // Webhook enforces X-Twilio-Signature
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevBase = process.env.PUBLIC_BASE_URL;
  process.env.TWILIO_AUTH_TOKEN = TEST_TOKEN;
  process.env.PUBLIC_BASE_URL = TEST_BASE;
  try {
    const unsigned = await fetch(`${rootUrl}/api/webhooks/twilio/sms-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'MessageSid=SM_FAKE&MessageStatus=delivered',
    });
    assert.equal(unsigned.status, 403);

    const url = `${TEST_BASE}/api/webhooks/twilio/sms-status`;
    const params = { MessageSid: 'SM_NONEXISTENT_0000000000000000', MessageStatus: 'sent' };
    const sig = twilio.getExpectedTwilioSignature(TEST_TOKEN, url, params);
    const signed = await fetch(`${rootUrl}/api/webhooks/twilio/sms-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': sig },
      body: new URLSearchParams(params).toString(),
    });
    assert.equal(signed.status, 200);
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = prevBase;
  }
});

test('5. Booking confirmation SMS formats all 7 fields (HI/EN), enforces CONFIRMED status & trial fallback', async () => {
  const sample = {
    id: '00000000-0000-0000-0000-000000000099',
    code: 'BKG-2026-0099',
    status: 'CONFIRMED',
    farmer_id: '00000000-0000-0000-0000-000000000011',
    farmer_name: 'Ramesh Patel',
    farmer_phone: '+919664919302',
    service_name: 'Seed Drill',
    primary_equipment_name: 'Mahindra 575',
    requested_start: '2026-12-21T04:30:00.000Z', // 10:00 AM IST
    standardized_acres: '4.50',
    estimated_amount: '4050',
  };

  const builtHi = buildBookingConfirmationSmsMessages(sample, 'hi');
  assert.ok(builtHi.activeCustomMessage.includes('Ramesh Patel'));
  assert.ok(builtHi.activeCustomMessage.includes('BKG-2026-0099'));
  assert.ok(builtHi.activeCustomMessage.includes('Seed Drill'));
  assert.ok(builtHi.activeCustomMessage.includes('4.50'));
  assert.ok(builtHi.activeCustomMessage.includes('4050'));
  assert.equal(builtHi.isTrialFallback, true);
  assert.equal(builtHi.messageToSend, 'sms_order_confirmation');

  const builtEn = buildBookingConfirmationSmsMessages(sample, 'en');
  assert.ok(builtEn.activeCustomMessage.includes('Ramesh Patel'));
  assert.ok(builtEn.activeCustomMessage.includes('BKG-2026-0099'));
  assert.ok(builtEn.activeCustomMessage.includes('Seed Drill'));
  assert.ok(builtEn.activeCustomMessage.includes('10:00'));
  assert.ok(builtEn.activeCustomMessage.includes('4.50 acres'));
  assert.ok(builtEn.activeCustomMessage.includes('INR 4050'));

  await assert.rejects(
    () => sendBookingConfirmationSms({ booking: { ...sample, status: 'PENDING' }, consentConfirmed: true }),
    (err) => err.code === 'BOOKING_NOT_CONFIRMED'
  );

  const autoRes = await sendBookingConfirmationSms({
    booking: sample,
    consentConfirmed: true,
    isAutoTrigger: true,
  });
  assert.equal(autoRes.skipped, true);
  assert.equal(autoRes.reason, 'AUTO_SEND_DISABLED');

  // Booking SMS routes require JWT auth
  const r1 = await fetch(`${rootUrl}/api/v1/booking/bookings/${sample.id}/sms-preview`);
  const r2 = await fetch(`${rootUrl}/api/v1/booking/bookings/${sample.id}/send-confirmation-sms`, { method: 'POST' });
  assert.equal(r1.status, 401);
  assert.equal(r2.status, 401);
});
