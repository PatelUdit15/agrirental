import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  makeWASocket,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  downloadMediaMessage,
} from '@whiskeysockets/baileys';
import { registerWhatsAppTransport } from './whatsapp.client.js';
import { processInboundWhatsAppMessage } from './whatsapp.stateMachine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTH_DIR = path.resolve(__dirname, '../../../.baileys_auth');

const logger = pino({ level: 'silent' });

let sock = null;
let status = 'DISCONNECTED'; // DISCONNECTED | CONNECTING | QR_READY | CONNECTED | LOGGED_OUT
let qrDataUrl = null;
let connectedUser = null;
let lastError = null;
let reconnectTimer = null;
let starting = false;
const jidByPhone = new Map();

function resolvePhoneDigits(msg) {
  const alt = msg?.key?.remoteJidAlt || '';
  const jid = msg?.key?.remoteJid || '';
  // Prefer phone-number JID over @lid for matching farmers & saving inquiries.phone
  const source = alt.includes('@s.whatsapp.net') ? alt : jid;
  return String(source).split('@')[0].split(':')[0].replace(/\D/g, '');
}

function extractTextFromBaileysMessage(content) {
  if (!content) return '';
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.buttonsResponseMessage?.selectedDisplayText ||
    content.listResponseMessage?.title ||
    content.templateButtonReplyMessage?.selectedDisplayText ||
    ''
  ).trim();
}

function toTargetJid(target) {
  const raw = String(target || '').trim();
  if (raw.includes('@')) return raw;
  const digits = raw.replace(/\D/g, '');
  return jidByPhone.get(digits) || `${digits}@s.whatsapp.net`;
}

export function getBaileysStatus() {
  return {
    status,
    connected: status === 'CONNECTED',
    qrReady: Boolean(qrDataUrl && status === 'QR_READY'),
    qrDataUrl: status === 'QR_READY' ? qrDataUrl : null,
    user: connectedUser,
    lastError,
  };
}

// Register outbound transport with whatsapp.client.js immediately
registerWhatsAppTransport({
  isReady: () => Boolean(sock && status === 'CONNECTED'),
  sendText: async (to, text) => {
    if (!sock || status !== 'CONNECTED') {
      return { ok: false, reason: `BAILEYS_${status}` };
    }
    const jid = toTargetJid(to);
    try {
      const result = await sock.sendMessage(jid, { text });
      return { ok: true, dryRun: false, data: { id: result?.key?.id, jid } };
    } catch (err) {
      console.error('[whatsapp-baileys] sendMessage error:', err?.message || err);
      return { ok: false, reason: err?.message || 'BAILEYS_SEND_ERROR' };
    }
  },
});

export async function startBaileysBot() {
  if (starting || status === 'CONNECTED') return;
  starting = true;
  status = 'CONNECTING';
  lastError = null;

  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    sock = makeWASocket({
      version,
      auth: state,
      logger,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      browser: ['Dharti Agri Rentals', 'Chrome', '1.0'],
      syncFullHistory: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        status = 'QR_READY';
        qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 }).catch(() => null);
        const terminalQr = await QRCode.toString(qr, { type: 'terminal', small: true }).catch(() => '');
        console.log('\n[whatsapp-baileys] Scan this QR code in WhatsApp -> Linked Devices:');
        if (terminalQr) console.log(terminalQr);
        console.log('[whatsapp-baileys] Or open in browser: http://localhost:5000/api/v1/webhooks/whatsapp/qr\n');
      }

      if (connection === 'open') {
        status = 'CONNECTED';
        qrDataUrl = null;
        lastError = null;
        connectedUser = {
          id: sock?.user?.id || null,
          name: sock?.user?.name || null,
        };
        console.log(
          `[whatsapp-baileys] CONNECTED as ${connectedUser.name || ''} (${connectedUser.id || 'unknown'})`
        );
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        sock = null;
        connectedUser = null;

        if (loggedOut) {
          status = 'LOGGED_OUT';
          qrDataUrl = null;
          lastError = 'Device logged out from WhatsApp. Clear auth or visit /qr to link again.';
          console.warn('[whatsapp-baileys] Logged out. Call POST /api/v1/webhooks/whatsapp/logout to re-scan QR.');
          return;
        }

        status = 'DISCONNECTED';
        lastError = lastDisconnect?.error?.message || `Disconnected (code ${statusCode || 'unknown'})`;
        console.warn(`[whatsapp-baileys] Connection closed (${lastError}). Reconnecting in 3s...`);
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          startBaileysBot().catch((e) => console.error('[whatsapp-baileys] Reconnect error:', e));
        }, 3000);
        reconnectTimer.unref?.();
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      // Ignore historical sync batches — only handle live incoming messages
      if (type !== 'notify') return;

      for (const msg of messages || []) {
        try {
          const remoteJid = msg?.key?.remoteJid || '';
          // Only respond to direct 1:1 chats (ignore self, groups, channels, status broadcasts)
          if (msg?.key?.fromMe) continue;
          if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us') || remoteJid.endsWith('@newsletter')) {
            continue;
          }

          const content = msg.message?.ephemeralMessage?.message || msg.message;
          if (!content) continue;

          const phoneDigits = resolvePhoneDigits(msg);
          if (!phoneDigits) continue;
          jidByPhone.set(phoneDigits, remoteJid);

          const isAudio = Boolean(content.audioMessage);
          const text = extractTextFromBaileysMessage(content);

          if (!isAudio && !text) continue;

          let audioBuffer = null;
          let audioMimeType = 'audio/ogg';
          if (isAudio) {
            audioMimeType = content.audioMessage?.mimetype || 'audio/ogg';
            try {
              audioBuffer = await downloadMediaMessage(msg, 'buffer', {}, { logger });
            } catch (dlErr) {
              console.warn('[whatsapp-baileys] Audio download failed:', dlErr?.message);
            }
          }

          await processInboundWhatsAppMessage({
            phone: phoneDigits,
            replyToJid: remoteJid,
            messageId: msg.key?.id || null,
            type: isAudio ? 'audio' : 'text',
            text,
            audioBuffer,
            audioMimeType,
            profileName: msg.pushName || '',
            dryRun: false,
          });
        } catch (err) {
          console.error('[whatsapp-baileys] Inbound message error:', err);
        }
      }
    });
  } catch (err) {
    status = 'DISCONNECTED';
    lastError = err?.message || 'Failed to start Baileys socket';
    console.error('[whatsapp-baileys] Startup error:', err);
  } finally {
    starting = false;
  }
}

export async function logoutBaileysBot() {
  clearTimeout(reconnectTimer);
  try {
    if (sock) {
      await sock.logout().catch(() => {});
      sock.end?.();
    }
  } finally {
    sock = null;
    qrDataUrl = null;
    connectedUser = null;
    status = 'DISCONNECTED';
    try {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
  // Immediately start fresh socket so a new QR code appears
  setTimeout(() => {
    startBaileysBot().catch((e) => console.error('[whatsapp-baileys] Restart error:', e));
  }, 500);
}

export async function closeBaileysBot() {
  clearTimeout(reconnectTimer);
  try {
    sock?.end?.();
  } catch {
    // ignore
  }
  sock = null;
}
