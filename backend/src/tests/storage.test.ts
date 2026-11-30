import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

async function main() {
  process.env.NODE_ENV = 'production';
  process.env.SUPABASE_URL = 'https://storage.example.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_storage_fixture';
  process.env.SUPABASE_STORAGE_BUCKET = 'food-images';

  const owner = randomUUID();
  const otherUser = randomUUID();
  const requests: string[] = [];
  const files = new Set<string>();
  const prefix = '/storage/v1/object';
  let signingFails = false;
  let removed = 0;

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.strictEqual(url.origin, 'https://storage.example.invalid');
      assert.strictEqual(new Headers(init?.headers).get('apikey'), 'sb_secret_storage_fixture');
      const pathname = decodeURIComponent(url.pathname);
      requests.push(pathname);
      if (pathname === prefix + '/list/food-images') {
        const { prefix: folder, limit, offset } = JSON.parse(String(init?.body));
        assert.strictEqual(folder, owner);
        const shown = [...files].filter((file) => file.startsWith(owner + '/')).sort().slice(offset, offset + limit);
        return Response.json(shown.map((file) => ({ id: file, name: file.split('/')[1] })));
      }
      if (pathname === prefix + '/food-images' && init?.method === 'DELETE') {
        const { prefixes } = JSON.parse(String(init.body)) as { prefixes: string[] };
        for (const file of prefixes) assert.ok(file.startsWith(owner + '/'));
        removed += prefixes.length;
        return Response.json(prefixes.filter((file) => files.delete(file)).map((name) => ({ name })));
      }
      if (pathname.startsWith(prefix + '/sign/food-images/')) {
        if (signingFails) return Response.json({ message: 'Signing unavailable' }, { status: 503 });
        return Response.json({ signedURL: pathname + '?token=test-fixture' });
      }
      if (pathname.startsWith(prefix + '/food-images/')) {
        assert.strictEqual(init?.method, 'POST');
        const file = pathname.slice((prefix + '/food-images/').length);
        assert.ok(file.startsWith(owner + '/'));
        files.add(file);
        return Response.json({ Key: 'food-images/' + file });
      }
      throw new Error('Unexpected Storage request: ' + pathname);
    };

    const { storageService } = await import('../services/storage.service.js');
    const first = await storageService.uploadFoodImage(owner, Buffer.from('fixture'), 'image/jpeg');
    assert.ok(first.storagePath.startsWith(owner + '/'));
    assert.ok(first.url.includes('/sign/food-images/'));
    const checked = requests.length;
    assert.strictEqual(await storageService.getSignedUrl(first.storagePath, 60, otherUser), null);
    assert.strictEqual(requests.length, checked, 'Foreign path must be rejected before calling Storage');
    assert.ok(await storageService.getSignedUrl(first.storagePath, 60, owner));

    signingFails = true;
    await assert.rejects(() => storageService.uploadFoodImage(owner, Buffer.from('fixture'), 'image/jpeg'),
      { status: 503 });
    assert.strictEqual(files.size, 1, 'An upload that could not be signed must be removed');
    assert.strictEqual(removed, 1);
    signingFails = false;

    for (let number = 0; number < 102; number++) files.add(owner + '/fixture-' + number + '.jpg');
    files.add(otherUser + '/untouched.jpg');
    await storageService.deleteUserFoodImages(owner);
    assert.deepStrictEqual([...files], [otherUser + '/untouched.jpg']);
    assert.strictEqual(removed, 104);
    console.log('Food storage upload, signed read, owner isolation, rollback, and paginated deletion passed.');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((error) => {
  console.error('Food storage regression failed:', error);
  process.exitCode = 1;
});
