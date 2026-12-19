import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { sendSuccess, sendError } from './shared/apiResponse.js';
import { errorHandler } from './middleware/errorHandler.js';
import { prisma } from './config/prisma.js';
import { issueDevToken, DEV_USERS } from './adapters/daksh.auth.adapter.js';
import { bookingFleetRouter } from './modules/booking-fleet/routes.js';

export const app = express();

app.use(helmet());
app.use(
  cors({
    origin: env.corsOrigin === '*' ? true : [env.corsOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(morgan('dev'));

// Health Check (verifies live PostgreSQL connection)
app.get('/api/v1/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return sendSuccess(res, 'Dharti Agri Rentals API is healthy', {
      module: 'booking-fleet (Udit)',
      database: 'connected',
      timezone: env.timezone,
      devAdaptersEnabled: env.enableDevAdapters,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return sendError(res, 503, 'DB_UNAVAILABLE', `Database health check failed: ${err.message}`);
  }
});

// Dev-only auth session switcher (clearly labeled Daksh dev adapter)
if (env.enableDevAdapters) {
  app.get('/api/v1/dev-auth/users', (_req, res) => {
    return sendSuccess(res, 'Dev session users (Daksh auth adapter)', {
      users: DEV_USERS,
      isDevAdapter: true,
    });
  });

  app.post('/api/v1/dev-auth/token', (req, res, next) => {
    try {
      const data = issueDevToken(req.body?.userId);
      return sendSuccess(res, 'Dev JWT token issued', data);
    } catch (err) {
      return next(err);
    }
  });
}

// Mount Udit's Booking Manager & Fleet Manager routes under /api/v1
app.use('/api/v1', bookingFleetRouter);

// 404 handler
app.use((_req, res) => {
  return sendError(res, 404, 'ROUTE_NOT_FOUND', 'The requested API endpoint does not exist.');
});

// Global error handler
app.use(errorHandler);

