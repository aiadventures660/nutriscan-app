-- ============================================================================
-- NutriScan Supabase Migration 003: Fresh Supabase Auth Setup & Strict Multi-Tenant RLS
-- ============================================================================

-- 1. Ensure supabase_user_id column exists on public.profiles
ALTER TABLE public.profiles 
  ADD COLUMN IF NOT EXISTS supabase_user_id UUID UNIQUE;

CREATE INDEX IF NOT EXISTS idx_profiles_supabase_user_id 
  ON public.profiles(supabase_user_id) 
  WHERE supabase_user_id IS NOT NULL;

-- 2. Make legacy clerk_user_id nullable (new Supabase users do not have a Clerk ID)
ALTER TABLE public.profiles 
  ALTER COLUMN clerk_user_id DROP NOT NULL;

-- 3. Enable Row Level Security across all user data tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hydration_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorite_meals ENABLE ROW LEVEL SECURITY;

-- 4. Clean up any overly permissive legacy policies
DROP POLICY IF EXISTS "Backend API profiles access" ON public.profiles;
DROP POLICY IF EXISTS "Backend API preferences access" ON public.user_preferences;
DROP POLICY IF EXISTS "Backend API meals access" ON public.meals;
DROP POLICY IF EXISTS "Backend API hydration access" ON public.hydration_logs;
DROP POLICY IF EXISTS "Backend API favorites access" ON public.favorite_meals;

-- 5. Strict User Isolation RLS Policies
-- Authenticated Supabase users can ONLY access rows mapped to their auth.uid()
-- Historical profiles (where supabase_user_id IS NULL) are completely inaccessible
DROP POLICY IF EXISTS "Users can access their own profile via Supabase Auth" ON public.profiles;
CREATE POLICY "Users can access their own profile via Supabase Auth"
  ON public.profiles
  FOR ALL
  TO authenticated
  USING (supabase_user_id = auth.uid())
  WITH CHECK (supabase_user_id = auth.uid());

DROP POLICY IF EXISTS "Users can access their own meals via Supabase Auth" ON public.meals;
CREATE POLICY "Users can access their own meals via Supabase Auth"
  ON public.meals
  FOR ALL
  TO authenticated
  USING (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()))
  WITH CHECK (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()));

DROP POLICY IF EXISTS "Users can access their own preferences via Supabase Auth" ON public.user_preferences;
CREATE POLICY "Users can access their own preferences via Supabase Auth"
  ON public.user_preferences
  FOR ALL
  TO authenticated
  USING (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()))
  WITH CHECK (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()));

DROP POLICY IF EXISTS "Users can access their own hydration via Supabase Auth" ON public.hydration_logs;
CREATE POLICY "Users can access their own hydration via Supabase Auth"
  ON public.hydration_logs
  FOR ALL
  TO authenticated
  USING (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()))
  WITH CHECK (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()));

DROP POLICY IF EXISTS "Users can access their own favorites via Supabase Auth" ON public.favorite_meals;
CREATE POLICY "Users can access their own favorites via Supabase Auth"
  ON public.favorite_meals
  FOR ALL
  TO authenticated
  USING (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()))
  WITH CHECK (user_id IN (SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid()));

-- 6. Storage Policies: Enforce authenticated user access on private buckets
DROP POLICY IF EXISTS "Authenticated users access food-images" ON storage.objects;
CREATE POLICY "Authenticated users access food-images"
  ON storage.objects
  FOR ALL
  TO authenticated, service_role
  USING (bucket_id = 'food-images')
  WITH CHECK (bucket_id = 'food-images');

DROP POLICY IF EXISTS "Authenticated users access user-avatars" ON storage.objects;
CREATE POLICY "Authenticated users access user-avatars"
  ON storage.objects
  FOR ALL
  TO authenticated, service_role
  USING (bucket_id = 'user-avatars')
  WITH CHECK (bucket_id = 'user-avatars');
