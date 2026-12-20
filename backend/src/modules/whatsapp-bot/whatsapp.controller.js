import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/AppError.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { getActiveProvider, isWhatsAppConfigured } from './whatsapp.client.js';
import { getBaileysStatus, logoutBaileysBot } from './whatsapp.baileys.js';
import { isVoiceTranscriptionConfigured } from './whatsapp.voice.js';
import { getTableStatus } from './whatsapp.repository.js';
import { processInboundWhatsAppMessage } from './whatsapp.stateMachine.js';

function safeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyMetaSignature(req) {
  const secret = env.WHATSAPP_APP_SECRET;
  if (!secret) {
    if (env.isProd) {
      throw Errors.forbidden('WHATSAPP_APP_SECRET is required in production', 'WEBHOOK_SECRET_MISSING');
    }
    return true;
  }

  const header = String(req.headers['x-hub-signature-256'] || '');
  if (!header.startsWith('sha256=')) {
    return false;
  }
  const rawBody = req.rawBody;
  if (!rawBody) {
    return false;
  }
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return safeEquals(header, expected);
}

/**
 * Meta Webhook Verification Challenge (`GET /api/v1/webhooks/whatsapp`).
 */
export const verifyWebhook = (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (!env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(503).send('WHATSAPP_VERIFY_TOKEN not configured');
  }
  if (mode === 'subscribe' && safeEquals(token, env.WHATSAPP_VERIFY_TOKEN)) {
    return res.status(200).send(String(challenge || ''));
  }
  return res.status(403).send('Forbidden');
};

/**
 * Meta Inbound Webhook Receiver (`POST /api/v1/webhooks/whatsapp`).
 */
export const receiveWebhook = (req, res) => {
  if (!verifyMetaSignature(req)) {
    return res.status(403).json({ success: false, error: 'Invalid webhook signature' });
  }

  res.status(200).json({ received: true });

  const body = req.body;
  if (body?.object !== 'whatsapp_business_account') return;

  setImmediate(async () => {
    try {
      for (const entry of body.entry || []) {
        for (const change of entry.changes || []) {
          const val = change?.value;
          const messages = val?.messages || [];
          const contacts = val?.contacts || [];
          const profileName = contacts[0]?.profile?.name || '';

          for (const msg of messages) {
            const interactiveId =
              msg?.interactive?.button_reply?.id || msg?.interactive?.list_reply?.id || null;
            const textBody =
              msg?.text?.body ||
              msg?.interactive?.button_reply?.title ||
              msg?.interactive?.list_reply?.title ||
              '';

            await processInboundWhatsAppMessage({
              phone: msg.from,
              messageId: msg.id,
              type: msg.type || 'text',
              text: textBody,
              interactiveId,
              audioMediaId: msg?.audio?.id || null,
              audioMimeType: msg?.audio?.mime_type || 'audio/ogg',
              profileName,
              dryRun: false,
            });
          }
        }
      }
    } catch (err) {
      console.error('[whatsapp-bot] Async webhook processing error:', err);
    }
  });
};

/**
 * Clean auto-refreshing browser page to scan the Baileys WhatsApp QR code.
 */
