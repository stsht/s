import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../_worker.js';

function mockEnv() {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-service-key',
    ASSETS: {
      fetch: async (req) => new Response(`ASSET:${new URL(req.url).pathname}`, { status: 200 }),
    },
  };
}

async function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test('sshots.pages.dev blocks admin routes, APIs, and guessed slugs with 404 and disallows robots.txt', async () => {
  const env = mockEnv();

  const robots = await worker.fetch(new Request('https://sshots.pages.dev/robots.txt'), env, {});
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Disallow: \//);

  const root = await worker.fetch(new Request('https://sshots.pages.dev/'), env, {});
  assert.equal(root.status, 301);
  assert.equal(root.headers.get('location'), 'https://starshots.id/');

  for (const blockedPath of ['/db', '/edit', '/cull', '/inv', '/l', '/api/db', '/random-guess']) {
    const res = await worker.fetch(new Request(`https://sshots.pages.dev${blockedPath}`), env, {});
    assert.equal(res.status, 404, `Expected 404 for ${blockedPath}`);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  }
});

test('sshots.pages.dev 301-redirects verified client short codes, guest links, and vault links to starshots.id, and 404s unknown codes', async () => {
  const env = mockEnv();

  await withMockFetch(async (target) => {
    const url = String(target);
    if (url.includes('abc1234')) {
      return new Response(JSON.stringify([{ id: 'd1', short_code: 'abc1234' }]), { status: 200 });
    }
    if (url.includes('guest12345')) {
      return new Response(JSON.stringify([{ id: 'd2', guest_code: 'guest12345', guest_enabled: true }]), { status: 200 });
    }
    if (url.includes('vault12345')) {
      return new Response(JSON.stringify([{ id: 'c1', vault_code: 'vault12345', vault_enabled: true }]), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  }, async () => {
    const validShort = await worker.fetch(new Request('https://sshots.pages.dev/abc1234?src=wa'), env, {});
    assert.equal(validShort.status, 301);
    assert.equal(validShort.headers.get('location'), 'https://starshots.id/abc1234?src=wa');

    const unknownShort = await worker.fetch(new Request('https://sshots.pages.dev/zzz9999'), env, {});
    assert.equal(unknownShort.status, 404);

    const validGuest = await worker.fetch(new Request('https://sshots.pages.dev/s/guest12345'), env, {});
    assert.equal(validGuest.status, 301);
    assert.equal(validGuest.headers.get('location'), 'https://starshots.id/s/guest12345');

    const validVault = await worker.fetch(new Request('https://sshots.pages.dev/v/vault12345'), env, {});
    assert.equal(validVault.status, 301);
    assert.equal(validVault.headers.get('location'), 'https://starshots.id/v/vault12345');
  });
});

test('preview subdomains (*.sshots.pages.dev) and /t personal route remain untouched', async () => {
  const env = mockEnv();
  const preview = await worker.fetch(new Request('https://pr418.sshots.pages.dev/'), env, {});
  assert.equal(preview.status, 200);

  const textpad = await worker.fetch(new Request('https://sshots.pages.dev/t/'), env, {});
  assert.equal(textpad.status, 200);
});
