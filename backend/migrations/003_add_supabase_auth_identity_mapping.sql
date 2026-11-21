-- ============================================================================
-- NutriScan Supabase Migration 003: Supabase Auth Identity Mapping & Dual-Auth Support
-- ============================================================================

-- 1. Add nullable supabase_user_id to public.profiles
ALTER TABLE public.profiles 
  ADD COLUMN IF NOT EXISTS supabase_user_id UUID UNIQUE;

CREATE INDEX IF NOT EXISTS idx_profiles_supabase_user_id 
  ON public.profiles(supabase_user_id) 
  WHERE supabase_user_id IS NOT NULL;

-- 2. Audit & Verification Mapping Table
CREATE TABLE IF NOT EXISTS public.auth_identity_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  clerk_user_id TEXT NOT NULL,
  supabase_user_id UUID NOT NULL,
  link_proof_type TEXT NOT NULL CHECK (link_proof_type IN ('verified_oauth_sub', 'dual_token_exchange', 'admin_preseed', 'email_otp_verified')),
  linked_at TIMESTAMPTZ DEFAULT NOW(),
  metadata JSONB DEFAULT '{}'::jsonb,
  CONSTRAINT uq_auth_identity_links_profile UNIQUE (profile_id),
  CONSTRAINT uq_auth_identity_links_supabase UNIQUE (supabase_user_id)
);

CREATE INDEX IF NOT EXISTS idx_auth_identity_links_clerk 
  ON public.auth_identity_links(clerk_user_id);
CREATE INDEX IF NOT EXISTS idx_auth_identity_links_supabase 
  ON public.auth_identity_links(supabase_user_id);

-- 3. Row Level Security updates for Supabase authenticated users:
ALTER TABLE public.auth_identity_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own identity link" ON public.auth_identity_links;
CREATE POLICY "Users can view their own identity link"
  ON public.auth_identity_links
  FOR SELECT
  TO authenticated
  USING (supabase_user_id = auth.uid());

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