export const renderQrPage = (_req, res) => {
  if (env.isProd) {
    return res.status(403).send('QR setup page is disabled in production');
  }
  if (getActiveProvider() !== 'baileys') {
    return res.status(400).send('WHATSAPP_PROVIDER is not set to "baileys"');
  }

  const st = getBaileysStatus();
  const autoRefresh = st.connected ? '' : '<meta http-equiv="refresh" content="4">';

  let bodyHtml = '';
  if (st.connected) {
    bodyHtml = `
      <div class="badge ok">CONNECTED</div>
      <h2>WhatsApp Bot is Live!</h2>
      <p>Linked account: <strong>${st.user?.name || 'WhatsApp'}</strong> (${st.user?.id || ''})</p>
      <p>Send <strong>Hi</strong> from any other phone to this WhatsApp number to test booking.</p>
      <form method="POST" action="/api/v1/webhooks/whatsapp/logout">
        <button type="submit" class="btn danger">Disconnect &amp; Re-Link New Number</button>
      </form>
    `;
  } else if (st.qrDataUrl) {
    bodyHtml = `
      <div class="badge warn">WAITING FOR SCAN</div>
      <h2>Scan with WhatsApp</h2>
      <img src="${st.qrDataUrl}" alt="WhatsApp QR Code" width="300" height="300" />
      <ol>
        <li>Open <strong>WhatsApp</strong> on your phone</li>
        <li>Tap <strong>⋮ Menu / Settings → Linked Devices → Link a Device</strong></li>
        <li>Scan this QR code (auto-refreshes every 4s)</li>
      </ol>
    `;
  } else {
    bodyHtml = `
      <div class="badge info">${st.status}</div>
      <h2>Starting WhatsApp Connection...</h2>
      <p>Generating QR code. This page refreshes automatically in 4 seconds.</p>
      ${st.lastError ? `<p class="err">Note: ${st.lastError}</p>` : ''}
      ${st.status === 'LOGGED_OUT' ? '<form method="POST" action="/api/v1/webhooks/whatsapp/logout"><button type="submit" class="btn">Generate Fresh QR Code</button></form>' : ''}
    `;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  ${autoRefresh}
  <title>Dharti ERP — WhatsApp QR Link</title>
  <style>
    body { font-family: Inter, system-ui, sans-serif; background: #F6F8F4; color: #172B22; display: flex; min-height: 100vh; align-items: center; justify-content: center; margin: 0; padding: 16px; }
    .card { background: #fff; border: 1px solid #E2E8E0; border-radius: 14px; max-width: 420px; width: 100%; padding: 28px; text-align: center; box-shadow: 0 4px 16px rgba(23,63,53,.08); }
    .badge { display: inline-block; padding: 4px 12px; border-radius: 99px; font-size: 11px; font-weight: 700; letter-spacing: .04em; margin-bottom: 12px; }
    .ok { background: #dcfce7; color: #166534; }
    .warn { background: #fef3c7; color: #92400e; }
    .info { background: #dbeafe; color: #1e40af; }
    h2 { margin: 4px 0 12px; font-size: 20px; }
    img { border: 1px solid #E2E8E0; border-radius: 10px; background: #fff; margin: 8px auto; display: block; }
    ol { text-align: left; font-size: 13px; color: #475569; line-height: 1.7; padding-left: 20px; }
    p { font-size: 13px; color: #475569; line-height: 1.5; }
    .err { color: #b91c1c; background: #fef2f2; padding: 8px 10px; border-radius: 8px; }
    .btn { margin-top: 14px; background: #287A50; color: #fff; border: 0; padding: 10px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; }
    .danger { background: #DC2626; }
  </style>
</head>
<body>
  <div class="card">
    <div style="font-size:12px;color:#287A50;font-weight:700;margin-bottom:10px;">DHARTI AGRI RENTALS</div>
    ${bodyHtml}
  </div>
</body>
</html>`);
};

export const logoutWhatsApp = asyncHandler(async (_req, res) => {
  if (env.isProd) {
    throw Errors.forbidden('Logout endpoint is disabled in production', 'LOGOUT_DISABLED');
  }
  await logoutBaileysBot();
  if (_req.headers.accept?.includes('text/html')) {
    return res.redirect('/api/v1/webhooks/whatsapp/qr');
  }
  return sendSuccess(res, { restarting: true }, 'WhatsApp session cleared. Fresh QR generating...');
});

/**
 * Non-secret status endpoint for quick setup checks.
 */
export const getBotStatus = asyncHandler(async (_req, res) => {
  const tables = await getTableStatus();
  const provider = getActiveProvider();
  const baileys = provider === 'baileys' ? getBaileysStatus() : null;
  return sendSuccess(
    res,
    {
      provider,
      apiVersion: env.WHATSAPP_API_VERSION,
      whatsappConfigured: isWhatsAppConfigured(),
      baileys: baileys
        ? { status: baileys.status, connected: baileys.connected, qrReady: baileys.qrReady, user: baileys.user, lastError: baileys.lastError }
        : null,
      qrUrl: provider === 'baileys' && !env.isProd ? '/api/v1/webhooks/whatsapp/qr' : null,
      voiceTranscriptionConfigured: isVoiceTranscriptionConfigured(),
      simulatorEnabled: !env.isProd,
      tables,
    },
    'WhatsApp chatbot status loaded'
  );
});

/**
 * Development-only webhook simulator (`!env.isProd`).
 */
export const simulateMessage = asyncHandler(async (req, res) => {
  if (env.isProd) {
    throw Errors.forbidden('Simulator endpoint is disabled in production', 'SIMULATOR_DISABLED');
  }
  const { phone, type = 'text', text = '', interactiveId = null, audioTranscript = null, profileName = 'Test Farmer', sendLive = false } =
    req.body || {};

  if (!phone) {
    throw Errors.badRequest('phone is required');
  }

  const result = await processInboundWhatsAppMessage({
    phone,
    messageId: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    text,
    interactiveId,
    audioTranscriptOverride: audioTranscript,
    profileName,
    dryRun: !sendLive,
  });

  return sendSuccess(res, result, 'Simulated WhatsApp message processed');
});
