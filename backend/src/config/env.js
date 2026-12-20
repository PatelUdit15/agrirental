import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(24, 'JWT_ACCESS_SECRET must be at least 24 chars'),
  JWT_REFRESH_SECRET: z.string().min(24, 'JWT_REFRESH_SECRET must be at least 24 chars'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  TIMEZONE: z.string().default('Asia/Kolkata'),
  UPLOAD_DIR: z.string().default('./uploads'),
  CLOUDINARY_URL: z.string().optional().default(''),
  CLOUDINARY_FOLDER: z.string().default('dharti-erp'),
  WHATSAPP_PROVIDER: z.enum(['baileys', 'meta']).default('baileys'),
  WHATSAPP_API_VERSION: z.string().default('v25.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(''),
  WHATSAPP_ACCESS_TOKEN: z.string().optional().default(''),
  WHATSAPP_VERIFY_TOKEN: z.string().optional().default(''),
  WHATSAPP_APP_SECRET: z.string().optional().default(''),
  GROQ_API_KEY: z.string().optional().default(''),
  ENABLE_DEV_SEED_SAMPLES: z.string().optional().default('false'),
  SEED_DEFAULT_ADMIN_EMAIL: z.string().email().default('admin@dhartierp.local'),
  SEED_DEFAULT_ADMIN_PASSWORD: z.string().min(8).default('ChangeMe@12345'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

if (parsed.data.NODE_ENV === 'production') {
  if (parsed.data.SEED_DEFAULT_ADMIN_PASSWORD === 'ChangeMe@12345') {
    console.error('SECURITY ERROR: Default SEED_DEFAULT_ADMIN_PASSWORD ("ChangeMe@12345") must not be used in production.');
    process.exit(1);
  }
  if (parsed.data.JWT_ACCESS_SECRET === parsed.data.JWT_REFRESH_SECRET) {
    console.error('SECURITY ERROR: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production.');
    process.exit(1);
  }
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  corsOrigins: parsed.data.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
};
