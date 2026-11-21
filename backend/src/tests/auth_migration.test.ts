import assert from 'assert';
import { createApp } from '../app.js';
import { db } from '../services/db.service.js';

console.log('--- RUNNING SUPABASE AUTH MIGRATION & DUAL-AUTH TEST SUITE ---');

async function runAuthMigrationTests() {
  const app = createApp();
  const server = app.listen(4003);
  const baseUrl = 'http://localhost:4003';

  try {
    // 1. Claim Legacy Profile validation
    console.log('Test 1: Claim Legacy Profile rejects missing payloads (400)');
    const badRes = await fetch(`${baseUrl}/api/v1/auth/claim-legacy-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(badRes.status, 400, 'Must reject missing tokens with 400');
    console.log('✓ Validation rejection passed');

    // 2. Claim Legacy Profile rejects forged tokens
    console.log('Test 2: Claim Legacy Profile rejects forged tokens (401)');
    const fakeRes = await fetch(`${baseUrl}/api/v1/auth/claim-legacy-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supabaseToken: 'fake_supabase_token_123',
        legacyClerkId: 'user_fake_clerk_123',
      }),
    });
    assert.strictEqual(fakeRes.status, 401, 'Must reject forged tokens with 401');
    console.log('✓ Forged token rejection passed');

    // 3. Auth status endpoint rejects unauthenticated requests
    console.log('Test 3: Auth status endpoint requires valid Bearer token (401)');
    const statusRes = await fetch(`${baseUrl}/api/v1/auth/status`);
    assert.strictEqual(statusRes.status, 401, 'Must require auth with 401');
    console.log('✓ Auth status rejection passed');

    // 4. In-memory DB Service identity linkage
    console.log('Test 4: Database Service maps Supabase identity correctly');
    const testClerkId = 'clerk_test_link_' + Date.now();
    const testSbId = 'sb_uuid_' + Date.now();
    const testEmail = `migrated_${Date.now()}@nutriscan.test`;

    const profile = await db.createProfile({
      clerkUserId: testClerkId,
      email: testEmail,
      name: 'Migration Tester',
    });
    assert.ok(profile.id, 'Profile must have UUID');

    const linked = await db.linkSupabaseIdentity(profile.id, testSbId, 'dual_token_exchange');
    assert.strictEqual(linked, true, 'Linkage must succeed');

    const resolved = await db.getProfileBySupabaseId(testSbId);
    assert.ok(resolved, 'Profile must be resolvable by supabaseUserId');
    assert.strictEqual(resolved?.id, profile.id, 'Must resolve to the exact same profile UUID');
    assert.strictEqual(resolved?.email, testEmail, 'Email must match');

    const resolvedByEmail = await db.getProfileByEmail(testEmail);
    assert.strictEqual(resolvedByEmail?.id, profile.id, 'Must resolve to the exact same profile by email');
    console.log('✓ Database identity mapping & resolution passed');

    console.log('\n======================================================');
    console.log('ALL 4 AUTH MIGRATION UNIT & INTEGRATION TESTS PASSED!');
    console.log('======================================================\n');
  } finally {
    server.close();
  }
}

runAuthMigrationTests().catch((err) => {
  console.error('Auth migration test failed:', err);
  process.exit(1);
});
