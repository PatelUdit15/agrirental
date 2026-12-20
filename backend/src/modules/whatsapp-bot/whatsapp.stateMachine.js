import { sendNotification } from '../notifications/notifications.service.js';
import { downloadMedia, sendButtons, sendList, sendText } from './whatsapp.client.js';
import { transcribeVoiceNote } from './whatsapp.voice.js';
import {
  claimMessageId,
  createWhatsAppPendingBookingAndInquiry,
  findFarmerByPhone,
  findVillageByText,
  getConversionFactor,
  getLatestInquiryByPhone,
  getSession,
  listActiveServices,
  listActiveVillages,
  saveSession,
} from './whatsapp.repository.js';

const CANCEL_WORDS = new Set(['cancel', 'stop', 'exit', 'quit', 'रद्द', 'बंद']);
const MENU_WORDS = new Set(['hi', 'hello', 'hey', 'menu', 'start', 'book', 'booking', 'namaste', 'नमस्ते', 'शुरू', 'बुक']);
const STATUS_WORDS = new Set(['status', 'track', 'my booking', 'स्थिति', 'स्टेटस']);
const LANG_WORDS = new Set(['lang', 'language', 'भाषा']);

function t(lang, en, hi) {
  return lang === 'hi' ? hi : en;
}

function formatRateLabel(service, lang) {
  if (!service?.is_rate_configured || service.standard_rate == null) {
    return t(lang, 'Rate confirmed by office', 'दर कार्यालय बताएगा');
  }
  const unitMap = {
    PER_HOUR: t(lang, 'hr', 'घंटा'),
    PER_ACRE: t(lang, 'acre', 'एकड़'),
    PER_DAY: t(lang, 'day', 'दिन'),
  };
  return `₹${Number(service.standard_rate)}/${unitMap[service.billing_unit] || service.billing_unit}`;
}

function formatIstDate(isoOrDate) {
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate || '');
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function parseAreaInput(rawText) {
  const text = String(rawText || '').trim().toLowerCase();
  const numMatch = text.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;
  const value = Number(numMatch[1]);
  if (!Number.isFinite(value) || value <= 0) return null;

  let unit = 'ACRE';
  if (text.includes('bigha') || text.includes('बीघा') || text.includes('biga')) {
    unit = 'BIGHA';
  } else if (text.includes('hectare') || text.includes('हेक्टेयर') || text.includes('ha')) {
    unit = 'HECTARE';
  } else if (text.includes('day') || text.includes('दिन')) {
    unit = 'DAY';
  } else if (text.includes('hr') || text.includes('hour') || text.includes('घंट')) {
    unit = 'HOUR';
  }

  return { value, unit, raw: rawText.trim() };
}

function parseDateInput(rawText) {
  const text = String(rawText || '').trim().toLowerCase();
  const now = new Date();
  // Use IST date base
  const istNowStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const [y, m, d] = istNowStr.split('-').map(Number);

  if (text === 'date_today' || text === 'today' || text === 'आज') {
    return new Date(Date.UTC(y, m - 1, d, 3, 30, 0)); // 09:00 IST
  }
  if (text === 'date_tomorrow' || text === 'tomorrow' || text === 'कल') {
    return new Date(Date.UTC(y, m - 1, d + 1, 3, 30, 0));
  }

  // YYYY-MM-DD
  const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const dt = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 3, 30, 0));
    if (!Number.isNaN(dt.getTime())) return dt;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const dt = new Date(Date.UTC(Number(dmyMatch[3]), Number(dmyMatch[2]) - 1, Number(dmyMatch[1]), 3, 30, 0));
    if (!Number.isNaN(dt.getTime())) return dt;
  }

  return null;
}

function extractVoiceHints(transcript, services) {
  const lower = String(transcript || '').toLowerCase();
  const hints = {};

  for (const svc of services) {
    const nameLower = svc.name.toLowerCase();
    if (
      lower.includes(nameLower) ||
      (svc.code.includes('ROTAVATOR') && (lower.includes('rotavator') || lower.includes('रोटावेटर'))) ||
      (svc.code.includes('SEED-DRILL') && (lower.includes('seed drill') || lower.includes('सीड ड्रिल') || lower.includes('बुवाई'))) ||
      (svc.code.includes('HARVESTER') && (lower.includes('harvester') || lower.includes('हार्वेस्टर') || lower.includes('कटाई'))) ||
      (svc.code.includes('STRAW') && (lower.includes('straw') || lower.includes('भूसा'))) ||
      (svc.code.includes('SMALL-TOOL') && (lower.includes('sprayer') || lower.includes('pump') || lower.includes('स्प्रेयर') || lower.includes('पंप'))) ||
      (svc.code.includes('THRESHER') && (lower.includes('thresher') || lower.includes('थ्रेशर')))
    ) {
      hints.service = svc;
      break;
    }
  }

  const parsedArea = parseAreaInput(lower);
  if (parsedArea) hints.area = parsedArea;

  if (lower.includes('soybean') || lower.includes('सोयाबीन')) hints.crop = 'Soybean';
  else if (lower.includes('wheat') || lower.includes('गेहूं') || lower.includes('गेहूँ')) hints.crop = 'Wheat';

  if (lower.includes('tomorrow') || lower.includes('कल')) hints.date = parseDateInput('tomorrow');
  else if (lower.includes('today') || lower.includes('आज')) hints.date = parseDateInput('today');

  return hints;
}

