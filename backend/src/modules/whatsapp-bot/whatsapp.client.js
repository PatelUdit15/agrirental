import { env } from '../../config/env.js';

// Registered by whatsapp.baileys.js when WHATSAPP_PROVIDER === 'baileys' (avoids circular imports)
let customTransport = null;

export function registerWhatsAppTransport(transport) {
  customTransport = transport;
}

export function getActiveProvider() {
  return env.WHATSAPP_PROVIDER || 'baileys';
}

function getGraphBaseUrl() {
  const version = (env.WHATSAPP_API_VERSION || 'v25.0').trim();
  return `https://graph.facebook.com/${version}`;
}

export function isWhatsAppConfigured() {
  if (getActiveProvider() === 'baileys') {
    return Boolean(customTransport?.isReady?.());
  }
  return Boolean(env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_ACCESS_TOKEN);
}

export function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function truncate(str, maxLen) {
  const s = String(str || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 1))}…`;
}

/**
 * Formats interactive buttons into clean numbered text for WhatsApp Web (Baileys).
 */
export function formatButtonsAsText(bodyText, buttons) {
  const lines = [String(bodyText || '').trim(), ''];
  buttons.slice(0, 10).forEach((b, i) => {
    lines.push(`${i + 1}. *${b.title}*`);
  });
  lines.push('', '_Reply with a number (e.g., 1)_');
  return lines.join('\n');
}

/**
 * Formats interactive list into clean numbered text for WhatsApp Web (Baileys).
 */
export function formatListAsText(bodyText, sections) {
  const lines = [String(bodyText || '').trim(), ''];
  let idx = 1;
  for (const sec of sections || []) {
    if (sec.title) lines.push(`*${sec.title}*`);
    for (const row of (sec.rows || []).slice(0, 10)) {
      const desc = row.description ? ` — ${row.description}` : '';
      lines.push(`${idx}. *${row.title}*${desc}`);
      idx += 1;
    }
  }
  lines.push('', '_Reply with a number (e.g., 1) or type the name_');
  return lines.join('\n');
}

async function postMetaMessage(payload, { dryRun = false } = {}) {
  if (dryRun || !env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_ACCESS_TOKEN) {
    return {
      ok: true,
      dryRun: true,
      reason: dryRun ? 'simulator' : 'WHATSAPP_NOT_CONFIGURED',
      payload,
    };
  }

  const url = `${getGraphBaseUrl()}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[whatsapp-bot] Graph API send error:', res.status, JSON.stringify(data));
    return { ok: false, status: res.status, error: data, payload };
  }
  return { ok: true, dryRun: false, data, payload };
}

export async function sendText(to, body, opts = {}) {
  const safeBody = truncate(body, 4096);
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalizePhoneDigits(to),
    type: 'text',
    text: { preview_url: false, body: safeBody },
  };

  if (opts.dryRun) {
    return { ok: true, dryRun: true, reason: 'simulator', payload };
  }

  if (getActiveProvider() === 'baileys' && customTransport?.sendText) {
    const res = await customTransport.sendText(opts.replyToJid || to, safeBody);
    return { ...res, payload };
  }

  return postMetaMessage(payload, opts);
}

/**
 * Sends Meta interactive reply buttons (or numbered text menu on Baileys).
 */
export async function sendButtons(to, bodyText, buttons, opts = {}) {
  const safeButtons = buttons.slice(0, 3).map((b) => ({
    type: 'reply',
    reply: {
      id: truncate(b.id, 256),
      title: truncate(b.title, 20),
    },
  }));

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalizePhoneDigits(to),
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: truncate(bodyText, 1024) },
      action: { buttons: safeButtons },
    },
  };

  if (opts.dryRun) {
    return { ok: true, dryRun: true, reason: 'simulator', payload };
  }

  if (getActiveProvider() === 'baileys' && customTransport?.sendText) {
    const formatted = formatButtonsAsText(bodyText, buttons);
    const res = await customTransport.sendText(opts.replyToJid || to, formatted);
    return { ...res, formattedText: formatted, payload };
  }

  return postMetaMessage(payload, opts);
}

/**
 * Sends Meta interactive list message (or numbered text menu on Baileys).
 */
export async function sendList(to, bodyText, buttonLabel, sections, opts = {}) {
  const safeSections = sections.map((sec) => ({
    title: truncate(sec.title || 'Options', 24),
    rows: (sec.rows || []).slice(0, 10).map((row) => ({
      id: truncate(row.id, 200),
      title: truncate(row.title, 24),
      ...(row.description ? { description: truncate(row.description, 72) } : {}),
    })),
  }));

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalizePhoneDigits(to),
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: truncate(bodyText, 1024) },
      action: {
        button: truncate(buttonLabel || 'Select', 20),
        sections: safeSections,
      },
    },
  };

  if (opts.dryRun) {
    return { ok: true, dryRun: true, reason: 'simulator', payload };
  }

  if (getActiveProvider() === 'baileys' && customTransport?.sendText) {
    const formatted = formatListAsText(bodyText, sections);
    const res = await customTransport.sendText(opts.replyToJid || to, formatted);
    return { ...res, formattedText: formatted, payload };
  }

  return postMetaMessage(payload, opts);
}

export async function downloadMedia(mediaId) {
  if (getActiveProvider() === 'baileys') {
    return { ok: false, reason: 'BAILEYS_USES_INLINE_BUFFER' };
  }
  if (!env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_ACCESS_TOKEN) {
    return { ok: false, reason: 'WHATSAPP_NOT_CONFIGURED' };
  }

  const metaRes = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` },
  });
  if (!metaRes.ok) {
    return { ok: false, reason: `MEDIA_META_HTTP_${metaRes.status}` };
  }
  const metaJson = await metaRes.json();
  if (!metaJson?.url) {
    return { ok: false, reason: 'MEDIA_URL_MISSING' };
  }

  const binRes = await fetch(metaJson.url, {
    headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` },
  });
  if (!binRes.ok) {
    return { ok: false, reason: `MEDIA_DOWNLOAD_HTTP_${binRes.status}` };
  }

  const arrayBuf = await binRes.arrayBuffer();
  return {
    ok: true,
    buffer: Buffer.from(arrayBuf),
    mimeType: metaJson.mime_type || 'audio/ogg',
    sha256: metaJson.sha256 || null,
  };
}
