import twilio from 'twilio';
import { prisma } from '../../config/db.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { normalizeIndianPhone } from './exotel.service.js';

/**
 * Supported Twilio Free-Trial SMS template mappings.
 * IMPORTANT: Trial templates are generic predefined strings and do NOT carry
 * live booking-specific details (rates, dates, operator names, or field areas).
 */
export const SMS_TEMPLATE_MAP = Object.freeze({
  BOOKING_CONFIRMED: {
    eventType: 'BOOKING_CONFIRMED',
    templateKey: 'sms_order_confirmation',
    label: 'Booking Confirmation',
    enabledInTrial: true,
    trialDisclaimer:
      'Generic Twilio trial template (sms_order_confirmation). Does NOT include booking date, machine name, or rate.',
    customHindiTemplate: (ctx) =>
      `नमस्ते ${ctx.farmerName || 'किसान भाई'}, आपकी ${ctx.serviceName || 'कृषि उपकरण'} बुकिंग (${ctx.bookingCode || ''}) की पुष्टि हो गई है। - कृषि सेतु`,
  },
  BOOKING_REMINDER: {
    eventType: 'BOOKING_REMINDER',
    templateKey: 'sms_appointment_reminders',
    label: 'Upcoming Booking Reminder',
    enabledInTrial: true,
    trialDisclaimer:
      'Generic Twilio trial template (sms_appointment_reminders). Does NOT include specific slot timing or field details.',
    customHindiTemplate: (ctx) =>
      `नमस्ते ${ctx.farmerName || 'किसान भाई'}, आपकी आगामी ${ctx.serviceName || 'कृषि उपकरण'} बुकिंग (${ctx.bookingCode || ''}) की याद दिलाने हेतु संदेश। - कृषि सेतु`,
  },
  EQUIPMENT_DISPATCH: {
    eventType: 'EQUIPMENT_DISPATCH',
    templateKey: 'sms_delivery_updates',
    label: 'Equipment Dispatch Update',
    enabledInTrial: true,
    trialDisclaimer:
      'Generic Twilio trial template (sms_delivery_updates). Does NOT include tractor code or operator contact.',
    customHindiTemplate: (ctx) =>
      `नमस्ते ${ctx.farmerName || 'किसान भाई'}, आपकी ${ctx.serviceName || 'कृषि उपकरण'} मशीन (${ctx.bookingCode || ''}) आपके खेत के लिए रवाना हो गई है। - कृषि सेतु`,
  },
  CUSTOMER_SUPPORT: {
    eventType: 'CUSTOMER_SUPPORT',
    templateKey: 'sms_customer_support',
    label: 'Customer Support',
    enabledInTrial: true,
    trialDisclaimer:
      'Generic Twilio trial template (sms_customer_support). Use for general follow-up prompts only.',
    customHindiTemplate: (ctx) =>
      `नमस्ते ${ctx.farmerName || 'किसान भाई'}, कृषि सेतु सहायता टीम आपसे संपर्क करना चाहती है। कृपया बुकिंग मैनेजर को कॉल करें।`,
  },
  FEEDBACK_REQUEST: {
    eventType: 'FEEDBACK_REQUEST',
    templateKey: 'sms_feedback_surveys',
    label: 'Feedback Request',
    enabledInTrial: true,
    trialDisclaimer:
      'Generic Twilio trial template (sms_feedback_surveys). General feedback prompt without job details.',
    customHindiTemplate: (ctx) =>
      `नमस्ते ${ctx.farmerName || 'किसान भाई'}, कृषि सेतु की सेवा पर अपना अनुभव साझा करें। धन्यवाद।`,
  },
  ACCOUNT_ALERT: {
    eventType: 'ACCOUNT_ALERT',
    templateKey: 'sms_account_alerts',
    label: 'Account Notification',
    // Disabled by default in trial until wording is reviewed for agricultural rental relevance
    enabledInTrial: false,
    trialDisclaimer:
      'Disabled by default in trial mode: verify provider wording before enabling for farmers.',
    customHindiTemplate: (ctx) =>
      `नमस्ते ${ctx.farmerName || 'किसान भाई'}, आपके कृषि सेतु खाते से संबंधित महत्वपूर्ण सूचना।`,
  },
});

