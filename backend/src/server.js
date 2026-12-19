import { env } from './config/env.js';
import { disconnectDb } from './config/db.js';
import { closeInspectionPool } from './modules/integrations/upstreamAdapter.js';
import { createApp } from './app.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`Dharti ERP backend listening on http://localhost:${env.PORT}/api/v1`);
});

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await closeInspectionPool();
    await disconnectDb();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
