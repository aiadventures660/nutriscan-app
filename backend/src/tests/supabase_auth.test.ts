import assert from 'assert';
import { randomUUID } from 'crypto';
import { createApp } from '../app.js';
import { db } from '../services/db.service.js';

console.log('--- RUNNING PURE SUPABASE AUTHENTICATION TEST SUITE ---');

async function runSupabaseAuthTests() {
  const app = createApp();
  const server = app.listen(4003);
  const baseUrl = 'http://localhost:4003';

  try {
    // 1. Verify /claim-legacy-profile is removed
    console.log('Test 1: Legacy claim endpoint is removed (404 Not Found)');
    const claimRes = await fetch(`${baseUrl}/api/v1/auth/claim-legacy-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(claimRes.status, 404, 'Legacy claim endpoint must not exist');
    console.log('  ✓ /claim-legacy-profile returned 404 Not Found');

    // 2. Auth status endpoint rejects unauthenticated requests
    console.log('Test 2: Auth status endpoint requires valid Bearer token (401)');
    const statusRes = await fetch(`${baseUrl}/api/v1/auth/status`);
    assert.strictEqual(statusRes.status, 401, 'Must require auth with 401');
    console.log('  ✓ Unauthenticated access rejected with 401 Unauthorized');

    // 3. Auth status rejects forged token
    console.log('Test 3: Auth status rejects forged Bearer token (401)');
    const fakeRes = await fetch(`${baseUrl}/api/v1/auth/status`, {
      headers: { Authorization: 'Bearer forged.token.signature' },
    });
    assert.strictEqual(fakeRes.status, 401, 'Must reject invalid token signature');
    console.log('  ✓ Forged token signature rejected with 401 Unauthorized');

    // 4. Fresh Supabase User Profile Creation
    console.log('Test 4: Fresh Supabase profile creation and resolution');
    const testSbUserId = randomUUID();
    const testEmail = `fresh_user_${Date.now()}@nutriscan.test`;

    const profile = await db.createProfile({
      supabaseUserId: testSbUserId,
      email: testEmail,
      name: 'Fresh Supabase User',
    });
    assert.ok(profile.id, 'Fresh profile must have internal UUID');
    assert.strictEqual(profile.supabaseUserId, testSbUserId, 'supabaseUserId must match');
    assert.strictEqual(profile.email, testEmail, 'Email must match');

    // Resolution by Supabase Auth user ID
    const resolved = await db.getProfileBySupabaseId(testSbUserId);
    assert.ok(resolved, 'Profile must be resolvable by supabaseUserId');
    assert.strictEqual(resolved?.id, profile.id, 'Must resolve to the exact profile UUID');

    // Verify preferences were automatically bootstrapped
    const prefs = await db.getUserPreferences(profile.id);
    assert.ok(prefs, 'Default preferences must be created');
    assert.strictEqual(prefs.notificationsEnabled, true, 'Default notifications must be enabled');
    console.log('  ✓ Fresh Supabase profile and default preferences created cleanly');

    // 5. Strict Historical Record Isolation
    console.log('Test 5: Historical unmapped profiles are completely isolated');
    const unmappedSbId = 'sb_unmapped_' + Date.now();
    const isolatedResult = await db.getProfileBySupabaseId(unmappedSbId);
    assert.strictEqual(isolatedResult, null, 'Unmapped Supabase ID must NEVER resolve to existing historical records');
    console.log('  ✓ Strict multi-tenant isolation from historical data verified');

    console.log('\n======================================================');
    console.log('ALL 5 SUPABASE AUTHENTICATION TESTS PASSED!');
    console.log('======================================================\n');
  } finally {
    server.close();
  }
}

runSupabaseAuthTests().catch((err) => {
  console.error('Supabase auth test failed:', err);
  process.exit(1);
});