function getSmsCreds() {
  const accountSid = (process.env.TWILIO_SMS_ACCOUNT_SID || process.env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = (process.env.TWILIO_SMS_AUTH_TOKEN || process.env.TWILIO_AUTH_TOKEN || '').trim();
  const fromNumber = (process.env.TWILIO_SMS_FROM || process.env.TWILIO_PHONE_NUMBER || '').trim();
  const messagingServiceSid = (process.env.TWILIO_SMS_MESSAGING_SERVICE_SID || '').trim();
  const mode = String(process.env.TWILIO_SMS_MODE || 'TRIAL_TEMPLATE').toUpperCase() === 'CUSTOM'
    ? 'CUSTOM'
    : 'TRIAL_TEMPLATE';
  const autoSendEnabled = String(process.env.TWILIO_SMS_AUTO_SEND || 'false').toLowerCase() === 'true';
  return { accountSid, authToken, fromNumber, messagingServiceSid, mode, autoSendEnabled };
}

export function redactSid(sid) {
  const s = String(sid || '').trim();
  if (!s) return null;
  return s.length > 10 ? `${s.slice(0, 8)}…${s.slice(-4)}` : `${s.slice(0, 4)}…`;
}

export function mapTwilioStatusToNotificationStatus(twilioStatus) {
  const s = String(twilioStatus || '').toLowerCase();
  if (s === 'delivered' || s === 'read') return 'DELIVERED';
  if (s === 'sent') return 'SENT';
  if (s === 'failed' || s === 'undelivered' || s === 'canceled') return 'FAILED';
  // queued / accepted / sending MUST NEVER be reported as DELIVERED
  return 'QUEUED';
}

export function getTwilioSmsConfigStatus() {
  const { accountSid, authToken, fromNumber, messagingServiceSid, mode, autoSendEnabled } = getSmsCreds();
  const missingVars = [];
  if (!accountSid) missingVars.push('TWILIO_SMS_ACCOUNT_SID (or TWILIO_ACCOUNT_SID)');
  if (!authToken) missingVars.push('TWILIO_SMS_AUTH_TOKEN (or TWILIO_AUTH_TOKEN)');
  if (!fromNumber && !messagingServiceSid) {
    missingVars.push('TWILIO_SMS_FROM (or TWILIO_SMS_MESSAGING_SERVICE_SID)');
  }

  return {
    provider: 'TWILIO_SMS',
    mode,
    isConfigured: missingVars.length === 0,
    hasDedicatedSmsCredentials: Boolean(process.env.TWILIO_SMS_ACCOUNT_SID?.trim()),
    senderConfigured: Boolean(fromNumber || messagingServiceSid),
    senderLabel: messagingServiceSid ? `MessagingService (${redactSid(messagingServiceSid)})` : fromNumber || null,
    autoSendEnabled,
    trialLimitations: {
      verifiedRecipientsOnly: mode === 'TRIAL_TEMPLATE',
      maxTrialMessages: 100,
      predefinedTemplatesOnly: mode === 'TRIAL_TEMPLATE',
      note:
        mode === 'TRIAL_TEMPLATE'
          ? 'Trial SMS mode sends generic predefined template keys only; booking-specific details are not included.'
          : 'Custom message mode enabled.',
    },
    templates: Object.values(SMS_TEMPLATE_MAP).map((t) => ({
      eventType: t.eventType,
      templateKey: t.templateKey,
      label: t.label,
      enabledInTrial: t.enabledInTrial,
      disclaimer: t.trialDisclaimer,
    })),
    missingVars,
  };
}

export function previewSmsMessage({ eventType, farmerName, serviceName, bookingCode }) {
  const tpl = SMS_TEMPLATE_MAP[String(eventType || '').toUpperCase()];
  if (!tpl) {
    const err = new Error(`Unsupported SMS notification type: ${eventType}`);
    err.statusCode = 400;
    err.code = 'INVALID_TEMPLATE';
    throw err;
  }
  const { mode } = getSmsCreds();
  if (mode === 'TRIAL_TEMPLATE') {
    return {
      mode,
      eventType: tpl.eventType,
      templateKey: tpl.templateKey,
      enabled: tpl.enabledInTrial,
      body: tpl.templateKey,
      disclaimer: tpl.trialDisclaimer,
      containsBookingDetails: false,
    };
  }
  return {
    mode,
    eventType: tpl.eventType,
    templateKey: tpl.templateKey,
    enabled: true,
    body: tpl.customHindiTemplate({ farmerName, serviceName, bookingCode }),
    disclaimer: 'Custom SMS message mode active.',
    containsBookingDetails: true,
  };
}

/**
 * Sends a manager-authorized SMS using the Twilio SDK and records it honestly in `Notification`.
 * Never marks a message DELIVERED simply because Twilio accepted the request.
 */
export async function sendAuthorizedTwilioSms({
  toPhone,
  eventType,
  farmerId = null,
  farmerName = null,
  bookingId = null,
  bookingCode = null,
  inquiryId = null,
  serviceName = null,
  consentConfirmed = false,
  dedupeKey = null,
  customBody = null,
  language = null,
  user = null,
}) {
  if (!consentConfirmed) {
    const err = new Error('Farmer consent confirmation is required before sending an SMS.');
    err.statusCode = 400;
    err.code = 'CONSENT_REQUIRED';
    throw err;
  }

  const tpl = SMS_TEMPLATE_MAP[String(eventType || '').toUpperCase()];
  if (!tpl) {
    const err = new Error(`Invalid SMS notification type: ${eventType}`);
    err.statusCode = 400;
    err.code = 'INVALID_TEMPLATE';
    throw err;
  }

  const { accountSid, authToken, fromNumber, messagingServiceSid, mode } = getSmsCreds();
  if (mode === 'TRIAL_TEMPLATE' && !tpl.enabledInTrial) {
    const err = new Error(`Template ${tpl.templateKey} is disabled in trial mode pending wording verification.`);
    err.statusCode = 400;
    err.code = 'TEMPLATE_DISABLED_IN_TRIAL';
    throw err;
  }

  const phone = normalizeIndianPhone(toPhone);
  if (!phone.normalized10 || phone.normalized10.length !== 10) {
    const err = new Error('Valid 10-digit Indian mobile number is required.');
    err.statusCode = 400;
    err.code = 'INVALID_PHONE';
    throw err;
  }

  if (!accountSid || !authToken) {
    const err = new Error('Twilio SMS credentials are not configured on the server.');
    err.statusCode = 503;
    err.code = 'TWILIO_SMS_NOT_CONFIGURED';
    throw err;
  }
  if (!fromNumber && !messagingServiceSid) {
    const err = new Error('Configure TWILIO_SMS_FROM or TWILIO_SMS_MESSAGING_SERVICE_SID before sending SMS.');
    err.statusCode = 503;
    err.code = 'TWILIO_SMS_SENDER_MISSING';
    throw err;
  }

  // Deduplication check (prevents duplicate sends on repeated clicks or status updates)
  const dateBucket = new Date().toISOString().slice(0, 10);
  const finalDedupeKey =
    dedupeKey || `twilio-sms:${tpl.eventType}:${bookingId || inquiryId || phone.normalized10}:${dateBucket}`;

  const existing = await prisma.notification.findUnique({ where: { dedupeKey: finalDedupeKey } });
  if (existing && existing.status !== 'FAILED') {
    return {
      deduplicated: true,
      notification: formatSmsNotificationRow(existing),
    };
  }

  const preview = previewSmsMessage({ eventType: tpl.eventType, farmerName, serviceName, bookingCode });
  const finalBody = mode === 'CUSTOM' && customBody ? String(customBody) : preview.body;
  const contentSidEnvKey = `TWILIO_SMS_CONTENT_SID_${tpl.eventType}`;
  const contentSid = (process.env[contentSidEnvKey] || '').trim();

  const createPayload = { to: phone.e164 };
  if (messagingServiceSid) {
    createPayload.messagingServiceSid = messagingServiceSid;
  } else {
    createPayload.from = fromNumber;
  }
  if (contentSid) {
    createPayload.contentSid = contentSid;
  } else {
    createPayload.body = finalBody;
  }

  const statusCallbackBase = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (statusCallbackBase) {
    createPayload.statusCallback = `${statusCallbackBase}/api/webhooks/twilio/sms-status`;
  }

  const client = twilio(accountSid, authToken);
  let providerStatus = 'failed';
  let providerMessageId = null;
  let errorCode = null;
  let errorMessage = null;

  try {
    const msg = await client.messages.create(createPayload);
    providerStatus = String(msg.status || 'queued').toLowerCase();
    providerMessageId = msg.sid || null;
    errorCode = msg.errorCode || null;
    errorMessage = msg.errorMessage || null;
  } catch (err) {
    errorCode = err.code || err.status || 'TWILIO_API_ERROR';
    errorMessage = err.message || 'Failed to submit SMS to Twilio';
    providerStatus = 'failed';
  }

  const dbStatus = mapTwilioStatusToNotificationStatus(providerStatus);
  const metadata = {
    templateKey: tpl.templateKey,
    mode,
    trialTemplateMode: mode === 'TRIAL_TEMPLATE',
    bookingSpecificContent: preview.containsBookingDetails,
    twilioStatus: providerStatus,
    providerErrorCode: errorCode,
    bookingId: bookingId || null,
    bookingCode: bookingCode || null,
    inquiryId: inquiryId || null,
    farmerId: farmerId || null,
    consentConfirmed: true,
    consentAt: new Date().toISOString(),
  };

  let saved;
  if (existing && existing.status === 'FAILED') {
    saved = await prisma.notification.update({
      where: { id: existing.id },
      data: {
        status: dbStatus,
        providerMessageId,
        errorMessage,
        lastError: errorMessage,
        retryCount: { increment: 1 },
        metadata,
        sentAt: dbStatus !== 'FAILED' ? new Date() : existing.sentAt,
      },
    });
  } else {
    saved = await prisma.notification.create({
      data: {
        code: generateBusinessCode('NTF'),
        eventType: tpl.eventType,
        channel: 'SMS',
        language: language || (mode === 'CUSTOM' ? 'hi' : 'en'),
        recipientType: 'FARMER',
        recipientId: farmerId || null,
        recipientName: farmerName || null,
        recipientAddress: phone.e164,
        subject: tpl.label,
        message: finalBody,
        status: dbStatus,
        providerName: 'TWILIO_SMS',
        providerMessageId,
        errorMessage,
        lastError: errorMessage,
        triggerModule: 'telephony-twilio-sms',
        sourceEntityType: bookingId ? 'Booking' : inquiryId ? 'Inquiry' : 'Farmer',
        sourceEntityId: bookingId || inquiryId || farmerId || null,
        dedupeKey: finalDedupeKey,
        metadata,
        sentAt: dbStatus !== 'FAILED' ? new Date() : null,
        createdById: user?.id || null,
      },
    });
  }

  return {
    deduplicated: false,
    accepted: dbStatus !== 'FAILED',
    twilioStatus: providerStatus,
    errorCode,
    errorMessage,
    notification: formatSmsNotificationRow(saved),
  };
}

/**
 * Queries Twilio REST API for real delivery status (never fakes DELIVERED).
 */
export async function refreshSmsDeliveryStatus(notificationId) {
  const row = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!row || row.channel !== 'SMS') {
    const err = new Error('SMS notification record not found');
    err.statusCode = 404;
    throw err;
  }
  if (!row.providerMessageId) {
    return formatSmsNotificationRow(row);
  }

  const { accountSid, authToken } = getSmsCreds();
  if (!accountSid || !authToken) {
    const err = new Error('Twilio SMS credentials are missing');
    err.statusCode = 503;
    throw err;
  }

  const client = twilio(accountSid, authToken);
  const msg = await client.messages(row.providerMessageId).fetch();
  const twilioStatus = String(msg.status || 'unknown').toLowerCase();
  const dbStatus = mapTwilioStatusToNotificationStatus(twilioStatus);

  const updated = await prisma.notification.update({
    where: { id: row.id },
    data: {
      status: dbStatus,
      errorMessage: msg.errorMessage || row.errorMessage,
      lastError: msg.errorMessage || row.lastError,
      deliveredAt: dbStatus === 'DELIVERED' ? new Date() : row.deliveredAt,
      metadata: {
        ...(row.metadata && typeof row.metadata === 'object' ? row.metadata : {}),
        twilioStatus,
        providerErrorCode: msg.errorCode || null,
        lastStatusCheckedAt: new Date().toISOString(),
      },
    },
  });

  return formatSmsNotificationRow(updated);
}

