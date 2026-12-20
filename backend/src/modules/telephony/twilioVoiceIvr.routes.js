import express from 'express';
import rateLimit from 'express-rate-limit';
import twilio from 'twilio';
import { verifyTwilioVoiceOrLiveCall } from './twilioVoice.service.js';
import {
  SERVICE_MENU_MAP,
  logSafeTrialRequestDiagnostics,
  buildLanguageSelectionTwiml,
  buildEquipmentMenuTwiml,
  buildDatePromptTwiml,
  buildQuantityPromptTwiml,
  buildUnitPromptTwiml,
  buildConfirmTwiml,
  handleLanguageGather,
  handleEquipmentMenuGather,
  upsertVoiceSessionProgress,
  persistVoiceBookingInquiry,
} from './twilioVoiceIvr.service.js';

export const twilioVoiceIvrRouter = express.Router();

const VOICE_NAME = 'Polly.Aditi';

const ivrLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

twilioVoiceIvrRouter.use(ivrLimiter);

function lCode(lang) {
  return lang === 'hi' ? 'hi-IN' : 'en-IN';
}

function safeLang(lang) {
  return lang === 'hi' ? 'hi' : 'en';
}

/**
 * Entry endpoint (allows unsigned Twilio Console reachability check;
 * performs ZERO database mutations and returns bilingual language selection TwiML).
 * GET/POST /api/webhooks/twilio/voice-ivr
 */
function handleIvrEntry(req, res) {
  logSafeTrialRequestDiagnostics(req, 'ENTRY');
  const twiml = buildLanguageSelectionTwiml({ req, retry: false });
  return res.status(200).type('text/xml; charset=utf-8').send(twiml);
}

twilioVoiceIvrRouter.get('/voice-ivr', handleIvrEntry);
twilioVoiceIvrRouter.post('/voice-ivr', handleIvrEntry);

