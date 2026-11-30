import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../services/db.service.js';
import { storageService } from '../services/storage.service.js';

console.log('--- RUNNING SUPABASE STORAGE SECURITY & AUTHORIZATION TEST SUITE ---');

async function runStorageSecurityTests() {
  const db = new DatabaseService();

  // Create User A and User B
  const userA_SbId = randomUUID();
  const userB_SbId = randomUUID();
  const legacyProfileId = randomUUID();

  const profileA = await db.createProfile({
    email: `usera_${Date.now()}@example.com`,
    name: 'User A',
    supabaseUserId: userA_SbId,
  });

  const profileB = await db.createProfile({
    email: `userb_${Date.now()}@example.com`,
    name: 'User B',
    supabaseUserId: userB_SbId,
  });

  // --------------------------------------------------------------------------
  // TEST 1: Storage Path Ownership Enforcement (Single Signed URL)
  // --------------------------------------------------------------------------
  console.log('Test 1: Storage path ownership enforcement (Single Signed URL)');
  const fileA = `${profileA.id}/meal_image_123.jpg`;
  const fileB = `${profileB.id}/confidential_scan_456.jpg`;

  // User A requesting User B's file must be rejected
  const crossUserSignedUrl = await storageService.getSignedUrl(fileB, 3600, profileA.id);
  assert.strictEqual(
    crossUserSignedUrl,
    null,
    'User A MUST NOT be able to generate signed URL for User B storage path'
  );
  console.log('  ✓ Cross-user signed URL request rejected (returned null)');

  // --------------------------------------------------------------------------
  // TEST 2: Batch Signed URL IDOR Prevention
  // --------------------------------------------------------------------------
  console.log('\nTest 2: Batch Signed URL IDOR Filtering');
  const batchPaths = [fileA, fileB, `local:${profileB.id}/local_hack.jpg`];
  const signedBatchMap = await storageService.getSignedUrls(batchPaths, 3600, profileA.id);

  assert.strictEqual(signedBatchMap.has(fileB), false, 'Batch signing MUST filter out User B path');
  assert.strictEqual(
    signedBatchMap.has(`local:${profileB.id}/local_hack.jpg`),
    false,
    'Batch signing MUST filter out local or foreign paths'
  );
  console.log('  ✓ Batch signed URL generation stripped all foreign and cross-tenant paths');

  // --------------------------------------------------------------------------
  // TEST 3: Historical Clerk File Inaccessibility
  // --------------------------------------------------------------------------
  console.log('\nTest 3: Historical Clerk File Inaccessibility');
  const historicalPath = `${legacyProfileId}/historical_clerk_meal.jpg`;
  
  // Neither User A nor User B can access historical file
  const historicalAccessA = await storageService.getSignedUrl(historicalPath, 3600, profileA.id);
  assert.strictEqual(historicalAccessA, null, 'User A MUST NOT access historical Clerk files');

  const historicalAccessB = await storageService.getSignedUrl(historicalPath, 3600, profileB.id);
  assert.strictEqual(historicalAccessB, null, 'User B MUST NOT access historical Clerk files');
  console.log('  ✓ Historical Clerk files are strictly inaccessible to all Supabase users');

  // --------------------------------------------------------------------------
  // TEST 4: Storage Path Directory Partitioning
  // --------------------------------------------------------------------------
  console.log('\nTest 4: Storage Path Directory Partitioning');
  const bufferA = Buffer.from('FAKE_IMAGE_DATA_USER_A');
  const uploadA = await storageService.uploadFoodImage(profileA.id, bufferA, 'image/jpeg');
  assert.ok(
    uploadA.storagePath.startsWith(`${profileA.id}/`) || uploadA.storagePath.startsWith(`local:${profileA.id}/`),
    'Upload path must begin with user profile UUID'
  );

  const bufferB = Buffer.from('FAKE_IMAGE_DATA_USER_B');
  const uploadB = await storageService.uploadFoodImage(profileB.id, bufferB, 'image/jpeg');
  assert.ok(
    uploadB.storagePath.startsWith(`${profileB.id}/`) || uploadB.storagePath.startsWith(`local:${profileB.id}/`),
    'Upload path must begin with user profile UUID'
  );

  assert.notStrictEqual(uploadA.storagePath, uploadB.storagePath, 'Storage paths must be strictly distinct');
  console.log('  ✓ Storage upload paths are strictly partitioned by profile UUID');

  // --------------------------------------------------------------------------
  // TEST 5: Storage RLS Policy Audit & Definition Integrity
  // --------------------------------------------------------------------------
  console.log('\nTest 5: Storage RLS Policy Audit & Definition Integrity');
  const migrationPath = path.resolve(__dirname, '../../migrations/003_add_supabase_auth_identity_mapping.sql');
  const migrationSql = fs.readFileSync(migrationPath, 'utf8');

  // Check that overly permissive policies are explicitly dropped
  assert.ok(migrationSql.includes('DROP POLICY IF EXISTS "Authenticated users access food-images"'), 'Must drop permissive policy');
  assert.ok(migrationSql.includes('DROP POLICY IF EXISTS "Authenticated users access user-avatars"'), 'Must drop permissive avatar policy');

  // Check that bucket-wide 'FOR ALL ... TO authenticated' is NOT present
  assert.strictEqual(
    migrationSql.includes('CREATE POLICY "Authenticated users access food-images"'),
    false,
    'Overly permissive bucket-wide policy MUST NOT be present'
  );

  // Check discrete policies for SELECT, INSERT, UPDATE, DELETE
  assert.ok(migrationSql.includes('CREATE POLICY "Users can view own food images"'), 'Must have SELECT policy');
  assert.ok(migrationSql.includes('CREATE POLICY "Users can upload own food images"'), 'Must have INSERT policy');
  assert.ok(migrationSql.includes('CREATE POLICY "Users can update own food images"'), 'Must have UPDATE policy');
  assert.ok(migrationSql.includes('CREATE POLICY "Users can delete own food images"'), 'Must have DELETE policy');

  // Check user-avatars discrete policies
  assert.ok(migrationSql.includes('CREATE POLICY "Users can view own avatar"'), 'Must have avatar SELECT policy');
  assert.ok(migrationSql.includes('CREATE POLICY "Users can upload own avatar"'), 'Must have avatar INSERT policy');
  assert.ok(migrationSql.includes('CREATE POLICY "Users can update own avatar"'), 'Must have avatar UPDATE policy');
  assert.ok(migrationSql.includes('CREATE POLICY "Users can delete own avatar"'), 'Must have avatar DELETE policy');

  // Check helper function
  assert.ok(migrationSql.includes('CREATE OR REPLACE FUNCTION public.get_auth_profile_id()'), 'Must define get_auth_profile_id');
  assert.ok(migrationSql.includes('SECURITY DEFINER'), 'Must use SECURITY DEFINER');
  assert.ok(migrationSql.includes('SET search_path = public'), 'Must prevent search path hijacking');
  assert.ok(migrationSql.includes('REVOKE EXECUTE ON FUNCTION public.get_auth_profile_id() FROM PUBLIC;'), 'Must revoke execute from PUBLIC');
  assert.ok(migrationSql.includes('GRANT EXECUTE ON FUNCTION public.get_auth_profile_id() TO authenticated, service_role;'), 'Must grant execute to authenticated and service_role');

  // Check bucket privacy
  assert.ok(migrationSql.includes('UPDATE storage.buckets SET public = false'), 'Must enforce private buckets');
  console.log('  ✓ Storage RLS policies, discrete operations, and helper function verified');

  console.log('\n======================================================');
  console.log('ALL 5 STORAGE SECURITY & AUTHORIZATION CHECKS PASSED!');
  console.log('======================================================\n');
}

runStorageSecurityTests().catch((err) => {
  console.error('Storage security test failed:', err);
  process.exit(1);
});