function makeSender(phone, replyToJid, dryRun, outbox, menuState) {
  const sendOpts = { dryRun, replyToJid };
  const capture = async (kind, fn) => {
    const res = await fn();
    outbox.push({ kind, ...res });
    return res;
  };
  return {
    text: (body) => capture('text', () => sendText(phone, body, sendOpts)),
    buttons: (body, buttons) => {
      const map = {};
      (buttons || []).slice(0, 10).forEach((b, i) => {
        map[String(i + 1)] = b.id;
      });
      menuState.latestMap = map;
      return capture('buttons', () => sendButtons(phone, body, buttons, sendOpts));
    },
    list: (body, btnLabel, sections) => {
      const map = {};
      let idx = 1;
      for (const sec of sections || []) {
        for (const row of (sec.rows || []).slice(0, 10)) {
          map[String(idx)] = row.id;
          idx += 1;
        }
      }
      menuState.latestMap = map;
      return capture('list', () => sendList(phone, body, btnLabel, sections, sendOpts));
    },
  };
}

async function promptLanguageAndWelcome(sender, farmer, profileName) {
  const greetingName = farmer?.full_name || profileName || '';
  const body = farmer
    ? `Welcome back to Dharti Agri Rentals, ${greetingName} (${farmer.village_name || 'Indore'})!\n\nधरती एग्री रेंटल्स में आपका स्वागत है। कृपया अपनी भाषा चुनें:`
    : `Welcome to Dharti Agri Rentals${greetingName ? `, ${greetingName}` : ''}!\n\nधरती एग्री रेंटल्स में आपका स्वागत है। बुकिंग अनुरोध के लिए कृपया भाषा चुनें:`;

  await sender.buttons(body, [
    { id: 'lang_en', title: 'English' },
    { id: 'lang_hi', title: 'हिंदी' },
    { id: 'action_status', title: 'Check Status' },
  ]);
}

async function promptVillageSelection(sender, lang) {
  const villages = await listActiveVillages(10);
  if (villages.length === 0) {
    await sender.text(
      t(lang, 'Please type your village name:', 'कृपया अपने गाँव का नाम लिखें:')
    );
    return;
  }
  await sender.list(
    t(
      lang,
      'Select your village from the list (or type the village name):',
      'सूची से अपना गाँव चुनें (या गाँव का नाम लिखें):'
    ),
    t(lang, 'Select Village', 'गाँव चुनें'),
    [
      {
        title: t(lang, 'Active Villages', 'सक्रिय गाँव'),
        rows: villages.map((v) => ({
          id: `vil_${v.id}`,
          title: v.name,
          description: v.district,
        })),
      },
    ]
  );
}

async function promptServiceSelection(sender, lang) {
  const services = await listActiveServices();
  if (services.length === 0) {
    await sender.text(
      t(
        lang,
        'No active rental services found right now. Please contact Dharti office.',
        'अभी कोई सक्रिय किराया सेवा उपलब्ध नहीं है। कृपया कार्यालय से संपर्क करें।'
      )
    );
    return;
  }
  await sender.list(
    t(
      lang,
      'Which equipment / service do you want to book?',
      'आप कौन सी मशीन / सेवा बुक करना चाहते हैं?'
    ),
    t(lang, 'View Services', 'सेवाएँ देखें'),
    [
      {
        title: t(lang, 'Rental Services', 'किराया सेवाएँ'),
        rows: services.map((s) => ({
          id: `svc_${s.id}`,
          title: s.name,
          description: formatRateLabel(s, lang),
        })),
      },
    ]
  );
}

async function promptCropSelection(sender, lang) {
  await sender.buttons(
    t(lang, 'Select the crop for this booking:', 'कृपया अपनी फसल चुनें:'),
    [
      { id: 'crop_Soybean', title: t(lang, 'Soybean', 'सोयाबीन') },
      { id: 'crop_Wheat', title: t(lang, 'Wheat', 'गेहूं') },
      { id: 'crop_Other', title: t(lang, 'Other Crop', 'अन्य फसल') },
    ]
  );
}

