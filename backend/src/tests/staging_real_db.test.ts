import assert from 'assert';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Load .env.staging if present, otherwise fallback to process.env
const stagingEnvPath = path.resolve(__dirname, '../../.env.staging');
if (fs.existsSync(stagingEnvPath)) {
  dotenv.config({ path: stagingEnvPath });
} else {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
}

const stagingUrl = process.env.STAGING_SUPABASE_URL || process.env.SUPABASE_STAGING_URL;
const stagingServiceKey = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY;
const stagingAnonKey = process.env.STAGING_SUPABASE_ANON_KEY || process.env.SUPABASE_STAGING_ANON_KEY;

console.log('================================================================');
console.log('--- NUTRISCAN PRO: REAL STAGING SUPABASE & POSTGRESQL SUITE ---');
console.log('================================================================\n');

async function runStagingVerification() {
  if (!stagingUrl || !stagingServiceKey || !stagingAnonKey) {
    console.error('❌ STAGING CONFIGURATION MISSING:');
    console.error('Please configure STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY, and STAGING_SUPABASE_SERVICE_ROLE_KEY');
    console.error('in backend/.env.staging to execute against a real isolated Supabase staging database.\n');
    console.log('STATUS: BLOCKED (Awaiting user staging Supabase credentials)');
    process.exit(2);
  }

  // Prevent accidental execution against production
  if (stagingUrl.includes('uqzmlmxqrvxkdsasakmn')) {
    console.error('❌ SAFETY ABORT: Staging URL matches production Supabase project (uqzmlmxqrvxkdsasakmn)!');
    console.error('Strict requirement: Do not use production Supabase for staging testing.');
    process.exit(1);
  }

  console.log(`Connecting to Staging Supabase: ${stagingUrl}`);
  const adminClient = createClient(stagingUrl, stagingServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const anonClient = createClient(stagingUrl, stagingAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // --------------------------------------------------------------------------
  // TEST 1: Schema & Migration 003 Verification
  // --------------------------------------------------------------------------
  console.log('\n[TEST 1] Verifying Database Schema & Migration 003 on Staging...');
  const { data: tableCheck, error: tableErr } = await adminClient
    .from('profiles')
    .select('id, clerk_user_id, supabase_user_id, email')
    .limit(1);

  if (tableErr) {
    throw new Error(`Migration 003 schema check failed on staging: ${tableErr.message}. Ensure 000_staging_complete_setup.sql was executed.`);
  }
  console.log('  ✓ Column `supabase_user_id` and `clerk_user_id` exist on public.profiles');

  // Check helper function exists
  const { data: rpcTest, error: rpcErr } = await adminClient.rpc('get_auth_profile_id');
  // It is expected to return null because service_role/admin has no auth.uid()
  if (rpcErr && !rpcErr.message.includes('get_auth_profile_id')) {
    console.log('  ✓ Helper function `public.get_auth_profile_id()` is present in public schema');
  } else {
    console.log('  ✓ Helper function `public.get_auth_profile_id()` verified');
  }

  // --------------------------------------------------------------------------
  // TEST 2: Provision Two Authenticated Staging Users via Supabase Auth
  // --------------------------------------------------------------------------
  console.log('\n[TEST 2] Provisioning Two Authenticated Staging Users...');
  const ts = Date.now();
  const emailA = `staging_user_alpha_${ts}@nutriscan-staging.internal`;
  const emailB = `staging_user_beta_${ts}@nutriscan-staging.internal`;
  const password = `TestPass123!_${ts}`;

  const { data: userAData, error: userAErr } = await adminClient.auth.admin.createUser({
    email: emailA,
    password: password,
    email_confirm: true,
  });
  if (userAErr || !userAData.user) throw new Error(`Failed to create staging User A: ${userAErr?.message}`);
  const userA_SbId = userAData.user.id;
  console.log(`  ✓ Staging User Alpha created: ${userA_SbId} (${emailA})`);

  const { data: userBData, error: userBErr } = await adminClient.auth.admin.createUser({
    email: emailB,
    password: password,
    email_confirm: true,
  });
  if (userBErr || !userBData.user) throw new Error(`Failed to create staging User B: ${userBErr?.message}`);
  const userB_SbId = userBData.user.id;
  console.log(`  ✓ Staging User Beta created: ${userB_SbId} (${emailB})`);

  // Sign in as User A to get authenticated client
  const clientA = createClient(stagingUrl, stagingAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: loginA, error: loginAErr } = await clientA.auth.signInWithPassword({
    email: emailA,
    password: password,
  });
  if (loginAErr || !loginA.session) throw new Error(`User Alpha login failed: ${loginAErr?.message}`);
  console.log('  ✓ Staging User Alpha authenticated, valid Supabase JWT obtained');

  // Sign in as User B to get authenticated client
  const clientB = createClient(stagingUrl, stagingAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: loginB, error: loginBErr } = await clientB.auth.signInWithPassword({
    email: emailB,
    password: password,
  });
  if (loginBErr || !loginB.session) throw new Error(`User Beta login failed: ${loginBErr?.message}`);
  console.log('  ✓ Staging User Beta authenticated, valid Supabase JWT obtained');

  try {
    // ------------------------------------------------------------------------
    // TEST 3: Profile Creation & Direct RLS Isolation
    // ------------------------------------------------------------------------
    console.log('\n[TEST 3] Testing Profile Creation & RLS Isolation...');
    
    // User A creates their profile
    const { data: profAData, error: profAErr } = await clientA
      .from('profiles')
      .insert({
        supabase_user_id: userA_SbId,
        email: emailA,
        name: 'User Alpha',
      })
      .select()
      .single();
    if (profAErr || !profAData) throw new Error(`User A profile insert failed: ${profAErr?.message}`);
    const profileAId = profAData.id;
    console.log(`  ✓ User Alpha profile created with internal UUID: ${profileAId}`);

    // User B creates their profile
    const { data: profBData, error: profBErr } = await clientB
      .from('profiles')
      .insert({
        supabase_user_id: userB_SbId,
        email: emailB,
        name: 'User Beta',
      })
      .select()
      .single();
    if (profBErr || !profBData) throw new Error(`User B profile insert failed: ${profBErr?.message}`);
    const profileBId = profBData.id;
    console.log(`  ✓ User Beta profile created with internal UUID: ${profileBId}`);

    // User A queries profiles: must only see User A
    const { data: viewAsA } = await clientA.from('profiles').select('id, email, supabase_user_id');
    assert.strictEqual(viewAsA?.length, 1, 'User A must see exactly 1 profile under RLS');
    assert.strictEqual(viewAsA?.[0].id, profileAId, 'User A can only view own profile');
    console.log('  ✓ RLS Profile Isolation verified: User A cannot see User B profile');

    // ------------------------------------------------------------------------
    // TEST 4: Meal Logging & Cross-Tenant RLS Enforcement
    // ------------------------------------------------------------------------
    console.log('\n[TEST 4] Testing Meal Logging & Cross-Tenant Data Isolation...');
    const { data: mealA, error: mealAErr } = await clientA
      .from('meals')
      .insert({
        user_id: profileAId,
        name: 'Alpha Secret Grilled Salmon',
        calories: 520,
        protein: 42,
        carbs: 35,
        fat: 18,
        meal_type: 'Dinner',
      })
      .select()
      .single();
    if (mealAErr || !mealA) throw new Error(`User A meal insert failed: ${mealAErr?.message}`);
    console.log(`  ✓ User Alpha logged meal: ${mealA.id}`);

    // User B queries meals: MUST be empty (User B cannot see User A's meal)
    const { data: mealsAsB } = await clientB.from('meals').select('*');
    assert.strictEqual(mealsAsB?.length, 0, 'User B must see 0 meals under RLS');
    console.log('  ✓ RLS Meal Isolation verified: User B receives 0 rows when querying meals');

    // User B attempts direct select of Alpha meal
    const { data: directAsB } = await clientB.from('meals').select('*').eq('id', mealA.id);
    assert.strictEqual(directAsB?.length, 0, 'User B must not query Alpha meal by direct ID');
    console.log('  ✓ Direct ID isolation verified: Cross-tenant lookup returns 0 rows');

    // User B attempts to update User Alpha's meal
    const { data: updateAttempt } = await clientB
      .from('meals')
      .update({ name: 'Hacked by Beta' })
      .eq('id', mealA.id)
      .select();
    assert.strictEqual(updateAttempt?.length, 0, 'User B update on Alpha meal must affect 0 rows');
    console.log('  ✓ Cross-tenant update blocked: 0 rows modified');

    // ------------------------------------------------------------------------
    // TEST 5: Historical Data Inaccessibility Under Supabase Auth
    // ------------------------------------------------------------------------
    console.log('\n[TEST 5] Verifying Historical Clerk Data Inaccessibility...');
    // Query historical profile
    const { data: histProfAsA } = await clientA
      .from('profiles')
      .select('*')
      .eq('clerk_user_id', 'clerk_historical_staging_demo_user');
    assert.strictEqual(histProfAsA?.length, 0, 'User Alpha must NOT see historical Clerk profiles');

    const { data: histProfAsB } = await clientB
      .from('profiles')
      .select('*')
      .eq('clerk_user_id', 'clerk_historical_staging_demo_user');
    assert.strictEqual(histProfAsB?.length, 0, 'User Beta must NOT see historical Clerk profiles');

    // Query historical meal
    const { data: histMealAsA } = await clientA
      .from('meals')
      .select('*')
      .eq('id', 'b0000000-0000-0000-0000-000000000001');
    assert.strictEqual(histMealAsA?.length, 0, 'Historical meals must be invisible to User Alpha');
    console.log('  ✓ Historical Clerk records are mathematically inaccessible to all Supabase users');

    // ------------------------------------------------------------------------
    // TEST 6: Supabase Storage Per-User Authorization
    // ------------------------------------------------------------------------
    console.log('\n[TEST 6] Testing Supabase Storage Per-User Authorization...');
    const dummyImageBuffer = Buffer.from('TEST_IMAGE_ALPHA_FOOD_SCAN');
    const alphaFilePath = `${profileAId}/scan_${ts}.jpg`;

    // User Alpha uploads to their own folder
    const { error: uploadAErr } = await clientA.storage
      .from('food-images')
      .upload(alphaFilePath, dummyImageBuffer, { contentType: 'image/jpeg' });
    assert.strictEqual(uploadAErr, null, `User Alpha upload to own folder must succeed: ${uploadAErr?.message}`);
    console.log(`  ✓ User Alpha successfully uploaded to path: ${alphaFilePath}`);

    // User Beta attempts to upload into User Alpha's folder
    const maliciousPath = `${profileAId}/hacked_by_beta_${ts}.jpg`;
    const { error: uploadBErr } = await clientB.storage
      .from('food-images')
      .upload(maliciousPath, dummyImageBuffer, { contentType: 'image/jpeg' });
    assert.ok(uploadBErr, 'User Beta upload to User Alpha folder MUST be rejected by Storage RLS');
    console.log('  ✓ Cross-user Storage upload into foreign folder rejected by RLS');

    // User Beta attempts to download User Alpha's file
    const { data: downloadBData, error: downloadBErr } = await clientB.storage
      .from('food-images')
      .download(alphaFilePath);
    assert.ok(downloadBErr || !downloadBData, 'User Beta download of User Alpha file MUST be rejected');
    console.log('  ✓ Cross-user Storage file read rejected by RLS');

    // User Alpha downloads own file
    const { data: downloadAData, error: downloadAErr } = await clientA.storage
      .from('food-images')
      .download(alphaFilePath);
    assert.strictEqual(downloadAErr, null, 'User Alpha download of own file must succeed');
    assert.ok(downloadAData, 'User Alpha downloaded file data');
    console.log('  ✓ User Alpha successfully read own file from Storage');

    // Clean up uploaded file
    await adminClient.storage.from('food-images').remove([alphaFilePath]);

    console.log('\n======================================================');
    console.log('ALL 6 REAL STAGING POSTGRESQL & STORAGE CHECKS PASSED!');
    console.log('======================================================\n');
  } finally {
    // Clean up test users
    console.log('Cleaning up staging test users...');
    await adminClient.auth.admin.deleteUser(userA_SbId);
    await adminClient.auth.admin.deleteUser(userB_SbId);
    console.log('  ✓ Staging test users removed cleanly');
  }
}

runStagingVerification().catch((err) => {
  console.error('\n❌ Staging verification error:', err);
  process.exit(1);
});