/**
 * Handles signed Twilio SMS status callback webhooks.
 */
export async function handleTwilioSmsStatusCallback(body = {}) {
  const sid = String(body.MessageSid || body.SmsSid || '').trim();
  const status = String(body.MessageStatus || body.SmsStatus || '').trim().toLowerCase();
  if (!sid) return { updated: false };

  const existing = await prisma.notification.findFirst({
    where: { providerMessageId: sid, channel: 'SMS' },
  });
  if (!existing) return { updated: false, sid };

  const dbStatus = mapTwilioStatusToNotificationStatus(status);
  await prisma.notification.update({
    where: { id: existing.id },
    data: {
      status: dbStatus,
      errorMessage: body.ErrorMessage || existing.errorMessage,
      lastError: body.ErrorCode ? `Twilio error ${body.ErrorCode}` : existing.lastError,
      deliveredAt: dbStatus === 'DELIVERED' ? new Date() : existing.deliveredAt,
      metadata: {
        ...(existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}),
        twilioStatus: status,
        providerErrorCode: body.ErrorCode || null,
        lastWebhookAt: new Date().toISOString(),
      },
    },
  });

  return { updated: true, sid, status: dbStatus };
}

export function formatSmsNotificationRow(row) {
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  return {
    id: row.id,
    code: row.code,
    eventType: row.eventType,
    channel: row.channel,
    recipientName: row.recipientName,
    recipientAddress: row.recipientAddress,
    subject: row.subject,
    message: row.message,
    status: row.status,
    twilioStatus: meta.twilioStatus || 'unknown',
    providerName: row.providerName,
    providerMessageIdRedacted: redactSid(row.providerMessageId),
    trialTemplateMode: Boolean(meta.trialTemplateMode),
    bookingId: meta.bookingId || null,
    bookingCode: meta.bookingCode || null,
    inquiryId: meta.inquiryId || null,
    farmerId: meta.farmerId || row.recipientId || null,
    errorCode: meta.providerErrorCode || null,
    errorMessage: row.errorMessage || row.lastError || null,
    sentAt: row.sentAt,
    deliveredAt: row.deliveredAt,
    createdAt: row.createdAt,
  };
}

