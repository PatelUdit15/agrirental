import { env } from '../../config/env.js';

export function isVoiceTranscriptionConfigured() {
  return Boolean(env.GROQ_API_KEY);
}

/**
 * Optional free-tier voice-note transcription using Groq Whisper (`whisper-large-v3`).
 * Gracefully skips when `GROQ_API_KEY` is not set.
 */
export async function transcribeVoiceNote({ buffer, mimeType = 'audio/ogg', language = 'hi' }) {
  if (!isVoiceTranscriptionConfigured()) {
    return { ok: false, reason: 'GROQ_API_KEY_NOT_CONFIGURED' };
  }

  const ext = mimeType.includes('mpeg') ? 'mp3' : mimeType.includes('mp4') ? 'm4a' : 'ogg';
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), `voice-note.${ext}`);
  form.append('model', 'whisper-large-v3');
  if (language === 'hi' || language === 'en') {
    form.append('language', language);
  }
  form.append('response_format', 'json');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.warn('[whatsapp-bot] Groq Whisper failed:', res.status, errText);
    return { ok: false, reason: `GROQ_HTTP_${res.status}` };
  }

  const data = await res.json().catch(() => ({}));
  const text = String(data?.text || '').trim();
  if (!text) {
    return { ok: false, reason: 'EMPTY_TRANSCRIPT' };
  }
  return { ok: true, text };
}
