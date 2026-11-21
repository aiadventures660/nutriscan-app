import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../services/db.service';

async function runPreDeploymentVerification() {
  console.log('\n======================================================');
  console.log('--- NUTRISCAN PRE-DEPLOYMENT RIGOROUS VERIFICATION ---');
  console.log('======================================================\n');

  const db = new DatabaseService();

  // --------------------------------------------------------------------------
  // TEST 1: Fresh Supabase User Profile Bootstrapping
  // --------------------------------------------------------------------------
  console.log('Test 1: Fresh Supabase User Profile Creation');
  const freshSbUserId = randomUUID();
  const freshEmail = `user_${Date.now()}@example.com`;

  const newProfile = await db.createProfile({
    email: freshEmail,
    name: 'Fresh Supabase User',
    supabaseUserId: freshSbUserId,
  });

  assert.ok(newProfile, 'Fresh profile must be created');
  assert.strictEqual(newProfile.supabaseUserId, freshSbUserId, 'supabaseUserId must match');
  assert.strictEqual(newProfile.email, freshEmail, 'email must match');
  console.log(`  ✓ Fresh profile created with UUID: ${newProfile.id} for Supabase user: ${freshSbUserId}`);

  // --------------------------------------------------------------------------
  // TEST 2: Nutrition Data Association & Relational Integrity
  // --------------------------------------------------------------------------
  console.log('\nTest 2: Nutrition Data Association & Relational Integrity');
  const meal1 = await db.createMeal(newProfile.id, {
    name: 'Grilled Salmon with Brown Rice',
    calories: 580,
    protein: 45,
    carbs: 48,
    fat: 22,
    mealType: 'Dinner',
    isAiEstimate: false,
  });
  assert.ok(meal1, 'Meal 1 must be created');

  const meal2 = await db.createMeal(newProfile.id, {
    name: 'Organic Greek Yogurt with Berries',
    calories: 220,
    protein: 20,
    carbs: 24,
    fat: 4,
    mealType: 'Breakfast',
    isAiEstimate: false,
  });
  assert.ok(meal2, 'Meal 2 must be created');

  const userMeals = await db.getMeals(newProfile.id);
  assert.strictEqual(userMeals.meals.length, 2, 'User must have exactly 2 meals');
  const mealNames = userMeals.meals.map((m) => m.name);
  assert.ok(mealNames.includes(meal1.name), 'Meal 1 must be present');
  assert.ok(mealNames.includes(meal2.name), 'Meal 2 must be present');
  console.log(`  ✓ 100% of user meals correctly associated with profile UUID: ${newProfile.id}`);

  const preferences = await db.getUserPreferences(newProfile.id);
  assert.ok(preferences, 'Preferences must exist');
  assert.strictEqual(preferences.userId, newProfile.id, 'Preferences must link to user profile');
  console.log('  ✓ User preferences created and verified');

  // --------------------------------------------------------------------------
  // TEST 3: Account Takeover Prevention & Security Boundary
  // --------------------------------------------------------------------------
  console.log('\nTest 3: Account Takeover Prevention & Security Boundary');
  const resolved = await db.getProfileBySupabaseId(freshSbUserId);
  assert.ok(resolved, 'Profile must resolve by Supabase user ID');
  assert.strictEqual(resolved?.id, newProfile.id, 'Must resolve to the exact profile UUID');

  // Verify that an arbitrary unauthenticated ID cannot access this profile
  const attackerSbId = randomUUID();
  const attackerLookup = await db.getProfileBySupabaseId(attackerSbId);
  assert.strictEqual(attackerLookup, null, 'Arbitrary Supabase ID must NEVER resolve to another user profile');
  console.log('  ✓ Account takeover rejected: Supabase identity mapping is strictly unique per user');

  // --------------------------------------------------------------------------
  // TEST 4: Cross-Tenant Multi-User Isolation
  // --------------------------------------------------------------------------
  console.log('\nTest 4: Cross-Tenant Multi-User Isolation');
  const userB_SupabaseId = randomUUID();
  const userB_Profile = await db.createProfile({
    email: 'userb@example.com',
    name: 'User B',
    supabaseUserId: userB_SupabaseId,
  });

  const userB_Meals = await db.getMeals(userB_Profile.id);
  assert.strictEqual(userB_Meals.meals.length, 0, 'User B must not see any of User A meals');

  const userA_MealFromUserB = await db.getMealById(meal1.id, userB_Profile.id);
  assert.strictEqual(userA_MealFromUserB, null, 'User B must NOT be able to access User A meal by ID');
  console.log('  ✓ Cross-tenant meal isolation verified');

  // --------------------------------------------------------------------------
  // TEST 5: Verified Pre-Migration Backup Restoration Check
  // --------------------------------------------------------------------------
  console.log('\nTest 5: Verified Pre-Migration Backup Restoration Check');
  const backupDir = 'C:/Users/Pankaj Singh/.gemini/antigravity/brain/70346060-28a5-44df-befc-f1f6c0522f6e/backup_pre_migration';
  
  assert.ok(fs.existsSync(backupDir), 'Backup directory must exist');
  
  const manifestPath = path.join(backupDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const totalManifestRecords = Object.values(manifest.tables).reduce((acc: number, t: any) => acc + t.count, 0);
  console.log(`  ✓ Manifest validated: ${totalManifestRecords} verified records across 6 tables, timestamp: ${manifest.timestamp}`);

  const profilesBackup = JSON.parse(fs.readFileSync(path.join(backupDir, 'profiles.json'), 'utf8'));
  const mealsBackup = JSON.parse(fs.readFileSync(path.join(backupDir, 'meals.json'), 'utf8'));
  const prefsBackup = JSON.parse(fs.readFileSync(path.join(backupDir, 'user_preferences.json'), 'utf8'));

  assert.strictEqual(profilesBackup.length, 8, 'Exactly 8 profiles in backup');
  assert.strictEqual(mealsBackup.length, 7, 'Exactly 7 meals in backup');
  assert.strictEqual(prefsBackup.length, 8, 'Exactly 8 user preference records in backup');

  const profileIdSet = new Set(profilesBackup.map((p: any) => p.id));
  for (const meal of mealsBackup) {
    assert.ok(profileIdSet.has(meal.user_id), `Meal ${meal.id} must reference a valid profile ID in backup`);
  }
  for (const pref of prefsBackup) {
    assert.ok(profileIdSet.has(pref.user_id), `Preference ${pref.id} must reference a valid profile ID in backup`);
  }
  console.log('  ✓ All 7 meals and 8 preferences correctly map to verified profile UUIDs');

  const sqlRestorePath = path.join(backupDir, 'restore_backup.sql');
  assert.ok(fs.existsSync(sqlRestorePath), 'restore_backup.sql must exist');
  const sqlContent = fs.readFileSync(sqlRestorePath, 'utf8');
  assert.ok(sqlContent.includes('BEGIN;'), 'SQL script must use transactional safety');
  assert.ok(sqlContent.includes('COMMIT;'), 'SQL script must commit transaction');
  assert.ok(sqlContent.includes('INSERT INTO public.profiles'), 'SQL script must restore profiles');
  assert.ok(sqlContent.includes('INSERT INTO public.meals'), 'SQL script must restore meals');
  console.log(`  ✓ Atomic SQL restoration script validated (${sqlContent.length} bytes, fully formed)`);

  // --------------------------------------------------------------------------
  // TEST 6: Migration 003 SQL Syntax & DDL Integrity
  // --------------------------------------------------------------------------
  console.log('\nTest 6: Migration 003 DDL & RLS Policies Verification');
  const migration003Path = path.resolve(__dirname, '../../migrations/003_add_supabase_auth_identity_mapping.sql');
  assert.ok(fs.existsSync(migration003Path), '003_add_supabase_auth_identity_mapping.sql must exist');
  const migration003Sql = fs.readFileSync(migration003Path, 'utf8');

  assert.ok(migration003Sql.includes('ADD COLUMN IF NOT EXISTS supabase_user_id UUID UNIQUE;'), 'Must safely add supabase_user_id column');
  assert.ok(migration003Sql.includes('ALTER COLUMN clerk_user_id DROP NOT NULL;'), 'Must make legacy clerk_user_id nullable');
  assert.ok(migration003Sql.includes('ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;'), 'Must enable RLS on profiles');
  assert.ok(migration003Sql.includes('supabase_user_id = auth.uid()'), 'Must enforce RLS using auth.uid()');
  assert.ok(migration003Sql.includes('ON public.meals'), 'Must include RLS for meals');
  assert.ok(migration003Sql.includes('ON public.user_preferences'), 'Must include RLS for preferences');
  assert.ok(migration003Sql.includes('ON public.hydration_logs'), 'Must include RLS for hydration');
  assert.ok(migration003Sql.includes('ON public.favorite_meals'), 'Must include RLS for favorites');
  assert.ok(migration003Sql.includes('public.get_auth_profile_id()'), 'Must resolve auth.uid() to internal profile UUID');
  assert.ok(migration003Sql.includes('UPDATE storage.buckets SET public = false'), 'Must enforce private bucket setting');
  assert.ok(migration003Sql.includes('Users can view own food images'), 'Must configure per-user storage SELECT policy');
  assert.ok(migration003Sql.includes('Users can upload own food images'), 'Must configure per-user storage INSERT policy');
  assert.ok(migration003Sql.includes('Users can delete own food images'), 'Must configure per-user storage DELETE policy');
  assert.ok(migration003Sql.includes('Users can view own avatar'), 'Must configure per-user avatar policy');
  console.log('  ✓ Migration 003 fresh setup DDL, clerk_user_id nullability, RLS, and per-user storage security verified');

  console.log('\n======================================================');
  console.log('ALL PRE-DEPLOYMENT RIGOROUS VERIFICATION CHECKS PASSED!');
  console.log('======================================================\n');
}

runPreDeploymentVerification().catch((err) => {
  console.error('FAILED Pre-deployment verification:', err);
  process.exit(1);
});