export async function listSmsHistory({ limit = 50, status = null } = {}) {
  const safeLimit = Math.min(Math.max(parseInt(String(limit), 10) || 50, 1), 200);
  const where = { channel: 'SMS' };
  if (status && ['QUEUED', 'SIMULATED', 'SENT', 'DELIVERED', 'FAILED'].includes(String(status).toUpperCase())) {
    where.status = String(status).toUpperCase();
  }
  const rows = await prisma.notification.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: safeLimit,
  });
  return rows.map(formatSmsNotificationRow);
}

/**
 * Optional automated booking SMS trigger — DISABLED BY DEFAULT.
 * Requires TWILIO_SMS_AUTO_SEND=true and verified consent.
 */
export async function triggerAutomatedBookingSms({
  eventType,
  toPhone,
  farmerId,
  farmerName,
  bookingId,
  bookingCode,
  serviceName,
  consentConfirmed = false,
}) {
  const { autoSendEnabled } = getSmsCreds();
  if (!autoSendEnabled) {
    return { skipped: true, reason: 'AUTO_SEND_DISABLED' };
  }
  if (!consentConfirmed) {
    return { skipped: true, reason: 'CONSENT_REQUIRED' };
  }
  return sendAuthorizedTwilioSms({
    toPhone,
    eventType,
    farmerId,
    farmerName,
    bookingId,
    bookingCode,
    serviceName,
    consentConfirmed: true,
    dedupeKey: `auto-sms:${eventType}:${bookingId}`,
  });
}

