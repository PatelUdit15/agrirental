import { app } from './app.js';
import { env } from './config/env.js';
import { disconnectPrisma } from './config/prisma.js';

const server = app.listen(env.port, () => {
  console.log(`Dharti ERP Backend (Booking & Fleet — Udit) running on http://localhost:${env.port}/api/v1`);
  console.log(`Timezone: ${env.timezone} | Dev Adapters: ${env.enableDevAdapters}`);
});

async function shutdown(signal) {
  console.log(`${signal} received, shutting down gracefully...`);
  server.close(async () => {
    await disconnectPrisma();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

