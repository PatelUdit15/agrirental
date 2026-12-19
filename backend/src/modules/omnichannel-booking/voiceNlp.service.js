import { getIstStartOfTodayUtc } from '../../shared/dates.js';

const EQUIPMENT_PATTERNS = [
  { code: 'SVC-ROTAVATOR', label: 'Tractor + Rotavator', re: /\b(rotavator|rotavater|रोटावेटर|tillage|jotai|जुताई)\b/i },
  { code: 'SVC-SEED-DRILL', label: 'Seed Drill', re: /\b(seed\s*drill|seeddrill|सीड\s*ड्रिल|buwai|bijai|बुवाई|बिजाई)\b/i },
  { code: 'SVC-HARVESTER', label: 'Combine Harvester', re: /\b(combine|harvester|हार्वेस्टर|कंबाइन|katai|कटाई)\b/i },
  { code: 'SVC-STRAW-REAPER', label: 'Straw Reaper', re: /\b(straw\s*reaper|reaper|रीपर|bhusa|भूसा|parali|पराली)\b/i },
  { code: 'SVC-SMALL-TOOL', label: 'Small Tools', re: /\b(sprayer|pump|tool|स्प्रेयर|पंप|दवाई)\b/i },
];

const CROP_PATTERNS = [
  { name: 'Soybean', re: /\b(soybean|soya|सोयाबीन)\b/i },
  { name: 'Wheat', re: /\b(wheat|gehu|gehun|गेहूं|गेहूँ)\b/i },
  { name: 'Gram (Chana)', re: /\b(chana|gram|चना)\b/i },
  { name: 'Maize', re: /\b(maize|makka|मक्का)\b/i },
  { name: 'Cotton', re: /\b(cotton|kapas|कपास)\b/i },
  { name: 'Mustard', re: /\b(mustard|sarson|सरसों)\b/i },
];

const UNIT_PATTERNS = [
  { unit: 'BIGHA', re: /\b(bigha|biga|बीघा)\b/i },
  { unit: 'ACRE', re: /\b(acre|acres|ekad|एकड़)\b/i },
  { unit: 'HECTARE', re: /\b(hectare|hectares|हेक्टेयर)\b/i },
];

/**
 * Optional Whisper / faster-whisper HTTP integration.
 * Falls back cleanly to honest SANDBOX/RULE_ENGINE when WHISPER_API_URL is not configured.
 */
export async function transcribeAudioIfConfigured({ audioUrl, transcriptHint }) {
  const whisperUrl = process.env.WHISPER_API_URL;
  if (whisperUrl && audioUrl) {
    try {
      const resp = await fetch(whisperUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioUrl, language: 'hi' }),
      });
      if (resp.ok) {
        const json = await resp.json();
        if (json?.text) {
          return {
            provider: 'WHISPER_HTTP',
            transcript: String(json.text),
            detectedLanguage: json.language || 'hi-IN',
          };
        }
      }
    } catch {
      // Fall through to honest rule-engine / hint mode
    }
  }
  return {
    provider: 'RULE_ENGINE',
    transcript: String(transcriptHint || '').trim(),
    detectedLanguage: /[\u0900-\u097F]/.test(String(transcriptHint || '')) ? 'hi-IN' : 'hi-Latn',
  };
}

/**
 * Structured Hindi / Hinglish NLP extraction.
 * Never invents missing fields; flags low-confidence / incomplete requests for staff review.
 */
export function extractStructuredBookingFromText(rawText, context = {}) {
  const text = String(rawText || '').trim();
  const extracted = {
    farmerName: context.callerName || null,
    phone: context.phone || null,
    village: null,
    district: null,
    fieldName: null,
    serviceCode: null,
    serviceName: null,
    areaValue: null,
    areaUnit: null,
    cropType: null,
    preferredDate: null,
    preferredTime: null,
    bookingType: /\b(sarpanch|group|samuh|families|parivar|समूह|सरपंच)\b/i.test(text) ? 'GROUP' : 'INDIVIDUAL',
  };

  // 1. Equipment / Service
  for (const eq of EQUIPMENT_PATTERNS) {
    if (eq.re.test(text)) {
      extracted.serviceCode = eq.code;
      extracted.serviceName = eq.label;
      break;
    }
  }

  // 2. Area & Unit (e.g. "12 bigha", "3.5 acre")
  const areaMatch = text.match(/(\d+(?:\.\d+)?)\s*(bigha|biga|बीघा|acre|acres|ekad|एकड़|hectare|hectares|हेक्टेयर)/i);
  if (areaMatch) {
    extracted.areaValue = Number(areaMatch[1]);
    const rawUnit = areaMatch[2];
    for (const u of UNIT_PATTERNS) {
      if (u.re.test(rawUnit)) {
        extracted.areaUnit = u.unit;
        break;
      }
    }
  }

  // 3. Crop
  for (const c of CROP_PATTERNS) {
    if (c.re.test(text)) {
      extracted.cropType = c.name;
      break;
    }
  }

  // 4. Relative Date (IST)
  const istToday = getIstStartOfTodayUtc();
  if (/\b(aaj|today|आज)\b/i.test(text)) {
    extracted.preferredDate = istToday.toISOString().slice(0, 10);
  } else if (/\b(kal|tomorrow|कल)\b/i.test(text)) {
    extracted.preferredDate = new Date(istToday.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  } else if (/\b(parso|परसों)\b/i.test(text)) {
    extracted.preferredDate = new Date(istToday.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  // 5. Time (e.g. "subah 8 baje", "8 am", "17:00")
  const timeMatch = text.match(/\b(subah|shaam|dopahar|सुबह|शाम)?\s*(\d{1,2})(?::(\d{2}))?\s*(baje|am|pm|बजे)\b/i);
  if (timeMatch) {
    let hr = Number(timeMatch[2]);
    const min = Number(timeMatch[3] || 0);
    const period = (timeMatch[1] || timeMatch[4] || '').toLowerCase();
    if ((period === 'shaam' || period === 'शाम' || period === 'pm') && hr < 12) hr += 12;
    if (hr >= 0 && hr <= 23 && min >= 0 && min <= 59) {
      extracted.preferredTime = `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    }
  }

  // 6. Phone if spoken/written inside text
  if (!extracted.phone) {
    const phoneMatch = text.match(/(?:\+91[\s-]?)?([6-9]\d{9})\b/);
    if (phoneMatch) extracted.phone = phoneMatch[1];
  }

  // 7. Missing fields & confidence score
  const missingFields = [];
  if (!extracted.phone) missingFields.push('phone');
  if (!extracted.serviceCode) missingFields.push('serviceCode');
  if (!extracted.areaValue || !extracted.areaUnit) missingFields.push('areaAndUnit');
  if (!extracted.preferredDate) missingFields.push('preferredDate');

  let score = 0;
  if (extracted.serviceCode) score += 0.35;
  if (extracted.areaValue && extracted.areaUnit) score += 0.25;
  if (extracted.preferredDate) score += 0.2;
  if (extracted.phone) score += 0.1;
  if (extracted.cropType || extracted.preferredTime) score += 0.1;

  const confidenceScore = Number(Math.min(1, score).toFixed(4));
  const needsManualReview = confidenceScore < 0.75 || missingFields.length > 0;

  return {
    extracted,
    missingFields,
    confidenceScore,
    needsManualReview,
  };
}