/**
 * Formats the exact 7-field booking confirmation SMS in Hindi and English
 * plus the explicit Twilio trial fallback (`sms_order_confirmation`).
 */
export function buildBookingConfirmationSmsMessages(booking, language = 'hi') {
  const lang = language === 'en' ? 'en' : 'hi';
  const start = booking.requested_start ? new Date(booking.requested_start) : null;
  const dateIST = start
    ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).format(start)
    : 'TBD';
  const timeIST = start
    ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }).format(start)
    : 'TBD';

  const farmerName = booking.farmer_name || (lang === 'hi' ? 'किसान भाई' : 'Farmer');
  const bookingCode = booking.code || '';
  const equipmentName = [booking.service_name, booking.primary_equipment_name].filter(Boolean).join(' - ') || booking.service_name || 'Equipment';
  const areaAcres = booking.standardized_acres != null ? Number(booking.standardized_acres).toFixed(2) : '—';
  const estAmount = booking.estimated_amount != null ? Number(booking.estimated_amount).toFixed(0) : '—';

  const hi =
    `नमस्ते ${farmerName}, आपकी बुकिंग (${bookingCode}) पक्की हो गई है। ` +
    `उपकरण: ${equipmentName}, तारीख: ${dateIST}, समय: ${timeIST}, ` +
    `खेत: ${areaAcres} एकड़, अनुमानित किराया: ₹${estAmount}। - कृषि सेतु`;

  const en =
    `Hello ${farmerName}, your booking (${bookingCode}) is confirmed. ` +
    `Equipment: ${equipmentName}, Date: ${dateIST}, Time: ${timeIST}, ` +
    `Field: ${areaAcres} acres, Est. Charges: INR ${estAmount}. - KrishiSetu`;

  const { mode } = getSmsCreds();
  return {
    mode,
    language: lang,
    bookingId: booking.id,
    bookingCode,
    farmerName,
    recipientPhone: booking.farmer_phone || null,
    equipmentName,
    dateIST,
    timeIST,
    areaAcres,
    estimatedAmount: estAmount,
    customMessages: { hi, en },
    activeCustomMessage: lang === 'en' ? en : hi,
    trialTemplateKey: 'sms_order_confirmation',
    isTrialFallback: mode === 'TRIAL_TEMPLATE',
    messageToSend: mode === 'CUSTOM' ? (lang === 'en' ? en : hi) : 'sms_order_confirmation',
    disclaimer:
      mode === 'TRIAL_TEMPLATE'
        ? 'Twilio Free Trial Mode: custom booking-specific SMS bodies are unavailable. Sending generic fallback template (sms_order_confirmation).'
        : 'Custom SMS Mode: sending full booking confirmation details.',
  };
}

