-- ============================================================================
-- NutriScan Supabase Migration 003: Fresh Supabase Auth, Strict Multi-Tenant RLS & Per-User Storage Security
-- ============================================================================

-- 1. Ensure supabase_user_id column exists on public.profiles linked to auth.users
ALTER TABLE public.profiles 
  ADD COLUMN IF NOT EXISTS supabase_user_id UUID UNIQUE;

CREATE INDEX IF NOT EXISTS idx_profiles_supabase_user_id 
  ON public.profiles(supabase_user_id) 
  WHERE supabase_user_id IS NOT NULL;

-- 2. Make legacy clerk_user_id nullable (fresh users do not have a Clerk ID)
ALTER TABLE public.profiles 
  ALTER COLUMN clerk_user_id DROP NOT NULL;

-- 3. Security Definer Helper Function
-- Securely resolves authenticated Supabase user (auth.uid()) to their internal profile UUID
-- Prevents recursive RLS evaluation, eliminates search-path hijacking, and runs STABLE in memory
CREATE OR REPLACE FUNCTION public.get_auth_profile_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE supabase_user_id = auth.uid() LIMIT 1;
$$;

-- Revoke execution from PUBLIC (anon) and grant strictly to authenticated and service_role
REVOKE EXECUTE ON FUNCTION public.get_auth_profile_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_auth_profile_id() TO authenticated, service_role;

-- 4. Enable Row Level Security across all user data tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hydration_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorite_meals ENABLE ROW LEVEL SECURITY;

-- 5. Drop any overly permissive or legacy table policies
DROP POLICY IF EXISTS "Backend API profiles access" ON public.profiles;
DROP POLICY IF EXISTS "Backend API preferences access" ON public.user_preferences;
DROP POLICY IF EXISTS "Backend API meals access" ON public.meals;
DROP POLICY IF EXISTS "Backend API hydration access" ON public.hydration_logs;
DROP POLICY IF EXISTS "Backend API favorites access" ON public.favorite_meals;
DROP POLICY IF EXISTS "Users can access their own profile via Supabase Auth" ON public.profiles;
DROP POLICY IF EXISTS "Users can access their own meals via Supabase Auth" ON public.meals;
DROP POLICY IF EXISTS "Users can access their own preferences via Supabase Auth" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can access their own hydration via Supabase Auth" ON public.hydration_logs;
DROP POLICY IF EXISTS "Users can access their own favorites via Supabase Auth" ON public.favorite_meals;

-- 6. Strict Multi-Tenant Database RLS Policies
-- Profiles: Authenticated users can only access their own profile row
CREATE POLICY "Users can access their own profile via Supabase Auth"
  ON public.profiles
  FOR ALL
  TO authenticated
  USING (supabase_user_id = auth.uid())
  WITH CHECK (supabase_user_id = auth.uid());

-- Meals: Bound strictly to user's resolved profile UUID
CREATE POLICY "Users can access their own meals via Supabase Auth"
  ON public.meals
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

-- Preferences: Bound strictly to user's resolved profile UUID
CREATE POLICY "Users can access their own preferences via Supabase Auth"
  ON public.user_preferences
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

-- Hydration: Bound strictly to user's resolved profile UUID
CREATE POLICY "Users can access their own hydration via Supabase Auth"
  ON public.hydration_logs
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

-- Favorites: Bound strictly to user's resolved profile UUID
CREATE POLICY "Users can access their own favorites via Supabase Auth"
  ON public.favorite_meals
  FOR ALL
  TO authenticated
  USING (user_id = public.get_auth_profile_id())
  WITH CHECK (user_id = public.get_auth_profile_id());

-- 7. Ensure Storage Buckets are Strictly Private
UPDATE storage.buckets SET public = false WHERE id IN ('food-images', 'user-avatars');

-- 8. Drop All Existing Permissive Bucket-Wide Storage Policies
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

-- 9. Strict Per-User Storage Authorization for food-images
-- Path Convention: {profile_id}/{timestamp}_{uuid}.{ext}
-- An authenticated user can ONLY access files where the top-level folder matches their resolved profile UUID

-- 9a. SELECT: Only download/view own food images
CREATE POLICY "Users can view own food images"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 9b. INSERT: Only upload to own profile folder
CREATE POLICY "Users can upload own food images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 9c. UPDATE: Only modify/move within own profile folder
CREATE POLICY "Users can update own food images"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  )
  WITH CHECK (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 9d. DELETE: Only delete own food images
CREATE POLICY "Users can delete own food images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'food-images'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 10. Strict Per-User Storage Authorization for user-avatars
-- Path Convention: {profile_id}/avatar_{timestamp}.{ext}

-- 10a. SELECT: Only view own avatar
CREATE POLICY "Users can view own avatar"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 10b. INSERT: Only upload avatar to own profile folder
CREATE POLICY "Users can upload own avatar"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 10c. UPDATE: Only update avatar in own profile folder
CREATE POLICY "Users can update own avatar"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  )
  WITH CHECK (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );

-- 10d. DELETE: Only delete own avatar
CREATE POLICY "Users can delete own avatar"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'user-avatars'
    AND (storage.foldername(name))[1] = public.get_auth_profile_id()::text
  );