async function promptAreaInput(sender, lang, service, district) {
  const isHourly = service?.billing_unit === 'PER_HOUR';
  const isDaily = service?.billing_unit === 'PER_DAY';
  if (isDaily) {
    await sender.text(
      t(
        lang,
        `How many days do you need ${service.name}? (Example: "2 days")`,
        `आपको ${service.name} कितने दिनों के लिए चाहिए? (उदाहरण: "2 days")`
      )
    );
    return;
  }
  if (isHourly) {
    await sender.text(
      t(
        lang,
        `Enter your field size (e.g., "12 bigha" or "3 acres") — we convert using ${district || 'Indore'} district factor:`,
        `कृपया अपने खेत का क्षेत्रफल लिखें (जैसे "12 bigha" या "3 acres") — ${district || 'Indore'} जिले के अनुसार गणना होगी:`
      )
    );
    return;
  }
  await sender.text(
    t(
      lang,
      `Enter field area in Acres or Bigha (e.g., "3.5 acres" or "12 bigha"):`,
      `कृपया खेत का क्षेत्रफल एकड़ या बीघा में लिखें (जैसे "3.5 acres" या "12 bigha"):`
    )
  );
}

async function promptDateSelection(sender, lang) {
  await sender.buttons(
    t(
      lang,
      'When do you need the machine? (Or type a date like 25/12/2026)',
      'आपको मशीन कब चाहिए? (या तारीख लिखें जैसे 25/12/2026)'
    ),
    [
      { id: 'date_today', title: t(lang, 'Today', 'आज') },
      { id: 'date_tomorrow', title: t(lang, 'Tomorrow', 'कल') },
    ]
  );
}

async function promptConfirmation(sender, lang, draft) {
  const areaLine =
    draft.originalAreaText && draft.standardizedAcres != null
      ? `${draft.originalAreaText} (≈ ${draft.standardizedAcres} acres)`
      : draft.estimatedQuantity != null
      ? `${draft.estimatedQuantity}`
      : '—';

  const summary = [
    t(lang, '*Please Confirm Your Booking Request*', '*कृपया अपने बुकिंग अनुरोध की पुष्टि करें*'),
    `${t(lang, 'Farmer', 'किसान')}: ${draft.callerName || '—'}`,
    `${t(lang, 'Village', 'गाँव')}: ${draft.villageName || '—'}${draft.villageDistrict ? ` (${draft.villageDistrict})` : ''}`,
    `${t(lang, 'Service', 'सेवा')}: ${draft.serviceName || '—'}`,
    `${t(lang, 'Rate', 'दर')}: ${draft.rateLabel || '—'}`,
    `${t(lang, 'Crop', 'फसल')}: ${draft.cropType || '—'}`,
    `${t(lang, 'Area / Qty', 'क्षेत्रफल / मात्रा')}: ${areaLine}`,
    `${t(lang, 'Preferred Date', 'पसंदीदा तारीख')}: ${draft.preferredDate ? formatIstDate(draft.preferredDate) : '—'}`,
    draft.voiceTranscript ? `${t(lang, 'Voice Note', 'वॉइस नोट')}: "${draft.voiceTranscript}"` : null,
    '',
    t(
      lang,
      'Note: This submits a booking inquiry into our fair FCFS queue. Our office will confirm machine availability shortly.',
      'नोट: यह अनुरोध हमारी निष्पक्ष FCFS कतार में दर्ज होगा। हमारा कार्यालय शीघ्र ही मशीन की उपलब्धता की पुष्टि करेगा।'
    ),
  ]
    .filter((l) => l !== null)
    .join('\n');

  await sender.buttons(summary, [
    { id: 'confirm_yes', title: t(lang, 'Confirm Request', 'पुष्टि करें') },
    { id: 'confirm_edit', title: t(lang, 'Start Over', 'फिर से भरें') },
    { id: 'confirm_cancel', title: t(lang, 'Cancel', 'रद्द करें') },
  ]);
}

