-- ============================================================================
-- NutriScan Pro: Complete Staging Environment Setup
-- Includes Base Schema + Storage Buckets + Migration 003 Hardened RLS & Policies
-- ============================================================================

-- 1. Enable Required Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Base Tables
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clerk_user_id TEXT UNIQUE,
    supabase_user_id UUID UNIQUE,
    email TEXT NOT NULL,
    name TEXT,
    profile_image_url TEXT,
    age INT CHECK (age IS NULL OR (age >= 10 AND age <= 120)),
    gender TEXT CHECK (gender IS NULL OR gender IN ('male', 'female', 'other', 'prefer_not_to_say')),
    height_cm NUMERIC(5, 2) CHECK (height_cm IS NULL OR (height_cm > 40 AND height_cm < 280)),
    weight_kg NUMERIC(5, 2) CHECK (weight_kg IS NULL OR (weight_kg > 20 AND weight_kg < 400)),
    activity_level TEXT CHECK (activity_level IS NULL OR activity_level IN ('sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extra_active')),
    goal TEXT CHECK (goal IS NULL OR goal IN ('healthy_lifestyle', 'lose_weight', 'build_muscle', 'keto_low_carb', 'maintain_weight')),
    target_calories NUMERIC(7, 2) DEFAULT 2000.0,
    target_protein NUMERIC(6, 2) DEFAULT 100.0,
    target_carbs NUMERIC(6, 2) DEFAULT 250.0,
    target_fat NUMERIC(6, 2) DEFAULT 65.0,
    target_water_ml INT DEFAULT 2500,
    streak_days INT DEFAULT 0,
    total_scans INT DEFAULT 0,
    dietary_restrictions JSONB DEFAULT '[]'::jsonb,
    allergies JSONB DEFAULT '[]'::jsonb,
    health_conditions JSONB DEFAULT '[]'::jsonb,
    medications JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_supabase_user_id ON public.profiles(supabase_user_id) WHERE supabase_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_clerk_user_id ON public.profiles(clerk_user_id);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);

CREATE TABLE IF NOT EXISTS public.user_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE UNIQUE,
    notifications_enabled BOOLEAN DEFAULT TRUE,
    daily_reminders BOOLEAN DEFAULT TRUE,
    reminder_time TEXT DEFAULT '08:00',
    units TEXT DEFAULT 'metric',
    language TEXT DEFAULT 'en',
    data_analytics BOOLEAN DEFAULT TRUE,
    ai_suggestions BOOLEAN DEFAULT TRUE,
    theme TEXT DEFAULT 'system',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_preferences_user_id ON public.user_preferences(user_id);

CREATE TABLE IF NOT EXISTS public.meals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    meal_type TEXT CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner', 'Snack')) DEFAULT 'Lunch',
    image_url TEXT,
    storage_path TEXT,
    logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    calories NUMERIC(7, 2) NOT NULL DEFAULT 0.0,
    protein NUMERIC(6, 2) NOT NULL DEFAULT 0.0,
    carbs NUMERIC(6, 2) NOT NULL DEFAULT 0.0,
    fat NUMERIC(6, 2) NOT NULL DEFAULT 0.0,
    fiber NUMERIC(6, 2) DEFAULT 0.0,
    sugar NUMERIC(6, 2) DEFAULT 0.0,
    sodium NUMERIC(7, 2) DEFAULT 0.0,
    health_score TEXT,
    recommendations TEXT,
    nova_group INT DEFAULT 1 CHECK (nova_group >= 1 AND nova_group <= 4),
    barcode TEXT,
    is_favorite BOOLEAN DEFAULT FALSE,
    item_count INT DEFAULT 1,
    unit_name TEXT DEFAULT 'serving',
    serving_size TEXT DEFAULT '1 serving',
    unit_weight_grams NUMERIC(7, 2) DEFAULT 100.0,
    ingredients JSONB DEFAULT '[]'::jsonb,
    additives JSONB DEFAULT '[]'::jsonb,
    allergens JSONB DEFAULT '[]'::jsonb,
    vitamins_minerals JSONB DEFAULT '[]'::jsonb,
    is_ai_estimate BOOLEAN DEFAULT TRUE,
    user_edited BOOLEAN DEFAULT FALSE,
    raw_nutrition_info TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_meals_user_id_logged_at ON public.meals(user_id, logged_at DESC);
CREATE INDEX IF NOT EXISTS idx_meals_meal_type ON public.meals(user_id, meal_type);

CREATE TABLE IF NOT EXISTS public.hydration_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    amount_ml INT NOT NULL CHECK (amount_ml > 0),
    logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hydration_logs_user_logged_at ON public.hydration_logs(user_id, logged_at DESC);

CREATE TABLE IF NOT EXISTS public.favorite_meals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    subtitle TEXT,
    calories NUMERIC(7, 2) DEFAULT 0.0,
    protein NUMERIC(6, 2) DEFAULT 0.0,
    carbs NUMERIC(6, 2) DEFAULT 0.0,
    fat NUMERIC(6, 2) DEFAULT 0.0,
    meal_data JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_favorite_meals_user_id ON public.favorite_meals(user_id);

