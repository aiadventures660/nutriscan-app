BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'food-images', 'food-images', false, 10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The Clerk-authenticated API verifies ownership and signs URLs with its server key.
-- Restrict direct clients even if older permissive policies are still present.
DROP POLICY IF EXISTS "Food images require server access" ON storage.objects;
CREATE POLICY "Food images require server access"
  ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'food-images')
  WITH CHECK (bucket_id <> 'food-images');

COMMIT;