async function handleStatusCheck(sender, phone, lang) {
  const latest = await getLatestInquiryByPhone(phone);
  if (!latest) {
    await sender.text(
      t(
        lang,
        'No booking inquiry found for this WhatsApp number yet. Send "Hi" to start a new booking.',
        'इस व्हाट्सएप नंबर से अभी कोई बुकिंग अनुरोध नहीं मिला। नया अनुरोध शुरू करने के लिए "नमस्ते" भेजें।'
      )
    );
    return;
  }
  await sender.text(
    [
      t(lang, '*Latest Booking Request*', '*नवीनतम बुकिंग अनुरोध*'),
      latest.booking_code ? `Booking ID: *${latest.booking_code}*` : null,
      latest.booking_status
        ? `${t(lang, 'Booking Status', 'बुकिंग स्थिति')}: *${latest.booking_status}*`
        : `${t(lang, 'Status', 'स्थिति')}: *${latest.status}*`,
      `Inquiry Ref: ${latest.code}`,
      `${t(lang, 'Service', 'सेवा')}: ${latest.service_name || '—'}`,
      `${t(lang, 'Village', 'गाँव')}: ${latest.village_name || '—'}`,
      `${t(lang, 'Date', 'तारीख')}: ${latest.preferred_date_start ? formatIstDate(latest.preferred_date_start) : '—'}`,
      `${t(lang, 'Source', 'माध्यम')}: ${latest.source}`,
    ]
      .filter(Boolean)
      .join('\n')
  );
}

/**
 * Main entrypoint for a single inbound WhatsApp message (used by both live Meta webhook and dev simulator).
 */
