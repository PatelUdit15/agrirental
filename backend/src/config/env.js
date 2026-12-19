import 'dotenv/config';

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'dev-only-access-secret',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-only-refresh-secret',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  enableDevAdapters: process.env.ENABLE_DEV_ADAPTERS !== 'false',
  defaultTravelFallbackMinutes: Number(process.env.DEFAULT_TRAVEL_FALLBACK_MINUTES || 30),
  defaultSetupMinutes: Number(process.env.DEFAULT_SETUP_MINUTES || 15),
  timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata',
};

