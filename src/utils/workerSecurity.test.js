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

test('delivery highlights endpoints enforce admin/gallery auth, nosniff, and isolated highlights/ R2 prefix', async () => {
  const ip = '198.51.100.16';
  const envWithBucket = {
    ...BASE_ENV,
    PROOFING_BUCKET: {
      async get(key) {
        return {
          body: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
          httpMetadata: { contentType: 'image/webp' },
          key,
        };
      },
    },
  };

  // Unauthenticated admin highlight endpoints must return 401
  const unauthList = await worker.fetch(makeReq('/api/delivery-highlights?deliveryId=del-1', { ip }), envWithBucket, {});
  assert.equal(unauthList.status, 401);
  const unauthUpload = await worker.fetch(makeReq('/api/delivery-highlight-upload', { method: 'POST', ip }), envWithBucket, {});
  assert.equal(unauthUpload.status, 401);
  const unauthDelete = await worker.fetch(makeReq('/api/delivery-highlight-delete', { method: 'POST', ip, body: { deliveryId: 'del-1', id: 'h-1' } }), envWithBucket, {});
  assert.equal(unauthDelete.status, 401);
  const unauthImg = await worker.fetch(makeReq('/api/delivery-highlight-image?id=h-1', { ip }), envWithBucket, {});
  assert.equal(unauthImg.status, 401);

  // Public highlight image rejects unauthenticated visitor (401) and rejects non-highlights/ key (404)
  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([PASSWORDED_DELIVERY]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_highlights?')) {
      if (u.includes('id=eq.h-foreign')) {
        return new Response(JSON.stringify([{ id: 'h-foreign', delivery_id: 'other-delivery', r2_key: 'highlights/other-delivery/x.webp' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('id=eq.h-badprefix')) {
        return new Response(JSON.stringify([{ id: 'h-badprefix', delivery_id: PASSWORDED_DELIVERY.id, r2_key: 'cull/s1/x.webp' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([{ id: 'h-ok', delivery_id: PASSWORDED_DELIVERY.id, r2_key: `highlights/${PASSWORDED_DELIVERY.id}/cover.webp` }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const unauthPublic = await worker.fetch(
      makeReq(`/api/public-highlight-image?slug=${PASSWORDED_DELIVERY.short_code}&id=h-ok`, { ip }),
      envWithBucket,
      {},
    );
    assert.equal(unauthPublic.status, 401);

    // Obtain admin session cookie to verify cross-delivery & prefix guards + nosniff
    const adminRes = await worker.fetch(
      makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
      envWithBucket,
      {},
    );
    const cookiePair = String(adminRes.headers.get('set-cookie') || '').split(';')[0];

    const foreignRes = await worker.fetch(
      makeReq(`/api/public-highlight-image?slug=${PASSWORDED_DELIVERY.short_code}&id=h-foreign`, { ip, headers: { cookie: cookiePair } }),
      envWithBucket,
      {},
    );
    assert.equal(foreignRes.status, 404);

    const badPrefixRes = await worker.fetch(
      makeReq(`/api/public-highlight-image?slug=${PASSWORDED_DELIVERY.short_code}&id=h-badprefix`, { ip, headers: { cookie: cookiePair } }),
      envWithBucket,
      {},
    );
    assert.equal(badPrefixRes.status, 404);

    const okRes = await worker.fetch(
      makeReq(`/api/public-highlight-image?slug=${PASSWORDED_DELIVERY.short_code}&id=h-ok`, { ip, headers: { cookie: cookiePair } }),
      envWithBucket,
      {},
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
  });

  // Static isolation guard: cull cleanup only lists 'cull/' and never touches 'highlights/'
  const workerSource = readFileSync(resolve(process.cwd(), '_worker.js'), 'utf8');
  assert.equal(workerSource.includes("prefix: 'cull/'"), true);
  assert.equal(workerSource.includes('deleteDeliveryHighlightsR2Prefix(env, id)'), true);
});

test('ss_guest_session allows read-only guest highlights & Drive links, is rejected by all sensitive endpoints, and revokes immediately when disabled/regenerated', async () => {
  const ip = '198.51.100.17';
  const GUEST_CODE = 'fam9k2m7p4x8';
  let guestEnabled = true;
  let activeGuestCode = GUEST_CODE;

  const makeGuestDelivery = () => ({
    ...PASSWORDED_DELIVERY,
    guest_enabled: guestEnabled,
    guest_code: activeGuestCode,
  });

  const envWithBucket = {
    ...BASE_ENV,
    PROOFING_BUCKET: {
      async get(key) {
        return {
          body: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
          httpMetadata: { contentType: 'image/webp' },
          key,
        };
      },
    },
  };

  // Unauthenticated admin toggle must be 401
  const unauthToggle = await worker.fetch(
    makeReq('/api/db-guest-share', { method: 'POST', ip, body: { id: PASSWORDED_DELIVERY.id, enabled: true } }),
    envWithBucket,
    {},
  );
  assert.equal(unauthToggle.status, 401);

  await withMockFetch(async (url, init) => {
    const u = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.includes('/rest/v1/delivery_access_logs') && method === 'POST') {
      return new Response('', { status: 201 });
    }
    if (u.includes('/rest/v1/deliveries?')) {
      const current = makeGuestDelivery();
      if (u.includes('guest_code=eq.')) {
        const match = current.guest_enabled && u.includes(`guest_code=eq.${current.guest_code}`);
        return new Response(JSON.stringify(match ? [current] : []), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([current]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_links?')) {
      return new Response(JSON.stringify([
        {
          id: 'lnk-1',
          delivery_id: PASSWORDED_DELIVERY.id,
          service: 'gd',
          original_url: 'https://drive.google.com/drive/folders/demo-guest',
          link_done: true,
        },
      ]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_highlights?')) {
      return new Response(JSON.stringify([
        {
          id: 'hl-cover-1',
          delivery_id: PASSWORDED_DELIVERY.id,
          role: 'cover',
          r2_key: `highlights/${PASSWORDED_DELIVERY.id}/cover.webp`,
          filename: 'cover.webp',
          sort_order: 0,
          width: 1920,
          height: 1280,
          bytes: 210000,
        },
      ]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected Supabase fetch during guest test: ${method} ${u}`);
  }, async () => {
    // 1. Mint ss_guest_session via /api/guest-gallery
    const guestRes = await worker.fetch(
      makeReq(`/api/guest-gallery?code=${GUEST_CODE}`, { ip }),
      envWithBucket,
      {},
    );
    assert.equal(guestRes.status, 200);
    const guestCookie = String(guestRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(guestCookie.startsWith('ss_guest_session='));

    const guestPayload = await guestRes.json();
    assert.equal(guestPayload.ok, true);
    assert.equal(guestPayload.guestMode, true);
    assert.equal(guestPayload.invoice, undefined);
    assert.equal(guestPayload.delivery?.shortCode, undefined);
    assert.equal(guestPayload.delivery?.password, undefined);
    assert.equal(guestPayload.highlights?.length, 1);
    assert.match(guestPayload.highlights[0].imageUrl, /\/api\/public-highlight-image\?guestCode=/);

    // 2. Allowed read-only guest operations succeed with ss_guest_session
    const hlImgRes = await worker.fetch(
      makeReq(`/api/public-highlight-image?guestCode=${GUEST_CODE}&id=hl-cover-1`, { ip, headers: { cookie: guestCookie } }),
      envWithBucket,
      {},
    );
    assert.equal(hlImgRes.status, 200);
    assert.equal(hlImgRes.headers.get('x-content-type-options'), 'nosniff');

    const openLinkRes = await worker.fetch(
      makeReq(`/api/open-link?deliveryId=${PASSWORDED_DELIVERY.id}&service=gd`, { ip, headers: { cookie: guestCookie } }),
      envWithBucket,
      {},
    );
    assert.equal(openLinkRes.status, 302);
    assert.equal(openLinkRes.headers.get('location'), 'https://drive.google.com/drive/folders/demo-guest');

    // 3. ALL sensitive endpoints MUST reject ss_guest_session with 401
    const slug = PASSWORDED_DELIVERY.short_code;
    const headers = { cookie: guestCookie };
    const sensitiveChecks = [
      makeReq(`/api/public-invoice?slug=${slug}`, { ip, headers }),
      makeReq(`/api/public-payment-proofs?slug=${slug}`, { ip, headers }),
      makeReq(`/api/public-payment-proof-image?slug=${slug}&id=proof-1`, { ip, headers }),
      makeReq('/api/public-payment-proof-delete', { method: 'POST', ip, headers, body: { slug, proofId: 'proof-1' } }),
      makeReq('/api/payment-proof-submit', {
        method: 'POST',
        ip,
        headers,
        body: {
          slug,
          images: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='],
        },
      }),
      makeReq(`/api/public-print-photos?slug=${slug}`, { ip, headers }),
      makeReq(`/api/public-print-image?slug=${slug}&id=print-1`, { ip, headers }),
      makeReq('/api/public-print-toggle', { method: 'POST', ip, headers, body: { slug, photoId: 'print-1', selected: true } }),
      makeReq('/api/public-print-submit', { method: 'POST', ip, headers, body: { slug } }),
      makeReq('/api/public-print-extra-request', { method: 'POST', ip, headers, body: { slug } }),
      makeReq('/api/public-guest-share', { method: 'POST', ip, headers, body: { slug, enabled: true } }),
      makeReq(`/api/gallery-session-check?slug=${slug}`, { ip, headers }),
    ];

    for (const req of sensitiveChecks) {
      const res = await worker.fetch(req, envWithBucket, {});
      assert.equal(res.status, 401, `Expected 401 for guest cookie on ${req.method} ${new URL(req.url).pathname}, got ${res.status}`);
    }

    // 4. Regenerating or disabling guest link immediately revokes the existing ss_guest_session cookie
    activeGuestCode = 'newcode99887';
    const revokedHlRes = await worker.fetch(
      makeReq(`/api/public-highlight-image?guestCode=${GUEST_CODE}&id=hl-cover-1`, { ip, headers }),
      envWithBucket,
      {},
    );
    assert.equal(revokedHlRes.status, 404);

    const revokedOpenRes = await worker.fetch(
      makeReq(`/api/open-link?deliveryId=${PASSWORDED_DELIVERY.id}&service=gd`, { ip, headers }),
      envWithBucket,
      {},
    );
    assert.notEqual(revokedOpenRes.headers.get('location'), 'https://drive.google.com/drive/folders/demo-guest');

    guestEnabled = false;
    const disabledGuestRes = await worker.fetch(
      makeReq(`/api/guest-gallery?code=${activeGuestCode}`, { ip }),
      envWithBucket,
      {},
    );
    assert.equal(disabledGuestRes.status, 404);
  });
});

test('POST /api/public-guest-share allows owner session to auto-enable, reset, and disable family link', async () => {
  const ip = '198.51.100.18';
  let storedCode = null;
  let storedEnabled = false;

  const adminRes = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    BASE_ENV,
    {},
  );
  const ownerCookie = String(adminRes.headers.get('set-cookie') || '').split(';')[0];

  await withMockFetch(async (url, init) => {
    const u = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.includes('/rest/v1/deliveries?') && method === 'GET') {
      return new Response(JSON.stringify([{
        ...PASSWORDED_DELIVERY,
        guest_code: storedCode,
        guest_enabled: storedEnabled,
      }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/deliveries?') && method === 'PATCH') {
      const patch = JSON.parse(String(init?.body || '{}'));
      storedCode = patch.guest_code;
      storedEnabled = Boolean(patch.guest_enabled);
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected fetch: ${method} ${u}`);
  }, async () => {
    const slug = PASSWORDED_DELIVERY.short_code;

    // 1. Auto-enable creates a fresh 12-char guest code
    const enableRes = await worker.fetch(
      makeReq('/api/public-guest-share', {
        method: 'POST',
        ip,
        headers: { cookie: ownerCookie },
        body: { slug, enabled: true },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(enableRes.status, 200);
    const enabledData = await enableRes.json();
    assert.equal(enabledData.ok, true);
    assert.equal(enabledData.guestShare.enabled, true);
    assert.match(enabledData.guestShare.code, /^[a-z0-9]{12}$/);
    assert.equal(enabledData.guestShare.path, `/s/${enabledData.guestShare.code}`);
    const firstCode = enabledData.guestShare.code;

    // 2. Regenerate produces a new code
    const regenRes = await worker.fetch(
      makeReq('/api/public-guest-share', {
        method: 'POST',
        ip,
        headers: { cookie: ownerCookie },
        body: { slug, regenerate: true, enabled: true },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(regenRes.status, 200);
    const regenData = await regenRes.json();
    assert.equal(regenData.guestShare.enabled, true);
    assert.notEqual(regenData.guestShare.code, firstCode);

    // 3. Disable turns off sharing
    const disableRes = await worker.fetch(
      makeReq('/api/public-guest-share', {
        method: 'POST',
        ip,
        headers: { cookie: ownerCookie },
        body: { slug, enabled: false },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(disableRes.status, 200);
    const disableData = await disableRes.json();
    assert.equal(disableData.guestShare.enabled, false);
    assert.equal(disableData.guestShare.path, '');
    assert.equal(storedEnabled, false);
  });
});

test('POST /api/public-password-change verifies currentPassword, strips [SS_ENC_PASS], bumps v3 password_version to invalidate other sessions, and rejects guest cookies', async () => {
  const ip = '198.51.100.19';
  const INITIAL_PASS = 'oldpass7';
  const NEW_PASS = 'my-private-key-99';

  // Compute a real PBKDF2-SHA256 hash matching _worker.js format so unlock + password change exercise full crypto
  const salt = 'testsalt12345678';
  const keyMat = await crypto.subtle.importKey('raw', new TextEncoder().encode(INITIAL_PASS), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' },
    keyMat,
    256,
  );
  const b64u = Buffer.from(new Uint8Array(bits)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  let liveDelivery = {
    ...PASSWORDED_DELIVERY,
    id: 'del-pwd-change-1',
    short_code: 'pwdchg123456',
    password: '',
    password_hash: `pbkdf2_sha256$100000$${b64u}`,
    password_salt: salt,
    password_version: 1,
    password_set_by_client: false,
    guest_enabled: true,
    guest_code: 'guestpwd9988',
    generated_text_whatsapp: 'Password: oldpass7',
    generated_text_instagram: 'Hello!\n\n[SS_ENC_PASS:v1:abc123.def456]',
  };
  let lastPatch = null;

  await withMockFetch(async (url, init) => {
    const u = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.includes('/rest/v1/delivery_access_logs') && method === 'POST') {
      return new Response('', { status: 201 });
    }
    if (u.includes('/rest/v1/deliveries?') && method === 'GET') {
      return new Response(JSON.stringify([liveDelivery]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/deliveries?') && method === 'PATCH') {
      lastPatch = JSON.parse(String(init?.body || '{}'));
      liveDelivery = { ...liveDelivery, ...lastPatch };
      return new Response(null, { status: 204 });
    }
    if (u.includes('/rest/v1/delivery_links?') || u.includes('/rest/v1/delivery_highlights?') || u.includes('/rest/v1/cull_sessions?') || u.includes('/rest/v1/invoices?')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${method} ${u}`);
  }, async () => {
    // 1. Guest cookie must be rejected with 401
    const guestRes = await worker.fetch(makeReq(`/api/guest-gallery?code=${liveDelivery.guest_code}`, { ip }), BASE_ENV, {});
    const guestCookie = String(guestRes.headers.get('set-cookie') || '').split(';')[0];
    const guestPwdRes = await worker.fetch(
      makeReq('/api/public-password-change', {
        method: 'POST',
        ip: '198.51.100.20',
        headers: { cookie: guestCookie },
        body: { slug: liveDelivery.short_code, currentPassword: INITIAL_PASS, newPassword: NEW_PASS },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(guestPwdRes.status, 401);

    // 2. Unlock on Device A and Device B -> both get v3 cookies bound to password_version=1
    const unlockA = await worker.fetch(
      makeReq('/api/unlock', { method: 'POST', ip, body: { slug: liveDelivery.short_code, password: INITIAL_PASS } }),
      BASE_ENV,
      {},
    );
    assert.equal(unlockA.status, 200);
    const cookieDeviceA = String(unlockA.headers.get('set-cookie') || '').split(';')[0];
    assert.match(decodeURIComponent(cookieDeviceA), /^ss_gallery_session=v3\./);

    const unlockB = await worker.fetch(
      makeReq('/api/unlock', { method: 'POST', ip, body: { slug: liveDelivery.short_code, password: INITIAL_PASS } }),
      BASE_ENV,
      {},
    );
    assert.equal(unlockB.status, 200);
    const cookieDeviceB = String(unlockB.headers.get('set-cookie') || '').split(';')[0];

    // 3. Rejects short password (400) and wrong current password (401)
    const tooShort = await worker.fetch(
      makeReq('/api/public-password-change', {
        method: 'POST',
        ip,
        headers: { cookie: cookieDeviceA },
        body: { slug: liveDelivery.short_code, currentPassword: INITIAL_PASS, newPassword: '12345' },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(tooShort.status, 400);

    const wrongCurrent = await worker.fetch(
      makeReq('/api/public-password-change', {
        method: 'POST',
        ip,
        headers: { cookie: cookieDeviceA },
        body: { slug: liveDelivery.short_code, currentPassword: 'wrong-key', newPassword: NEW_PASS },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(wrongCurrent.status, 401);

    // 4. Valid password change succeeds, strips [SS_ENC_PASS:...], bumps version to 2, issues new v3 cookie
    const changeRes = await worker.fetch(
      makeReq('/api/public-password-change', {
        method: 'POST',
        ip,
        headers: { cookie: cookieDeviceA },
        body: { slug: liveDelivery.short_code, currentPassword: INITIAL_PASS, newPassword: NEW_PASS },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(changeRes.status, 200);
    const changeJson = await changeRes.json();
    assert.equal(changeJson.ok, true);
    assert.equal(changeJson.passwordSetByClient, true);
    assert.equal(changeJson.passwordVersion, 2);

    const newCookieA = String(changeRes.headers.get('set-cookie') || '').split(';')[0];
    assert.match(decodeURIComponent(newCookieA), /^ss_gallery_session=v3\.del-pwd-change-1\.2\./);

    // Verify [SS_ENC_PASS:...] and plaintext password were completely stripped
    assert.equal(lastPatch.password, '');
    assert.equal(lastPatch.password_set_by_client, true);
    assert.equal(lastPatch.password_version, 2);
    assert.equal(lastPatch.generated_text_instagram.includes('[SS_ENC_PASS:'), false);
    assert.equal(lastPatch.generated_text_whatsapp.includes(INITIAL_PASS), false);

    // 5. Device B's old v3 cookie (version=1) is IMMEDIATELY invalidated (401), while Device A's refreshed v3 cookie (version=2) works (200)
    const staleCheckB = await worker.fetch(
      makeReq(`/api/gallery-session-check?slug=${liveDelivery.short_code}`, { ip, headers: { cookie: cookieDeviceB } }),
      BASE_ENV,
      {},
    );
    assert.equal(staleCheckB.status, 401);

    const stalePrintB = await worker.fetch(
      makeReq(`/api/public-print-photos?slug=${liveDelivery.short_code}`, { ip, headers: { cookie: cookieDeviceB } }),
      BASE_ENV,
      {},
    );
    assert.equal(stalePrintB.status, 401);

    const freshCheckA = await worker.fetch(
      makeReq(`/api/gallery-session-check?slug=${liveDelivery.short_code}`, { ip, headers: { cookie: newCookieA } }),
      BASE_ENV,
      {},
    );
    assert.equal(freshCheckA.status, 200);

    // 6. Old password no longer unlocks; new password unlocks
    const oldUnlock = await worker.fetch(
      makeReq('/api/unlock', { method: 'POST', ip, body: { slug: liveDelivery.short_code, password: INITIAL_PASS } }),
      BASE_ENV,
      {},
    );
    assert.equal(oldUnlock.status, 401);

    const newUnlock = await worker.fetch(
      makeReq('/api/unlock', { method: 'POST', ip, body: { slug: liveDelivery.short_code, password: NEW_PASS } }),
      BASE_ENV,
      {},
    );
    assert.equal(newUnlock.status, 200);
  });
});