/**
 * Step 1 -> 2: Language selection (`1` Hindi, `2` English).
 * Protected by dual-mode verifier: X-Twilio-Signature OR live Twilio Calls REST API check.
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/language',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'LANGUAGE');
    next();
  },
  verifyTwilioVoiceOrLiveCall,
  async (req, res) => {
    const digits = req.body?.Digits ?? req.query?.Digits ?? '';
    const retry = String(req.query?.retry || '') === '1';
    const result = handleLanguageGather({ req, digits, retry });

    if (result.lang) {
      await upsertVoiceSessionProgress({
        callSid: req.twilioVerifiedCall?.sid || req.body?.CallSid,
        verifiedCall: req.twilioVerifiedCall,
        authMethod: req.twilioAuthMethod,
        reqBody: req.body || {},
        stage: 'MENU',
        lang: result.lang,
        collectedData: { language: result.lang },
      });
    }

    return res.status(200).type('text/xml; charset=utf-8').send(result.twiml);
  }
);

/**
 * Step 2 -> 3: Equipment menu (`1`-`5` service flow, `6` callback inquiry, `7` repeat, `0` exit).
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/menu',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'MENU');
    next();
  },
  verifyTwilioVoiceOrLiveCall,
  async (req, res) => {
    const digits = String(req.body?.Digits ?? req.query?.Digits ?? '').trim();
    const lang = safeLang(req.query?.lang);
    const repeats = parseInt(String(req.query?.repeats || '0'), 10) || 0;
    const retry = String(req.query?.retry || '') === '1';
    const callSid = req.twilioVerifiedCall?.sid || req.body?.CallSid;

    if (digits === '6') {
      const response = new twilio.twiml.VoiceResponse();
      const t0 = Date.now();
      try {
        await upsertVoiceSessionProgress({
          callSid,
          verifiedCall: req.twilioVerifiedCall,
          authMethod: req.twilioAuthMethod,
          reqBody: req.body || {},
          stage: 'CALLBACK',
          lang,
          collectedData: { isCallbackOnly: true },
        });
        const saved = await persistVoiceBookingInquiry({
          reqBody: req.body || {},
          verifiedCall: req.twilioVerifiedCall,
          authMethod: req.twilioAuthMethod,
          lang,
          isCallbackOnly: true,
        });
        console.info(
          `[twilio-ivr] stage=CALLBACK outcome=SAVED CallSid=${callSid || '-'} ` +
            `auth=${req.twilioAuthMethod || '-'} inquiry=${saved.inquiryCode} ` +
            `dedup=${Boolean(saved.deduplicated)} elapsedMs=${Date.now() - t0}`
        );
        const msg =
          lang === 'hi'
            ? 'आपका कॉलबैक अनुरोध दर्ज हो गया है। हमारे बुकिंग मैनेजर जल्द ही आपसे संपर्क करेंगे। कृषि सेतु चुनने के लिए धन्यवाद।'
            : 'Your callback request has been recorded. Our booking manager will call you soon. Thank you for choosing KrishiSetu.';
        response.say({ voice: VOICE_NAME, language: lCode(lang) }, msg);
      } catch (err) {
        console.error(
          `[twilio-ivr] stage=CALLBACK outcome=FAILED CallSid=${callSid || '-'} ` +
            `auth=${req.twilioAuthMethod || '-'} pgCode=${err.code || 'NONE'} ` +
            `reason=${err.message} elapsedMs=${Date.now() - t0}`
        );
        const msg =
          lang === 'hi'
            ? 'क्षमा करें, तकनीकी कारण से आपका कॉलबैक अनुरोध सहेजा नहीं जा सका। कृपया बाद में पुनः प्रयास करें।'
            : 'Sorry, we could not save your callback request due to a technical issue. Please try again later.';
        response.say({ voice: VOICE_NAME, language: lCode(lang) }, msg);
      }
      response.hangup();
      return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
    }

    if (SERVICE_MENU_MAP[digits]) {
      await upsertVoiceSessionProgress({
        callSid,
        verifiedCall: req.twilioVerifiedCall,
        authMethod: req.twilioAuthMethod,
        reqBody: req.body || {},
        stage: 'DATE',
        lang,
        svc: digits,
        collectedData: { serviceCode: SERVICE_MENU_MAP[digits].code, serviceName: SERVICE_MENU_MAP[digits].en },
      });
    } else if (digits === '0') {
      await upsertVoiceSessionProgress({
        callSid,
        verifiedCall: req.twilioVerifiedCall,
        authMethod: req.twilioAuthMethod,
        reqBody: req.body || {},
        stage: 'CANCELLED',
        lang,
        confirmationStatus: 'CANCELLED',
      });
    }

    const result = handleEquipmentMenuGather({ req, digits, lang, repeats, retry });
    return res.status(200).type('text/xml; charset=utf-8').send(result.twiml);
  }
);

/**
 * Step 3 -> 4: Preferred booking date (`1` Today, `2` Tomorrow, `3` Next 7 days, `4` Discuss with manager).
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/date',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'DATE');
    next();
  },
  verifyTwilioVoiceOrLiveCall,
  async (req, res) => {
    const digits = String(req.body?.Digits ?? req.query?.Digits ?? '').trim();
    const lang = safeLang(req.query?.lang);
    const svc = String(req.query?.svc || '').trim();
    const retry = String(req.query?.retry || '') === '1';
    const callSid = req.twilioVerifiedCall?.sid || req.body?.CallSid;

    if (!SERVICE_MENU_MAP[svc]) {
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(buildEquipmentMenuTwiml({ req, lang, repeats: 0, retry: false }));
    }

    if (['1', '2', '3', '4'].includes(digits)) {
      await upsertVoiceSessionProgress({
        callSid,
        verifiedCall: req.twilioVerifiedCall,
        authMethod: req.twilioAuthMethod,
        reqBody: req.body || {},
        stage: 'QUANTITY',
        lang,
        svc,
        dateOpt: digits,
        collectedData: { dateOpt: digits },
      });
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(buildQuantityPromptTwiml({ req, lang, svc, dateOpt: digits }));
    }

    if (!digits) {
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(buildConfirmTwiml({ req, lang, svc, dateOpt: '4', qty: '', unitOpt: '3' }));
    }

    if (!retry) {
      const prefix = lang === 'hi' ? `गलत विकल्प ${digits}। ` : `Invalid selection ${digits}. `;
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(buildDatePromptTwiml({ req, lang, svc, retry: true, prefixMessage: prefix }));
    }

    return res
      .status(200)
      .type('text/xml; charset=utf-8')
      .send(buildConfirmTwiml({ req, lang, svc, dateOpt: '4', qty: '', unitOpt: '3' }));
  }
);

/**
 * Step 4 -> 4b/5: Field area / hours / days keypad collection.
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/quantity',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'QUANTITY');
    next();
  },
  verifyTwilioVoiceOrLiveCall,
  async (req, res) => {
    const rawDigits = String(req.body?.Digits ?? req.query?.Digits ?? '').trim();
    const skipped = String(req.query?.skipped || '') === '1' || rawDigits === '*' || !rawDigits;
    const lang = safeLang(req.query?.lang);
    const svc = String(req.query?.svc || '').trim();
    const dateOpt = String(req.query?.dateOpt || '4').trim();
    const callSid = req.twilioVerifiedCall?.sid || req.body?.CallSid;

    const svcInfo = SERVICE_MENU_MAP[svc];
    if (!svcInfo) {
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(buildEquipmentMenuTwiml({ req, lang, repeats: 0, retry: false }));
    }

    const cleanQty = !skipped && /^\d{1,5}$/.test(rawDigits) && Number(rawDigits) > 0 ? rawDigits : '';

    await upsertVoiceSessionProgress({
      callSid,
      verifiedCall: req.twilioVerifiedCall,
      authMethod: req.twilioAuthMethod,
      reqBody: req.body || {},
      stage: cleanQty && svcInfo.mode === 'AREA' ? 'UNIT' : 'CONFIRM',
      lang,
      svc,
      dateOpt,
      collectedData: { qty: cleanQty || null, qtySkipped: !cleanQty },
    });

    if (cleanQty && svcInfo.mode === 'AREA') {
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(buildUnitPromptTwiml({ req, lang, svc, dateOpt, qty: cleanQty }));
    }

    return res
      .status(200)
      .type('text/xml; charset=utf-8')
      .send(buildConfirmTwiml({ req, lang, svc, dateOpt, qty: cleanQty, unitOpt: '3' }));
  }
);

/**
 * Step 4b -> 5: Unit selection for area-based services (`1` Acre, `2` Bigha, `3` Skip).
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/unit',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'UNIT');
    next();
  },
  verifyTwilioVoiceOrLiveCall,
  async (req, res) => {
    const digits = String(req.body?.Digits ?? req.query?.Digits ?? '').trim();
    const lang = safeLang(req.query?.lang);
    const svc = String(req.query?.svc || '').trim();
    const dateOpt = String(req.query?.dateOpt || '4').trim();
    const qty = String(req.query?.qty || '').trim();
    const callSid = req.twilioVerifiedCall?.sid || req.body?.CallSid;

    if (!SERVICE_MENU_MAP[svc]) {
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(buildEquipmentMenuTwiml({ req, lang, repeats: 0, retry: false }));
    }

    const unitOpt = ['1', '2', '3'].includes(digits) ? digits : '3';
    await upsertVoiceSessionProgress({
      callSid,
      verifiedCall: req.twilioVerifiedCall,
      authMethod: req.twilioAuthMethod,
      reqBody: req.body || {},
      stage: 'CONFIRM',
      lang,
      svc,
      dateOpt,
      collectedData: { qty: qty || null, unitOpt },
    });

    return res
      .status(200)
      .type('text/xml; charset=utf-8')
      .send(buildConfirmTwiml({ req, lang, svc, dateOpt, qty, unitOpt }));
  }
);

/**
 * Step 5: Final confirmation (`1` submit & persist inquiry, `2` restart selection, `0` cancel).
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/confirm',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'CONFIRM');
    next();
  },
  verifyTwilioVoiceOrLiveCall,
  async (req, res) => {
    const digits = String(req.body?.Digits ?? req.query?.Digits ?? '').trim();
    const lang = safeLang(req.query?.lang);
    const svc = String(req.query?.svc || '').trim();
    const dateOpt = String(req.query?.dateOpt || '4').trim();
    const qty = String(req.query?.qty || '').trim();
    const unitOpt = String(req.query?.unitOpt || '3').trim();
    const callSid = req.twilioVerifiedCall?.sid || req.body?.CallSid;

    if (digits === '2') {
      await upsertVoiceSessionProgress({
        callSid,
        verifiedCall: req.twilioVerifiedCall,
        authMethod: req.twilioAuthMethod,
        reqBody: req.body || {},
        stage: 'MENU',
        lang,
        collectedData: { restartedFromConfirm: true },
      });
      return res
        .status(200)
        .type('text/xml; charset=utf-8')
        .send(
          buildEquipmentMenuTwiml({
            req,
            lang,
            repeats: 0,
            retry: false,
            prefixMessage: lang === 'hi' ? 'आइए फिर से चुनते हैं। ' : 'Let us select again. ',
          })
        );
    }

    const response = new twilio.twiml.VoiceResponse();

    if (digits === '0') {
      await upsertVoiceSessionProgress({
        callSid,
        verifiedCall: req.twilioVerifiedCall,
        authMethod: req.twilioAuthMethod,
        reqBody: req.body || {},
        stage: 'CANCELLED',
        lang,
        svc,
        dateOpt,
        confirmationStatus: 'CANCELLED',
      });
      const msg =
        lang === 'hi'
          ? 'आपका अनुरोध रद्द कर दिया गया है। कोई पूछताछ दर्ज नहीं हुई है। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।'
          : 'Your request has been cancelled. No booking inquiry was created. Thank you for calling KrishiSetu. Goodbye.';
      response.say({ voice: VOICE_NAME, language: lCode(lang) }, msg);
      response.hangup();
      return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
    }

    if (digits === '1') {
      const t0 = Date.now();
      try {
        await upsertVoiceSessionProgress({
          callSid,
          verifiedCall: req.twilioVerifiedCall,
          authMethod: req.twilioAuthMethod,
          reqBody: req.body || {},
          stage: 'SUBMITTING',
          lang,
          svc,
          dateOpt,
          confirmationStatus: 'CONFIRMED',
        });
        const saved = await persistVoiceBookingInquiry({
          reqBody: req.body || {},
          verifiedCall: req.twilioVerifiedCall,
          authMethod: req.twilioAuthMethod,
          lang,
          svc,
          dateOpt,
          qty,
          unitOpt,
          isCallbackOnly: false,
        });
        console.info(
          `[twilio-ivr] stage=CONFIRM outcome=SAVED CallSid=${callSid || '-'} ` +
            `auth=${req.twilioAuthMethod || '-'} inquiry=${saved.inquiryCode} ` +
            `dedup=${Boolean(saved.deduplicated)} farmerMatched=${Boolean(saved.farmerId)} ` +
            `missing=${(saved.missingFields || []).join(',')} elapsedMs=${Date.now() - t0}`
        );
        const msg =
          lang === 'hi'
            ? 'आपका बुकिंग अनुरोध सफलतापूर्वक प्राप्त हो गया है। हमारे बुकिंग मैनेजर मशीन की उपलब्धता जांचने के बाद आपसे संपर्क करेंगे। कृषि सेतु चुनने के लिए धन्यवाद।'
            : 'Your equipment booking request has been successfully received. Our booking manager will contact you after checking equipment availability. Thank you for choosing KrishiSetu.';
        response.say({ voice: VOICE_NAME, language: lCode(lang) }, msg);
      } catch (err) {
        console.error(
          `[twilio-ivr] stage=CONFIRM outcome=FAILED CallSid=${callSid || '-'} ` +
            `auth=${req.twilioAuthMethod || '-'} pgCode=${err.code || 'NONE'} ` +
            `reason=${err.message} elapsedMs=${Date.now() - t0}`
        );
        const msg =
          lang === 'hi'
            ? 'क्षमा करें, तकनीकी कारण से आपका अनुरोध सहेजा नहीं जा सका। कोई बुकिंग दर्ज नहीं हुई है। कृपया बाद में पुनः प्रयास करें। नमस्कार।'
            : 'Sorry, we could not save your booking request due to a technical issue. No request has been confirmed. Please try again later. Goodbye.';
        response.say({ voice: VOICE_NAME, language: lCode(lang) }, msg);
      }
      response.hangup();
      return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
    }

    const msg =
      lang === 'hi'
        ? 'आपका कोई वैध विकल्प प्राप्त नहीं हुआ। कोई बुकिंग दर्ज नहीं हुई है। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।'
        : 'No valid confirmation received. No booking inquiry was created. Thank you for calling KrishiSetu. Goodbye.';
    response.say({ voice: VOICE_NAME, language: lCode(lang) }, msg);
    response.hangup();
    return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
  }
);
