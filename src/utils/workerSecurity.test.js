import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import worker from '../../_worker.js';

const BASE_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-supabase-secret',
  ADMIN_PASSWORD: 'test-admin-password-123',
};

const PASSWORDED_DELIVERY = {
  id: 'deliv-1',
  title: 'Ms.',
  client_name: 'Jane Doe',
  folder_name: '2026.12.08 - Jane Doe',
  base_slug: '2026-12-08-jane-doe',
  short_code: 'abc123def678',
  password_hash: 'pbkdf2_sha256$100000$fakehash',
  password_salt: 'fakesalt',
};

function makeReq(path, { method = 'GET', ip, headers = {}, body } = {}) {
  const h = new Headers(headers);
  if (ip) h.set('cf-connecting-ip', ip);
  if (body !== undefined && !h.has('content-type')) {
    h.set('content-type', 'application/json');
  }
  return new Request(`https://sshots.pages.dev${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function withMockFetch(handler, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('GET /l/<folder-slug> blocks passworded delivery redirect with 404 and rate-limits after 60 requests', async () => {
  const ip = '198.51.100.11';
  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([PASSWORDED_DELIVERY]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const first = await worker.fetch(makeReq('/l/2026-12-08-jane-doe', { ip }), BASE_ENV, {});
    assert.equal(first.status, 404);
    assert.equal(first.headers.get('location'), null);

    let lastStatus = 0;
    for (let i = 1; i <= 60; i += 1) {
      const res = await worker.fetch(makeReq('/l/2026-12-08-jane-doe', { ip }), BASE_ENV, {});
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429);
  });
});

test('POST /api/unlock blocks folder-slug enumeration on passworded deliveries', async () => {
  const ip = '198.51.100.12';
  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([PASSWORDED_DELIVERY]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const res = await worker.fetch(
      makeReq('/api/unlock', {
        method: 'POST',
        ip,
        body: { slug: '2026-12-08-jane-doe', password: '' },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(res.status, 404);
    const data = await res.json();
    assert.equal(data.gate, undefined);
  });
});

test('POST /api/unlock rate-limits empty-password probes after 30 attempts without exhausting password budget', async () => {
  const ip = '198.51.100.13';
  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([PASSWORDED_DELIVERY]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_access_logs')) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const first = await worker.fetch(
      makeReq('/api/unlock', {
        method: 'POST',
        ip,
        body: { slug: PASSWORDED_DELIVERY.short_code, password: '' },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.deepEqual(firstBody, {
      ok: false,
      gate: { title: 'Ms.', clientName: 'Jane Doe' },
    });

    for (let i = 1; i < 30; i += 1) {
      const okProbe = await worker.fetch(
        makeReq('/api/unlock', {
          method: 'POST',
          ip,
          body: { slug: PASSWORDED_DELIVERY.short_code, password: '' },
        }),
        BASE_ENV,
        {},
      );
      assert.equal(okProbe.status, 200);
    }

    const blockedProbe = await worker.fetch(
      makeReq('/api/unlock', {
        method: 'POST',
        ip,
        body: { slug: PASSWORDED_DELIVERY.short_code, password: '' },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(blockedProbe.status, 429);

    // Password-attempt bucket ('gallery-unlock') remains separate from probe bucket.
    const passwordAttempt = await worker.fetch(
      makeReq('/api/unlock', {
        method: 'POST',
        ip,
        body: { slug: PASSWORDED_DELIVERY.short_code, password: 'wrong-password' },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(passwordAttempt.status, 401);
  });
});

test('GET /api/gallery-session-check rejects unauthenticated requests without DB calls and rate-limits after 60 requests', async () => {
  const ip = '198.51.100.14';
  let fetchCalls = 0;
  await withMockFetch(async () => {
    fetchCalls += 1;
    throw new Error('Supabase should not be queried without a gallery session cookie');
  }, async () => {
    for (let i = 0; i < 60; i += 1) {
      const res = await worker.fetch(
        makeReq('/api/gallery-session-check?slug=anything', { ip }),
        BASE_ENV,
        {},
      );
      assert.equal(res.status, 401);
    }
    const limited = await worker.fetch(
      makeReq('/api/gallery-session-check?slug=anything', { ip }),
      BASE_ENV,
      {},
    );
    assert.equal(limited.status, 429);
  });
  assert.equal(fetchCalls, 0);
});

test('GET /api/cull-photo-image sets X-Content-Type-Options: nosniff and sanitizes storage errors', async () => {
  const ip = '198.51.100.15';
  const adminRes = await worker.fetch(
    makeReq('/api/admin-check', {
      method: 'POST',
      ip,
      body: { password: BASE_ENV.ADMIN_PASSWORD },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(adminRes.status, 200);
  const cookiePair = String(adminRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookiePair.startsWith('ss_admin_session='));

  let shouldThrow = false;
  const envWithBucket = {
    ...BASE_ENV,
    PROOFING_BUCKET: {
      async get() {
        if (shouldThrow) throw new Error('R2 internal diagnostic secret-bucket-123');
        return {
          body: new Uint8Array([1, 2, 3]),
          httpMetadata: { contentType: 'image/webp' },
        };
      },
    },
  };

  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/cull_photos?')) {
      return new Response(JSON.stringify([{ id: 'photo-1', r2_key: 'cull/s1/p1.webp', thumb_r2_key: null }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const okRes = await worker.fetch(
      makeReq('/api/cull-photo-image?id=photo-1', { ip, headers: { cookie: cookiePair } }),
      envWithBucket,
      {},
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');

    shouldThrow = true;
    const errRes = await worker.fetch(
      makeReq('/api/cull-photo-image?id=photo-1', { ip, headers: { cookie: cookiePair } }),
      envWithBucket,
      {},
    );
    assert.equal(errRes.status, 500);
    const text = await errRes.text();
    assert.equal(text, 'Could not load image.');
  });
});

test('static security guards: no plaintext fallback, no dead gate/homepage, and no unpinned jsDelivr OCR import', () => {
  const root = process.cwd();
  const workerSource = readFileSync(resolve(root, '_worker.js'), 'utf8');
  assert.equal(/variantsFor\([^)]*,\s*false\)/.test(workerSource), false, 'plaintext variantsFor fallback must be removed');
  assert.equal(/function rootHomepage\s*\(/.test(workerSource), false, 'dead rootHomepage() must be removed');
  const animateFnMatch = workerSource.match(/function animateAssets\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(animateFnMatch, 'animateAssets() must exist');
  assert.equal(/gate\.(?:js|css)/.test(animateFnMatch[0]), false, 'animateAssets() must not include gate.js/gate.css');

  const recordRow = readFileSync(resolve(root, 'src/pages/db/RecordRow.jsx'), 'utf8');
  const proofInject = readFileSync(resolve(root, 'src/pages/g/payment-proof-inject.js'), 'utf8');
  assert.equal(recordRow.includes('cdn.jsdelivr.net'), false, 'RecordRow.jsx must not import from cdn.jsdelivr.net');
  assert.equal(proofInject.includes('cdn.jsdelivr.net'), false, 'payment-proof-inject.js must not import from cdn.jsdelivr.net');
  assert.equal(recordRow.includes('receiptOcr.js'), true, 'RecordRow.jsx must use receiptOcr.js');
  assert.equal(proofInject.includes('receiptOcr.js'), true, 'payment-proof-inject.js must use receiptOcr.js');
});