/**
 * Sends a booking confirmation SMS for an already-confirmed booking.
 * Deduplicated per booking (`booking-confirm-sms:${booking.id}`).
 * Never throws inside automated post-commit hooks unless caller requests it.
 */
export async function sendBookingConfirmationSms({
  booking,
  consentConfirmed = false,
  language = 'hi',
  user = null,
  isAutoTrigger = false,
}) {
  if (!booking || !['CONFIRMED', 'ALLOCATED', 'IN_PROGRESS'].includes(String(booking.status || '').toUpperCase())) {
    const err = new Error('Booking confirmation SMS can only be sent for confirmed bookings.');
    err.statusCode = 400;
    err.code = 'BOOKING_NOT_CONFIRMED';
    throw err;
  }

  const { autoSendEnabled } = getSmsCreds();
  if (isAutoTrigger && !autoSendEnabled) {
    return { skipped: true, reason: 'AUTO_SEND_DISABLED' };
  }

  const built = buildBookingConfirmationSmsMessages(booking, language);
  return sendAuthorizedTwilioSms({
    toPhone: booking.farmer_phone,
    eventType: 'BOOKING_CONFIRMED',
    farmerId: booking.farmer_id || null,
    farmerName: built.farmerName,
    bookingId: booking.id,
    bookingCode: booking.code,
    serviceName: built.equipmentName,
    consentConfirmed,
    dedupeKey: `booking-confirm-sms:${booking.id}`,
    customBody: built.activeCustomMessage,
    language: built.language,
    user,
  });
}