export async function processInboundWhatsAppMessage({
  phone,
  replyToJid = null,
  messageId = null,
  type = 'text',
  text = '',
  interactiveId = null,
  audioMediaId = null,
  audioBuffer = null,
  audioMimeType = 'audio/ogg',
  audioTranscriptOverride = null, // Simulator-only convenience
  profileName = '',
  dryRun = false,
}) {
  const outbox = [];
  const menuState = { latestMap: null };
  const sender = makeSender(phone, replyToJid, dryRun, outbox, menuState);

  // Deduplicate repeated deliveries (Meta or Baileys)
  if (messageId) {
    const isDuplicate = await claimMessageId(phone, messageId);
    if (isDuplicate) {
      return { duplicate: true, outbox, inquiry: null };
    }
  }

  const session = await getSession(phone);
  let { language: lang, step, draft } = session;

  // Map numeric replies ("1", "2", "3", ...) from Baileys/text menus to the exact button/list ID
  const trimmedText = String(text || '').trim();
  const mappedId =
    !interactiveId && /^\d+$/.test(trimmedText) && draft?._menuMap?.[trimmedText]
      ? draft._menuMap[trimmedText]
      : null;
  const effectiveInteractiveId = interactiveId || mappedId || null;

  const rawInput = String(effectiveInteractiveId || text || '').trim();
  const lower = rawInput.toLowerCase();
  const farmer = await findFarmerByPhone(phone);

  // Remember the exact WhatsApp reply JID (@lid or @s.whatsapp.net) across restarts
  const preservedJid = replyToJid || draft?._replyToJid || null;
  if (preservedJid) {
    draft = { ...(draft || {}), _replyToJid: preservedJid };
  }

  // Persist the latest menu map after each prompt so numeric replies work seamlessly next turn
  const persistMenuIfNeeded = async () => {
    if (!menuState.latestMap && !preservedJid) return;
    const latestSession = await getSession(phone);
    const nextDraft = {
      ...(latestSession.draft || {}),
      ...(menuState.latestMap ? { _menuMap: menuState.latestMap } : {}),
      ...(preservedJid ? { _replyToJid: preservedJid } : {}),
    };
    await saveSession(phone, {
      language: latestSession.language,
      step: latestSession.step,
      draft: nextDraft,
      lastMessageId: messageId,
    });
  };

  const finish = async (res) => {
    await persistMenuIfNeeded();
    return res;
  };

  // Handle global shortcuts anytime
  if (CANCEL_WORDS.has(lower) || effectiveInteractiveId === 'confirm_cancel') {
    await saveSession(phone, { language: lang, step: 'IDLE', draft: {}, lastMessageId: messageId });
    await sender.text(
      t(
        lang,
        'Booking request cancelled. Send "Hi" anytime to start a new booking.',
        'बुकिंग अनुरोध रद्द कर दिया गया। नया अनुरोध शुरू करने के लिए कभी भी "नमस्ते" भेजें।'
      )
    );
    return { duplicate: false, step: 'IDLE', outbox, inquiry: null };
  }

  if (STATUS_WORDS.has(lower) || effectiveInteractiveId === 'action_status') {
    await handleStatusCheck(sender, phone, lang);
    return { duplicate: false, step, outbox, inquiry: null };
  }

  if (LANG_WORDS.has(lower)) {
    await saveSession(phone, { language: lang, step: 'LANG', draft, lastMessageId: messageId });
    await promptLanguageAndWelcome(sender, farmer, profileName);
    return finish({ duplicate: false, step: 'LANG', outbox, inquiry: null });
  }

  // Voice Note handling (`WHATSAPP_VOICE`)
  if (type === 'audio') {
    let transcript = audioTranscriptOverride || '';
    if (!transcript && audioBuffer) {
      const transcribed = await transcribeVoiceNote({
        buffer: audioBuffer,
        mimeType: audioMimeType,
        language: lang,
      });
      if (transcribed.ok) transcript = transcribed.text;
    } else if (!transcript && audioMediaId) {
      const media = await downloadMedia(audioMediaId);
      if (media.ok) {
        const transcribed = await transcribeVoiceNote({
          buffer: media.buffer,
          mimeType: media.mimeType || audioMimeType,
          language: lang,
        });
        if (transcribed.ok) transcript = transcribed.text;
      }
    }

    if (!transcript) {
      await sender.text(
        t(
          lang,
          'We received your voice note, but automatic voice transcription is not enabled yet. Please type "Hi" to book with quick menu buttons.',
          'हमें आपका वॉइस नोट मिला, लेकिन ऑटोमैटिक ट्रांसक्रिप्शन अभी चालू नहीं है। कृपया बटन से बुकिंग के लिए "नमस्ते" लिखें।'
        )
      );
      return { duplicate: false, step, outbox, inquiry: null };
    }

    const services = await listActiveServices();
    const hints = extractVoiceHints(transcript, services);
    const nextDraft = {
      ...draft,
      source: 'WHATSAPP_VOICE',
      voiceNoteReference: audioMediaId ? `meta-media:${audioMediaId}` : 'voice-note-simulator',
      voiceTranscript: transcript,
      farmerId: farmer?.id || draft.farmerId || null,
      callerName: farmer?.full_name || draft.callerName || profileName || 'Farmer',
      villageId: farmer?.village_id || draft.villageId || null,
      villageName: farmer?.village_name || draft.villageName || null,
      villageDistrict: farmer?.village_district || draft.villageDistrict || 'Indore',
    };

    if (hints.service) {
      nextDraft.serviceId = hints.service.id;
      nextDraft.serviceName = hints.service.name;
      nextDraft.billingUnit = hints.service.billing_unit;
      nextDraft.rateLabel = formatRateLabel(hints.service, lang);
    }
    if (hints.crop) nextDraft.cropType = hints.crop;
    if (hints.date) nextDraft.preferredDate = hints.date.toISOString();
    if (hints.area) {
      nextDraft.originalAreaText = hints.area.raw;
      nextDraft.originalAreaValue = hints.area.value;
      nextDraft.originalAreaUnit = hints.area.unit;
      if (hints.area.unit === 'DAY' || hints.area.unit === 'HOUR') {
        nextDraft.estimatedQuantity = hints.area.value;
        nextDraft.conversionFactor = 1;
      } else {
        const conv = await getConversionFactor(nextDraft.villageDistrict, hints.area.unit);
        nextDraft.conversionFactor = conv.factor || 1;
        nextDraft.estimatedQuantity = conv.factor
          ? Number((hints.area.value * conv.factor).toFixed(4))
          : hints.area.value;
        nextDraft.standardizedAcres = conv.factor ? nextDraft.estimatedQuantity : null;
      }
    }

    await sender.text(
      t(
        lang,
        `Voice note heard: "${transcript}"`,
        `वॉइस नोट सुना गया: "${transcript}"`
      )
    );

    if (!nextDraft.villageId) {
      await saveSession(phone, { language: lang, step: 'VILLAGE', draft: nextDraft, lastMessageId: messageId });
      await promptVillageSelection(sender, lang);
      return finish({ duplicate: false, step: 'VILLAGE', outbox, inquiry: null });
    }
    if (!nextDraft.serviceId) {
      await saveSession(phone, { language: lang, step: 'SERVICE', draft: nextDraft, lastMessageId: messageId });
      await promptServiceSelection(sender, lang);
      return finish({ duplicate: false, step: 'SERVICE', outbox, inquiry: null });
    }
    if (!nextDraft.cropType) {
      await saveSession(phone, { language: lang, step: 'CROP', draft: nextDraft, lastMessageId: messageId });
      await promptCropSelection(sender, lang);
      return finish({ duplicate: false, step: 'CROP', outbox, inquiry: null });
    }
    if (nextDraft.estimatedQuantity == null) {
      await saveSession(phone, { language: lang, step: 'AREA', draft: nextDraft, lastMessageId: messageId });
      await promptAreaInput(sender, lang, { name: nextDraft.serviceName, billing_unit: nextDraft.billingUnit }, nextDraft.villageDistrict);
      return finish({ duplicate: false, step: 'AREA', outbox, inquiry: null });
    }
    if (!nextDraft.preferredDate) {
      await saveSession(phone, { language: lang, step: 'DATE', draft: nextDraft, lastMessageId: messageId });
      await promptDateSelection(sender, lang);
      return finish({ duplicate: false, step: 'DATE', outbox, inquiry: null });
    }

    await saveSession(phone, { language: lang, step: 'CONFIRM', draft: nextDraft, lastMessageId: messageId });
    await promptConfirmation(sender, lang, nextDraft);
    return finish({ duplicate: false, step: 'CONFIRM', outbox, inquiry: null });
  }

  // Start / Restart menu
  if (step === 'IDLE' || MENU_WORDS.has(lower) || effectiveInteractiveId === 'confirm_edit') {
    const initialDraft = farmer
      ? {
          source: 'WHATSAPP_TEXT',
          farmerId: farmer.id,
          callerName: farmer.full_name,
          villageId: farmer.village_id,
          villageName: farmer.village_name,
          villageDistrict: farmer.village_district || 'Indore',
        }
      : { source: 'WHATSAPP_TEXT' };

    await saveSession(phone, {
      language: lang,
      step: 'LANG',
      draft: initialDraft,
      lastMessageId: messageId,
    });
    await promptLanguageAndWelcome(sender, farmer, profileName);
    return finish({ duplicate: false, step: 'LANG', outbox, inquiry: null });
  }

  // Step: LANG
  if (step === 'LANG') {
    if (effectiveInteractiveId === 'lang_hi' || lower.includes('हिं') || lower === 'hindi' || lower === '2') {
      lang = 'hi';
    } else if (effectiveInteractiveId === 'lang_en' || lower === 'english' || lower === '1') {
      lang = 'en';
    } else {
      await promptLanguageAndWelcome(sender, farmer, profileName);
      return finish({ duplicate: false, step: 'LANG', outbox, inquiry: null });
    }

    if (draft.farmerId && draft.villageId) {
      await saveSession(phone, { language: lang, step: 'SERVICE', draft, lastMessageId: messageId });
      await promptServiceSelection(sender, lang);
      return finish({ duplicate: false, step: 'SERVICE', outbox, inquiry: null });
    }

    await saveSession(phone, { language: lang, step: 'NAME', draft, lastMessageId: messageId });
    await sender.text(
      t(
        lang,
        'Please enter your full name:',
        'कृपया अपना पूरा नाम लिखें:'
      )
    );
    return { duplicate: false, step: 'NAME', outbox, inquiry: null };
  }

  // Step: NAME
  if (step === 'NAME') {
    if (rawInput.length < 2) {
      await sender.text(t(lang, 'Please type a valid name (at least 2 letters).', 'कृपया सही नाम लिखें (कम से कम 2 अक्षर)।'));
      return { duplicate: false, step: 'NAME', outbox, inquiry: null };
    }
    const nextDraft = { ...draft, callerName: rawInput };
    await saveSession(phone, { language: lang, step: 'VILLAGE', draft: nextDraft, lastMessageId: messageId });
    await promptVillageSelection(sender, lang);
    return finish({ duplicate: false, step: 'VILLAGE', outbox, inquiry: null });
  }

  // Step: VILLAGE
  if (step === 'VILLAGE') {
    const villages = await listActiveVillages(20);
    let chosen = null;
    if (rawInput.startsWith('vil_')) {
      const targetId = rawInput.slice(4);
      chosen = villages.find((v) => v.id === targetId) || null;
    } else {
      chosen = await findVillageByText(rawInput);
    }

    if (!chosen) {
      await sender.text(
        t(
          lang,
          'Village not found in our active list. Please pick one from the menu below:',
          'यह गाँव सूची में नहीं मिला। कृपया नीचे दिए गए विकल्पों में से चुनें:'
        )
      );
      await promptVillageSelection(sender, lang);
      return finish({ duplicate: false, step: 'VILLAGE', outbox, inquiry: null });
    }

    const nextDraft = {
      ...draft,
      villageId: chosen.id,
      villageName: chosen.name,
      villageDistrict: chosen.district,
    };
    await saveSession(phone, { language: lang, step: 'SERVICE', draft: nextDraft, lastMessageId: messageId });
    await promptServiceSelection(sender, lang);
    return finish({ duplicate: false, step: 'SERVICE', outbox, inquiry: null });
  }

  // Step: SERVICE
  if (step === 'SERVICE') {
    const services = await listActiveServices();
    let chosen = null;
    if (rawInput.startsWith('svc_')) {
      const targetId = rawInput.slice(4);
      chosen = services.find((s) => s.id === targetId) || null;
    } else {
      chosen =
        services.find((s) => s.name.toLowerCase().includes(lower) || s.code.toLowerCase().includes(lower)) ||
        null;
    }

    if (!chosen) {
      await sender.text(
        t(
          lang,
          'Please select a rental service from the list:',
          'कृपया सूची से एक किराया सेवा चुनें:'
        )
      );
      await promptServiceSelection(sender, lang);
      return finish({ duplicate: false, step: 'SERVICE', outbox, inquiry: null });
    }

    const nextDraft = {
      ...draft,
      serviceId: chosen.id,
      serviceName: chosen.name,
      billingUnit: chosen.billing_unit,
      rateLabel: formatRateLabel(chosen, lang),
    };
    await saveSession(phone, { language: lang, step: 'CROP', draft: nextDraft, lastMessageId: messageId });
    await promptCropSelection(sender, lang);
    return finish({ duplicate: false, step: 'CROP', outbox, inquiry: null });
  }

  // Step: CROP
  if (step === 'CROP') {
    let cropType = null;
    if (rawInput.startsWith('crop_')) {
      cropType = rawInput.slice(5);
    } else if (lower.includes('soy') || lower.includes('सोया')) {
      cropType = 'Soybean';
    } else if (lower.includes('wheat') || lower.includes('गेह')) {
      cropType = 'Wheat';
    } else if (rawInput.length >= 2) {
      cropType = rawInput;
    }

    if (!cropType) {
      await promptCropSelection(sender, lang);
      return finish({ duplicate: false, step: 'CROP', outbox, inquiry: null });
    }

    const nextDraft = { ...draft, cropType };
    await saveSession(phone, { language: lang, step: 'AREA', draft: nextDraft, lastMessageId: messageId });
    await promptAreaInput(
      sender,
      lang,
      { name: nextDraft.serviceName, billing_unit: nextDraft.billingUnit },
      nextDraft.villageDistrict
    );
    return { duplicate: false, step: 'AREA', outbox, inquiry: null };
  }

  // Step: AREA
  if (step === 'AREA') {
    const parsed = parseAreaInput(rawInput);
    if (!parsed) {
      await sender.text(
        t(
          lang,
          'Please enter a valid number, e.g., "12 bigha", "3.5 acres", or "2 days".',
          'कृपया सही संख्या लिखें, जैसे "12 bigha", "3.5 acres", या "2 days"।।'
        )
      );
      return { duplicate: false, step: 'AREA', outbox, inquiry: null };
    }

    let estimatedQuantity = parsed.value;
    let standardizedAcres = null;
    let conversionFactor = 1;
    let conversionNote = '';
    if (parsed.unit === 'BIGHA' || parsed.unit === 'HECTARE' || parsed.unit === 'ACRE') {
      const conv = await getConversionFactor(draft.villageDistrict, parsed.unit);
      if (conv.factor != null) {
        conversionFactor = conv.factor;
        standardizedAcres = Number((parsed.value * conv.factor).toFixed(4));
        estimatedQuantity = standardizedAcres;
        if (parsed.unit !== 'ACRE') {
          conversionNote = `Converted using ${conv.district} factor (${conv.factor} ac/${conv.unit.toLowerCase()})`;
        }
      }
    }

    const nextDraft = {
      ...draft,
      originalAreaText: parsed.raw,
      originalAreaValue: parsed.value,
      originalAreaUnit: parsed.unit,
      conversionFactor,
      estimatedQuantity,
      standardizedAcres,
      conversionNote,
    };
    await saveSession(phone, { language: lang, step: 'DATE', draft: nextDraft, lastMessageId: messageId });
    await promptDateSelection(sender, lang);
    return finish({ duplicate: false, step: 'DATE', outbox, inquiry: null });
  }

  // Step: DATE
  if (step === 'DATE') {
    const chosenDate = parseDateInput(rawInput);
    if (!chosenDate) {
      await sender.text(
        t(
          lang,
          'Could not read that date. Tap Today/Tomorrow or enter DD/MM/YYYY (e.g., 25/12/2026).',
          'तारीख समझ नहीं आई। आज/कल चुनें या DD/MM/YYYY लिखें (जैसे 25/12/2026)।'
        )
      );
      return finish({ duplicate: false, step: 'DATE', outbox, inquiry: null });
    }

    const nextDraft = { ...draft, preferredDate: chosenDate.toISOString() };
    await saveSession(phone, { language: lang, step: 'CONFIRM', draft: nextDraft, lastMessageId: messageId });
    await promptConfirmation(sender, lang, nextDraft);
    return finish({ duplicate: false, step: 'CONFIRM', outbox, inquiry: null });
  }

  // Step: CONFIRM
  if (step === 'CONFIRM') {
    if (effectiveInteractiveId === 'confirm_yes' || lower === 'yes' || lower === 'confirm' || lower === 'हाँ') {
      const noteParts = [
        `WhatsApp booking request (${lang.toUpperCase()})`,
        draft.originalAreaText ? `Original area: ${draft.originalAreaText}` : null,
        draft.conversionNote || null,
        draft.voiceTranscript ? `Voice transcript: "${draft.voiceTranscript}"` : null,
      ].filter(Boolean);

      const { inquiry, booking } = await createWhatsAppPendingBookingAndInquiry({
        phone,
        source: draft.source || 'WHATSAPP_TEXT',
        callerName: draft.callerName || profileName || 'WhatsApp Farmer',
        farmerId: draft.farmerId || null,
        villageId: draft.villageId || null,
        serviceId: draft.serviceId || null,
        cropType: draft.cropType || null,
        preferredDateStart: draft.preferredDate || null,
        estimatedQuantity: draft.estimatedQuantity ?? 1,
        originalAreaValue: draft.originalAreaValue ?? draft.estimatedQuantity ?? 1,
        originalAreaUnit: draft.originalAreaUnit || 'ACRE',
        conversionFactor: draft.conversionFactor || 1,
        standardizedAcres: draft.standardizedAcres ?? draft.estimatedQuantity ?? null,
        voiceNoteReference: draft.voiceNoteReference || null,
        notes: noteParts.join(' | '),
        idempotencyKey: messageId ? `wa-${messageId}` : null,
      });

      // Notify Booking / Fleet Manager via Daksh's shared notification service
      await sendNotification({
        data: {
          eventType: 'WHATSAPP_BOOKING_PENDING',
          channel: 'IN_APP',
          language: lang,
          recipientType: 'FLEET_MANAGER',
          recipientName: 'Booking & Fleet Manager',
          subject: `Pending WhatsApp Booking: ${booking?.code || inquiry.code}`,
          message: `${draft.callerName || 'Farmer'} (${draft.villageName || 'Indore'}) requested ${draft.serviceName || 'equipment'} for ${draft.originalAreaText || draft.estimatedQuantity} (${draft.cropType || 'crop'}). Status: PENDING — confirm manually in Booking Inbox.`,
          triggerModule: 'WHATSAPP_BOT',
          sourceEntityType: booking ? 'Booking' : 'Inquiry',
          sourceEntityId: booking?.id || inquiry.id,
        },
      }).catch((err) => {
        console.warn('[whatsapp-bot] Notification skipped:', err.message);
      });

      await saveSession(phone, {
        language: lang,
        step: 'IDLE',
        draft: preservedJid ? { _replyToJid: preservedJid } : {},
        lastMessageId: messageId,
      });

      await sender.text(
        [
          t(lang, '⏳ *Booking Request Received (PENDING)*', '⏳ *बुकिंग अनुरोध प्राप्त हुआ (लंबित / PENDING)*'),
          booking ? `${t(lang, 'Booking ID', 'बुकिंग आईडी')}: *${booking.code}*` : null,
          `${t(lang, 'Inquiry Ref', 'संदर्भ संख्या')}: ${inquiry.code}`,
          `${t(lang, 'Service', 'सेवा')}: ${draft.serviceName || '—'}`,
          `${t(lang, 'Preferred Date', 'पसंदीदा तारीख')}: ${draft.preferredDate ? formatIstDate(draft.preferredDate) : '—'}`,
          '',
          t(
            lang,
            'Your booking is PENDING review by our Booking Manager. You will receive a confirmation message here once confirmed. Send "STATUS" anytime to check.',
            'आपकी बुकिंग प्रबंधक की पुष्टि के लिए लंबित है। पुष्टि होते ही आपको इसी व्हाट्सएप पर संदेश मिलेगा। स्थिति देखने के लिए कभी भी "STATUS" भेजें।'
          ),
        ]
          .filter((l) => l !== null)
          .join('\n')
      );

      return { duplicate: false, step: 'IDLE', outbox, inquiry, booking };
    }

    await promptConfirmation(sender, lang, draft);
    return finish({ duplicate: false, step: 'CONFIRM', outbox, inquiry: null });
  }

  // Fallback
  await saveSession(phone, { language: lang, step: 'IDLE', draft: {}, lastMessageId: messageId });
  await promptLanguageAndWelcome(sender, farmer, profileName);
  return finish({ duplicate: false, step: 'LANG', outbox, inquiry: null });
}
