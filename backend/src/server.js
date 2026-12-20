import { env } from './config/env.js';
import { disconnectDb } from './config/db.js';
import { closeInspectionPool } from './modules/integrations/upstreamAdapter.js';
import { createApp } from './app.js';
import { closeBaileysBot, startBaileysBot } from './modules/whatsapp-bot/whatsapp.baileys.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`Dharti ERP backend listening on http://localhost:${env.PORT}/api/v1`);
  if (env.WHATSAPP_PROVIDER === 'baileys') {
    console.log(
      `[whatsapp-baileys] Initializing... Scan QR at http://localhost:${env.PORT}/api/v1/webhooks/whatsapp/qr`
    );
    startBaileysBot().catch((err) => console.error('[whatsapp-baileys] Start error:', err));
  }
});

let shuttingDown = false;

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out after 10s, forcing exit.');
    process.exit(exitCode || 1);
  }, 10000);
  forceTimer.unref?.();

  server.close(async () => {
    try {
      await closeBaileysBot();
      await closeInspectionPool();
      await disconnectDb();
    } catch (err) {
      console.error('Error during graceful shutdown cleanup:', err);
      exitCode = exitCode || 1;
    } finally {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
  shutdown('unhandledRejection', 1);
});
