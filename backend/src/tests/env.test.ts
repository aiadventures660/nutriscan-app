import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'nutriscan-env-test-'));
try {
  writeFileSync(join(directory, '.env'), 'SUPABASE_URL=https://default.example.invalid\n');
  writeFileSync(join(directory, '.env.staging'), [
    'SUPABASE_URL=https://staging.example.invalid',
    'SUPABASE_SERVICE_ROLE_KEY=sb_secret_staging_fixture',
  ].join('\n'));
  const modulePath = resolve(__dirname, '../config/env.js');
  const command = `const {env} = require(${JSON.stringify(modulePath)}); console.log(env.NODE_ENV, new URL(env.SUPABASE_URL).hostname);`;
  function run(values: NodeJS.ProcessEnv) {
    return spawnSync(process.execPath, ['-e', command], {
      cwd: directory, encoding: 'utf8',
      env: {
        ...process.env, SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined,
        USE_STAGING: undefined, NODE_ENV: 'test', ...values,
      },
    });
  }
  for (const [environment, expected] of [
    [{}, 'test default.example.invalid'],
    [{ NODE_ENV: 'staging' }, 'staging staging.example.invalid'],
    [{ USE_STAGING: 'true' }, 'staging staging.example.invalid'],
    [{ NODE_ENV: 'production', USE_STAGING: 'true' }, 'production default.example.invalid'],
    [{ NODE_ENV: 'staging', SUPABASE_URL: 'https://external.example.invalid' }, 'staging external.example.invalid'],
  ] as const) {
    const result = run(environment);
    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(result.stdout.trim().endsWith(expected), result.stdout);
  }
  const wrongProject = run({ NODE_ENV: 'staging', SUPABASE_URL: 'https://uqzmlmxqrvxkdsasakmn.supabase.co' });
  assert.notStrictEqual(wrongProject.status, 0);
  assert.match(wrongProject.stderr, /separate SUPABASE_URL/);
  const publicKey = run({ NODE_ENV: 'staging', SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_fixture' });
  assert.notStrictEqual(publicKey.status, 0);
  assert.match(publicKey.stderr, /own SUPABASE_SERVICE_ROLE_KEY/);
  console.log('Staging environment isolation and server credential checks passed.');
} finally {
  rmSync(directory, { recursive: true });
}