CREATE TABLE IF NOT EXISTS public.food_alternatives (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    original_food_name TEXT NOT NULL,
    alternative_name TEXT NOT NULL,
    calories NUMERIC(7, 2),
    protein NUMERIC(6, 2),
    carbs NUMERIC(6, 2),
    fat NUMERIC(6, 2),
    reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_food_alternatives_original ON public.food_alternatives(LOWER(original_food_name));

-- 3. Storage Buckets (Strictly Private)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES 
  ('food-images', 'food-images', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
  ('user-avatars', 'user-avatars', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET 
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 4. Helper Function (SECURITY DEFINER with hardened search_path)
CREATE OR REPLACE FUNCTION public.get_auth_profile_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid() LIMIT 1;
$$;

-- Security Hardening: Revoke public execution, grant only to authenticated and service_role
REVOKE EXECUTE ON FUNCTION public.get_auth_profile_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_auth_profile_id() TO authenticated, service_role;

-- 5. Enable Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hydration_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorite_meals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_alternatives ENABLE ROW LEVEL SECURITY;

-- Drop any legacy permissive policies
DROP POLICY IF EXISTS "Backend API profiles access" ON public.profiles;
DROP POLICY IF EXISTS "Backend API preferences access" ON public.user_preferences;
DROP POLICY IF EXISTS "Backend API meals access" ON public.meals;
DROP POLICY IF EXISTS "Backend API hydration access" ON public.hydration_logs;
DROP POLICY IF EXISTS "Backend API favorites access" ON public.favorite_meals;
DROP POLICY IF EXISTS "Backend API alternatives access" ON public.food_alternatives;
DROP POLICY IF EXISTS "Users can access their own profile via Supabase Auth" ON public.profiles;
DROP POLICY IF EXISTS "Users can access their own meals via Supabase Auth" ON public.meals;
DROP POLICY IF EXISTS "Users can access their own preferences via Supabase Auth" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can access their own hydration via Supabase Auth" ON public.hydration_logs;
DROP POLICY IF EXISTS "Users can access their own favorites via Supabase Auth" ON public.favorite_meals;

-- 6. Strict Multi-Tenant Table Policies
CREATE POLICY "Users can access their own profile via Supabase Auth"
  ON public.profiles
  FOR ALL
  TO authenticated
  USING (supabase_user_id = auth.uid())
  WITH CHECK (supabase_user_id = auth.uid());

CREATE POLICY "Users can access their own meals via Supabase Auth"
  ON public.meals
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

CREATE POLICY "Users can access their own preferences via Supabase Auth"
  ON public.user_preferences
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

CREATE POLICY "Users can access their own hydration via Supabase Auth"
  ON public.hydration_logs
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

CREATE POLICY "Users can access their own favorites via Supabase Auth"
  ON public.favorite_meals
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

CREATE POLICY "Anyone can read food alternatives"
  ON public.food_alternatives
  FOR SELECT
  TO authenticated
  USING (true);

-- 7. Drop Legacy Storage Policies
DROP POLICY IF EXISTS "Private bucket access for food-images" ON storage.objects;
DROP POLICY IF EXISTS "Private bucket access for user-avatars" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users access food-images" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users access user-avatars" ON storage.objects;
DROP POLICY IF EXISTS "Users can view own food images" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload own food images" ON storage.objects;
DROP POLICY IF EXISTS "Users can update own food images" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete own food images" ON storage.objects;
DROP POLICY IF EXISTS "Users can view own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can update own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete own avatar" ON storage.objects;

-- 8. Strict Per-User Storage Policies for food-images
CREATE POLICY "Users can view own food images"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

CREATE POLICY "Users can upload own food images"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

CREATE POLICY "Users can update own food images"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  )
  WITH CHECK (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

CREATE POLICY "Users can delete own food images"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 9. Strict Per-User Storage Policies for user-avatars
CREATE POLICY "Users can view own avatar"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

CREATE POLICY "Users can upload own avatar"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

CREATE POLICY "Users can update own avatar"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  )
  WITH CHECK (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

CREATE POLICY "Users can delete own avatar"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 10. Sample Historical Clerk User for Isolation Verification Testing
INSERT INTO public.profiles (
    id, clerk_user_id, supabase_user_id, email, name, target_calories
) VALUES (
    'a0000000-0000-0000-0000-000000000001',
    'clerk_historical_staging_demo_user',
    NULL,
    'legacy.clerk.user@nutriscan-test.internal',
    'Historical Clerk User',
    2100.0
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.meals (
    id, user_id, name, calories, protein, carbs, fat, meal_type
) VALUES (
    'b0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000001',
    'Historical Clerk Confidential Meal',
    650.0,
    35.0,
    70.0,
    22.0,
    'Lunch'
) ON CONFLICT (id) DO NOTHING;
