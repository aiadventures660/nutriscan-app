import dotenv from 'dotenv';
import { z } from 'zod';

<<<<<<< HEAD
const defaultSupabaseUrl = 'https://uqzmlmxqrvxkdsasakmn.supabase.co';
const useStaging = process.env.NODE_ENV === 'staging' ||
  (process.env.NODE_ENV !== 'production' && process.env.USE_STAGING === 'true');

dotenv.config({ path: useStaging ? '.env.staging' : '.env' });
=======
import fs from 'fs';

const stagingPath = '.env.staging';
if (process.env.NODE_ENV === 'staging' || process.env.USE_STAGING === 'true' || (fs.existsSync(stagingPath) && !process.env.SUPABASE_URL)) {
  dotenv.config({ path: stagingPath });
} else {
  dotenv.config();
}
>>>>>>> origin/main

const envSchema = z.object({
  PORT: z.string().default('4000').transform((val) => parseInt(val, 10)),
  NODE_ENV: z.enum(['development', 'production', 'test', 'staging']).default('development'),
  
<<<<<<< HEAD
  // Clerk Authentication
  CLERK_PUBLISHABLE_KEY: z.string().min(1, 'CLERK_PUBLISHABLE_KEY is required'),
  CLERK_SECRET_KEY: z.string().min(1, 'CLERK_SECRET_KEY is required'),
  
  // Supabase
  SUPABASE_URL: z.string().url('SUPABASE_URL must be a valid URL').default(defaultSupabaseUrl),
=======
  // Supabase Database & Auth Configuration
  SUPABASE_URL: z.string().url('SUPABASE_URL must be a valid URL').default('https://uqzmlmxqrvxkdsasakmn.supabase.co'),
>>>>>>> origin/main
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .default(
      (process.env.SUPABASE_SERVICE_ROLE_KEY &&
        process.env.SUPABASE_SERVICE_ROLE_KEY !== 'placeholder_service_role_key')
        ? process.env.SUPABASE_SERVICE_ROLE_KEY
        : (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'placeholder_service_role_key')
    ),
  SUPABASE_STORAGE_BUCKET: z.string().default('food-images'),
  SUPABASE_AVATAR_BUCKET: z.string().default('user-avatars'),

  // Google Gemini AI
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.6-flash'),

  // USDA FoodData Central (server-side only)
  USDA_API_KEY: z.string().trim().default(''),
  
  // Security
  CORS_ORIGIN: z.string().default('*'),
  RATE_LIMIT_WINDOW_MS: z.string().default('900000').transform((val) => parseInt(val, 10)),
  RATE_LIMIT_MAX_REQUESTS: z.string().default('200').transform((val) => parseInt(val, 10)),
  AI_RATE_LIMIT_MAX_REQUESTS: z.string().default('50').transform((val) => parseInt(val, 10)),
});

export function isSupabaseServerKey(key: string): boolean {
  if (key.startsWith('sb_secret_') && key.length > 'sb_secret_'.length) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'service_role';
  } catch {
    return false;
  }
}

export const env = envSchema.parse({ ...process.env, NODE_ENV: useStaging ? 'staging' : process.env.NODE_ENV });

if (useStaging) {
  const stagingHost = new URL(env.SUPABASE_URL).hostname;
  if (!process.env.SUPABASE_URL || stagingHost === new URL(defaultSupabaseUrl).hostname) {
    throw new Error('Staging requires a separate SUPABASE_URL in .env.staging or the environment.');
  }
  if (!isSupabaseServerKey(process.env.SUPABASE_SERVICE_ROLE_KEY ?? '')) {
    throw new Error('Staging requires its own SUPABASE_SERVICE_ROLE_KEY.');
  }
}
