import { sendNotification } from '../notifications/notifications.service.js';
import { sendText } from './whatsapp.client.js';
import { getFarmerWhatsAppPrefs } from './whatsapp.repository.js';

function formatIstDateTime(val) {
  if (!val) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatBillingUnitLabel(unit, lang) {
  const u = String(unit || '').toUpperCase();
  if (u === 'PER_HOUR' || u === 'HOUR') return lang === 'hi' ? 'घंटा' : 'hour';
  if (u === 'PER_DAY' || u === 'DAY') return lang === 'hi' ? 'दिन' : 'day';
  return lang === 'hi' ? 'एकड़' : 'acre';
}

function formatQtyLabel(qty, unit, lang) {
  if (qty == null || qty === '') return '—';
  const n = Number(qty);
  const val = Number.isFinite(n) ? Number(n.toFixed(2)) : qty;
  const u = String(unit || '').toUpperCase();
  if (u === 'PER_DAY' || u === 'DAY') return `${val} ${lang === 'hi' ? 'दिन' : 'day(s)'}`;
  if (u === 'PER_HOUR' || u === 'HOUR') return `${val} ${lang === 'hi' ? 'घंटे' : 'hr(s)'}`;
  return `${val} ${lang === 'hi' ? 'एकड़' : 'acres'}`;
}

function formatMoney(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Builds a complete, easy-to-read booking confirmation message in English or Hindi.
 */
export function buildConfirmedBookingAlertText(details, lang = 'en') {
  const hi = lang === 'hi';
  const startLabel = formatIstDateTime(details.scheduledStart);
  const endLabel = formatIstDateTime(details.scheduledEnd);
  const unitLabel = formatBillingUnitLabel(details.billingUnit, lang);
  const qtyLabel = formatQtyLabel(details.quantity, details.billingUnit, lang);
  const rateText =
    details.appliedRate != null ? `₹${Number(details.appliedRate).toLocaleString('en-IN')} / ${unitLabel}` : '—';
  const estAmountText = formatMoney(details.estimatedAmount);

  const areaExtra =
    details.originalArea != null &&
    details.originalUnit &&
    String(details.originalUnit).toUpperCase() !== 'ACRE'
      ? ` (${Number(details.originalArea)} ${details.originalUnit})`
      : '';

  const locationParts = [details.villageName, details.district].filter(Boolean).join(', ');
  const equipmentLabels = (details.equipmentList || []).filter(Boolean);
  const operatorLabels = (details.operatorList || []).filter(Boolean);

  const lines = [
    hi
      ? '✅ *बुकिंग की पुष्टि हो गई — धरती एग्री रेंटल्स!*'
      : '✅ *Booking Confirmed — Dharti Agri Rentals!*',
    '━━━━━━━━━━━━━━━━━━━━',
    `*${hi ? 'बुकिंग आईडी' : 'Booking ID'}:* ${details.bookingCode || '—'}`,
    details.inquiryCode ? `*${hi ? 'संदर्भ संख्या' : 'Inquiry Ref'}:* ${details.inquiryCode}` : null,
    `*${hi ? 'स्थिति' : 'Status'}:* CONFIRMED`,
    '',
    `*${hi ? 'किसान' : 'Farmer'}:* ${details.farmerName || '—'}${details.phone ? ` (${details.phone})` : ''}`,
    locationParts ? `*${hi ? 'गाँव / जिला' : 'Village / District'}:* ${locationParts}` : null,
    details.fieldName ? `*${hi ? 'खेत' : 'Field'}:* ${details.fieldName}${areaExtra}` : null,
    details.cropType ? `*${hi ? 'फसल' : 'Crop'}:* ${details.cropType}` : null,
    '',
    `*${hi ? 'सेवा' : 'Service'}:* ${details.serviceName || '—'}`,
    `*${hi ? 'मात्रा / क्षेत्रफल' : 'Quantity / Area'}:* ${qtyLabel}`,
    `*${hi ? 'दर' : 'Applied Rate'}:* ${rateText}`,
    estAmountText ? `*${hi ? 'अनुमानित किराया' : 'Estimated Total'}:* ${estAmountText}` : null,
    `*${hi ? 'ऑपरेटर शामिल' : 'Operator Included'}:* ${details.includesOperator ? (hi ? 'हाँ' : 'Yes') : (hi ? 'नहीं' : 'No')}`,
    `*${hi ? 'डीज़ल शामिल' : 'Diesel Included'}:* ${details.includesFuel ? (hi ? 'हाँ' : 'Yes') : (hi ? 'नहीं' : 'No')}`,
    equipmentLabels.length > 0
      ? `*${hi ? 'आवंटित मशीन' : 'Assigned Machine'}:* ${equipmentLabels.join(', ')}`
      : null,
    operatorLabels.length > 0
      ? `*${hi ? 'ऑपरेटर' : 'Assigned Operator'}:* ${operatorLabels.join(', ')}`
      : null,
    '',
    startLabel ? `*${hi ? 'शुरू होने का समय' : 'Scheduled Start'}:* ${startLabel}` : null,
    endLabel ? `*${hi ? 'समाप्त होने का समय' : 'Scheduled End'}:* ${endLabel}` : null,
    details.confirmedBy ? `*${hi ? 'पुष्टि की गई' : 'Confirmed By'}:* ${details.confirmedBy}` : null,
    details.notes ? `*${hi ? 'नोट' : 'Notes'}:* ${details.notes}` : null,
    '━━━━━━━━━━━━━━━━━━━━',
    hi
      ? 'अंतिम बिल खेत पर सत्यापित वास्तविक कार्य/क्षेत्रफल के अनुसार बनेगा। किसी भी समय स्थिति जानने के लिए "STATUS" भेजें। धन्यवाद!'
      : 'Final billing is based on verified actual hours/acreage completed in the field. Reply "STATUS" anytime to check updates. Thank you!',
  ];

  return lines.filter((l) => l !== null).join('\n');
}

/**
 * Sends a detailed booking confirmation alert to the farmer on BOTH:
 * 1) Live WhatsApp (Baileys / Meta Cloud API using persisted @lid-safe reply JID & preferred language)
 * 2) Farmer Portal IN_APP notification (recipientType: 'FARMER', recipientId: farmerId)
 *
 * Non-blocking: never fails the booking confirmation if WhatsApp is temporarily disconnected.
 */
export async function sendFarmerBookingConfirmedAlert(details, { req = null, createdById = null } = {}) {
  const phone = details.phone || '';
  const prefs = phone ? await getFarmerWhatsAppPrefs(phone).catch(() => ({ language: 'en', replyToJid: null })) : { language: 'en', replyToJid: null };
  const lang = details.language || prefs.language || 'en';
  const alertText = buildConfirmedBookingAlertText(details, lang);

  let whatsappRes = { ok: false, reason: 'NO_PHONE' };
  if (phone) {
    whatsappRes = await sendText(phone, alertText, { replyToJid: prefs.replyToJid || undefined }).catch((err) => ({
      ok: false,
      reason: err?.message || 'SEND_ERROR',
    }));
  }

  let farmerNotification = null;
  if (details.farmerId) {
    farmerNotification = await sendNotification({
      req,
      data: {
        eventType: 'BOOKING_CONFIRMED_FARMER',
        channel: 'IN_APP',
        language: lang,
        recipientType: 'FARMER',
        recipientId: String(details.farmerId),
        recipientName: details.farmerName || 'Farmer',
        recipientAddress: phone || null,
        subject: `Booking Confirmed: ${details.bookingCode}`,
        message: alertText.replace(/\*/g, '').replace(/━+/g, '').trim(),
        triggerModule: 'WHATSAPP_BOT',
        sourceEntityType: 'Booking',
        sourceEntityId: details.bookingId || null,
        dedupeKey: details.bookingCode ? `farmer-bkg-confirmed:${details.bookingCode}` : null,
        createdById,
      },
    }).catch((err) => {
      console.warn('[booking-confirm-alert] Farmer in-app notification error:', err.message);
      return null;
    });
  }

  return {
    whatsappNotified: Boolean(whatsappRes?.ok && !whatsappRes?.dryRun),
    whatsappReason: whatsappRes?.ok ? null : whatsappRes?.reason || 'FAILED',
    farmerInAppNotified: Boolean(farmerNotification),
    language: lang,
    alertText,
  };
}
