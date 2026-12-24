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
    assert.equal(revokedHlRes.status, 401);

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

test('Personal Vault: ss_vault_session signing, locked zero-leak, vault_version invalidation, R2 cover ownership, and 401 rejection on sensitive endpoints', async () => {
  const ip = '198.51.100.31';
  let liveClient = {
    id: 'client-vault-1',
    title: 'Ms.',
    name: 'Nadia Wijaya',
    vault_code: null,
    vault_enabled: false,
    vault_passcode_hash: null,
    vault_version: 1,
  };
  const ownedDelivery = {
    id: 'del-vault-owned-1',
    client_id: 'client-vault-1',
    folder_name: '2026.08.15 - Nadia Engagement',
    base_slug: '2026-08-15-nadia-engagement',
    short_code: 'nadiaeng1236',
    event_date: '2026-08-15',
    delivery_done: true,
    created_at: '2026-08-16T08:00:00Z',
  };
  const otherClientDelivery = {
    id: 'del-vault-other-2',
    client_id: 'client-other-99',
    folder_name: '2026.09.01 - Someone Else',
    base_slug: '2026-09-01-someone-else',
    short_code: 'othergal9999',
    event_date: '2026-09-01',
    delivery_done: true,
    created_at: '2026-09-02T08:00:00Z',
  };
  const ownedCover = {
    id: 'hl-vault-cover-1',
    delivery_id: ownedDelivery.id,
    role: 'cover',
    r2_key: `highlights/${ownedDelivery.id}/cover-test.webp`,
  };
  const otherCover = {
    id: 'hl-vault-cover-2',
    delivery_id: otherClientDelivery.id,
    role: 'cover',
    r2_key: `highlights/${otherClientDelivery.id}/cover-other.webp`,
  };

  const mockBucket = {
    async get(key) {
      if (key === ownedCover.r2_key || key === otherCover.r2_key) {
        return {
          body: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
          httpMetadata: { contentType: 'image/webp' },
        };
      }
      return null;
    },
  };
  const envWithR2 = { ...BASE_ENV, PROOFING_BUCKET: mockBucket };

  await withMockFetch(async (url, init) => {
    const u = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.includes('/rest/v1/clients?')) {
      if (method === 'PATCH') {
        const patch = JSON.parse(String(init?.body || '{}'));
        liveClient = { ...liveClient, ...patch };
        return new Response(null, { status: 204 });
      }
      if (u.includes('vault_code=eq.')) {
        const match = u.match(/vault_code=eq\.([^&]+)/);
        const requestedCode = match ? decodeURIComponent(match[1]) : '';
        const ok = liveClient.vault_enabled && liveClient.vault_code && liveClient.vault_code === requestedCode;
        return new Response(JSON.stringify(ok ? [liveClient] : []), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(`id=eq.${liveClient.id}`)) {
        return new Response(JSON.stringify([liveClient]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/deliveries?')) {
      if (u.includes(`client_id=eq.${liveClient.id}`)) {
        return new Response(JSON.stringify([ownedDelivery]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(`id=eq.${ownedDelivery.id}`) || u.includes(`short_code=eq.${ownedDelivery.short_code}`)) {
        return new Response(JSON.stringify([ownedDelivery]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(`id=eq.${otherClientDelivery.id}`) || u.includes(`short_code=eq.${otherClientDelivery.short_code}`)) {
        return new Response(JSON.stringify([otherClientDelivery]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('guest_code=eq.')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([PASSWORDED_DELIVERY]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/invoices?') || u.includes('/rest/v1/payment_proofs?') || u.includes('/rest/v1/print_selection_')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_highlights?')) {
      if (u.includes(ownedCover.id) || u.includes(ownedDelivery.id)) {
        return new Response(JSON.stringify([ownedCover]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(otherCover.id)) {
        return new Response(JSON.stringify([otherCover]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (method === 'GET' && u.includes('/rest/v1/')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${method} ${u}`);
  }, async () => {
    // 1. Unauthenticated admin vault call must be rejected with 401
    const unauthVaultUpdate = await worker.fetch(
      makeReq('/api/db-client-vault', { method: 'POST', ip, body: { clientId: liveClient.id, action: 'enable' } }),
      envWithR2,
      {},
    );
    assert.equal(unauthVaultUpdate.status, 401);

    // 2. Admin enables vault -> generates vault_code + 6-char passcode + PBKDF2-SHA256 hash
    const adminLogin = await worker.fetch(
      makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
      envWithR2,
      {},
    );
    assert.equal(adminLogin.status, 200);
    const adminCookie = String(adminLogin.headers.get('set-cookie') || '').split(';')[0];

    const enableRes = await worker.fetch(
      makeReq('/api/db-client-vault', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { clientId: liveClient.id, action: 'enable' },
      }),
      envWithR2,
      {},
    );
    assert.equal(enableRes.status, 200);
    const enableData = await enableRes.json();
    assert.equal(enableData.ok, true);
    assert.equal(enableData.vault.vault_enabled, true);
    assert.match(enableData.vault.vault_code, /^[a-z0-9]{12}$/);
    assert.equal(enableData.vault.has_passcode, true);
    assert.ok(enableData.generatedPasscode && enableData.generatedPasscode.length >= 6);
    assert.match(String(liveClient.vault_passcode_hash || ''), /^pbkdf2_sha256\$100000\$/);
    const vaultCode = enableData.vault.vault_code;
    const initialPasscode = enableData.generatedPasscode;

    // 3. GET /api/vault without session returns locked=true with zero leak (no sessions/deliveries)
    const lockedRes = await worker.fetch(makeReq(`/api/vault?code=${vaultCode}`, { ip }), envWithR2, {});
    assert.equal(lockedRes.status, 200);
    const lockedData = await lockedRes.json();
    assert.equal(lockedData.ok, true);
    assert.equal(lockedData.locked, true);
    assert.equal(lockedData.clientName, 'Ms. Nadia Wijaya');
    assert.equal(lockedData.sessions, undefined);
    assert.equal(lockedData.deliveries, undefined);

    // 4. Wrong passcode fails with 401; valid passcode unlocks & sets ss_vault_session v1 cookie
    const badUnlock = await worker.fetch(
      makeReq('/api/vault-unlock', { method: 'POST', ip, body: { code: vaultCode, passcode: 'WRONG1' } }),
      envWithR2,
      {},
    );
    assert.equal(badUnlock.status, 401);

    const unlockRes = await worker.fetch(
      makeReq('/api/vault-unlock', { method: 'POST', ip, body: { code: vaultCode, passcode: initialPasscode } }),
      envWithR2,
      {},
    );
    assert.equal(unlockRes.status, 200);
    const setCookieHeader = String(unlockRes.headers.get('set-cookie') || '');
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /Secure/i);
    assert.match(setCookieHeader, /SameSite=Lax/i);
    const vaultCookie = setCookieHeader.split(';')[0];
    assert.match(decodeURIComponent(vaultCookie), /^ss_vault_session=v1:client-vault-1:1:\d+:[A-Za-z0-9_-]+$/);

    const unlockedData = await unlockRes.json();
    assert.equal(unlockedData.ok, true);
    assert.equal(unlockedData.locked, false);
    assert.equal(unlockedData.sessions.length, 1);
    const [sessionItem] = unlockedData.sessions;
    assert.equal(sessionItem.id, ownedDelivery.id);
    assert.equal(sessionItem.folder, ownedDelivery.folder_name);
    assert.equal(sessionItem.eventDate, ownedDelivery.event_date);
    assert.equal(sessionItem.galleryPath, `/${ownedDelivery.short_code}`);
    assert.equal(sessionItem.status, 'Delivered');
    assert.match(sessionItem.coverImageUrl, /^\/api\/vault-highlight-image\?/);
    // Zero sensitive fields exposed
    assert.equal(sessionItem.invoice, undefined);
    assert.equal(sessionItem.grand_total, undefined);
    assert.equal(sessionItem.r2_key, undefined);
    assert.equal(sessionItem.password, undefined);

    // 5. GET /api/vault with valid ss_vault_session stays unlocked
    const recheckRes = await worker.fetch(
      makeReq(`/api/vault?code=${vaultCode}`, { ip, headers: { cookie: vaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(recheckRes.status, 200);
    const recheckData = await recheckRes.json();
    assert.equal(recheckData.locked, false);
    assert.equal(recheckData.sessions.length, 1);

    // 6. GET /api/vault-highlight-image allows owned cover, blocks cross-client delivery with 401
    const ownedImgRes = await worker.fetch(
      makeReq(sessionItem.coverImageUrl, { ip, headers: { cookie: vaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(ownedImgRes.status, 200);
    assert.equal(ownedImgRes.headers.get('x-content-type-options'), 'nosniff');

    const crossClientImgRes = await worker.fetch(
      makeReq(`/api/vault-highlight-image?deliveryId=${otherClientDelivery.id}&id=${otherCover.id}`, {
        ip,
        headers: { cookie: vaultCookie },
      }),
      envWithR2,
      {},
    );
    assert.equal(crossClientImgRes.status, 401);

    // 7a. Active ss_vault_session seamlessly unlocks the client's own non-vendor deliveries
    const ownedUnlockRes = await worker.fetch(
      makeReq('/api/unlock', {
        method: 'POST',
        ip,
        headers: { cookie: vaultCookie },
        body: { slug: ownedDelivery.short_code, password: '' },
      }),
      envWithR2,
      {},
    );
    assert.equal(ownedUnlockRes.status, 200);
    const ownedUnlockData = await ownedUnlockRes.json();
    assert.equal(ownedUnlockData.ok, true);
    assert.equal(ownedUnlockData.unlockedViaVault, true);
    assert.equal(ownedUnlockData.vaultPath, `/v/${vaultCode}`);

    const ownedSessionCheckRes = await worker.fetch(
      makeReq(`/api/gallery-session-check?slug=${ownedDelivery.short_code}`, { ip, headers: { cookie: vaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(ownedSessionCheckRes.status, 200);

    const ownedHighlightRes = await worker.fetch(
      makeReq(`/api/public-highlight-image?slug=${ownedDelivery.short_code}&id=${ownedCover.id}`, { ip, headers: { cookie: vaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(ownedHighlightRes.status, 200);

    // 7b. Dedicated ss_vault_session MUST still be rejected (401) by all admin, guest, and cross-client endpoints
    const blockedRequests = [
      makeReq('/api/db', { ip, headers: { cookie: vaultCookie } }),
      makeReq('/api/db-guest-share', { method: 'POST', ip, headers: { cookie: vaultCookie }, body: { deliveryId: ownedDelivery.id, enabled: true } }),
      makeReq('/api/db-client-vault', { method: 'POST', ip, headers: { cookie: vaultCookie }, body: { clientId: liveClient.id, action: 'disable' } }),
      makeReq(`/api/public-invoice?slug=${otherClientDelivery.short_code}`, { ip, headers: { cookie: vaultCookie } }),
      makeReq(`/api/public-payment-proofs?slug=${otherClientDelivery.short_code}`, { ip, headers: { cookie: vaultCookie } }),
      makeReq(`/api/public-print-photos?slug=${otherClientDelivery.short_code}`, { ip, headers: { cookie: vaultCookie } }),
      makeReq('/api/public-print-toggle', { method: 'POST', ip, headers: { cookie: vaultCookie }, body: { slug: otherClientDelivery.short_code, photoId: 'p1', selected: true } }),
      makeReq('/api/public-guest-share', { method: 'POST', ip, headers: { cookie: vaultCookie }, body: { slug: otherClientDelivery.short_code, enabled: true } }),
      makeReq('/api/public-password-change', { method: 'POST', ip, headers: { cookie: vaultCookie }, body: { slug: otherClientDelivery.short_code, currentPassword: 'x', newPassword: 'newpassword123' } }),
      makeReq(`/api/gallery-session-check?slug=${otherClientDelivery.short_code}`, { ip, headers: { cookie: vaultCookie } }),
      makeReq(`/api/public-highlight-image?slug=${otherClientDelivery.short_code}&id=${otherCover.id}`, { ip, headers: { cookie: vaultCookie } }),
      makeReq(`/api/guest-gallery?code=${vaultCode}`, { ip, headers: { cookie: vaultCookie } }),
      makeReq('/api/guest-gallery', { ip, headers: { cookie: vaultCookie } }),
    ];
    for (const req of blockedRequests) {
      const res = await worker.fetch(req, envWithR2, {});
      assert.equal(res.status, 401, `Expected 401 for ${req.method} ${new URL(req.url).pathname} with ss_vault_session, got ${res.status}`);
    }

    // 8. Resetting passcode bumps vault_version -> immediately invalidates old ss_vault_session
    const resetRes = await worker.fetch(
      makeReq('/api/db-client-vault', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { clientId: liveClient.id, action: 'reset_passcode', passcode: 'vault-new-99' },
      }),
      envWithR2,
      {},
    );
    assert.equal(resetRes.status, 200);
    const resetData = await resetRes.json();
    assert.equal(resetData.vault.vault_version, 2);

    const staleVaultGet = await worker.fetch(
      makeReq(`/api/vault?code=${vaultCode}`, { ip, headers: { cookie: vaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(staleVaultGet.status, 200);
    const staleVaultData = await staleVaultGet.json();
    assert.equal(staleVaultData.locked, true);
    assert.equal(staleVaultData.sessions, undefined);

    const staleVaultImg = await worker.fetch(
      makeReq(sessionItem.coverImageUrl, { ip, headers: { cookie: vaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(staleVaultImg.status, 401);

    // Old passcode no longer works; new passcode mints v1:...:2:... cookie
    const oldPassUnlock = await worker.fetch(
      makeReq('/api/vault-unlock', { method: 'POST', ip, body: { code: vaultCode, passcode: initialPasscode } }),
      envWithR2,
      {},
    );
    assert.equal(oldPassUnlock.status, 401);

    const newPassUnlock = await worker.fetch(
      makeReq('/api/vault-unlock', { method: 'POST', ip, body: { code: vaultCode, passcode: 'vault-new-99' } }),
      envWithR2,
      {},
    );
    assert.equal(newPassUnlock.status, 200);
    const newVaultCookie = String(newPassUnlock.headers.get('set-cookie') || '').split(';')[0];
    assert.match(decodeURIComponent(newVaultCookie), /^ss_vault_session=v1:client-vault-1:2:\d+:[A-Za-z0-9_-]+$/);

    // 9. Disabling vault makes /api/vault return 404 and invalidates cover image access
    const disableRes = await worker.fetch(
      makeReq('/api/db-client-vault', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { clientId: liveClient.id, action: 'disable' },
      }),
      envWithR2,
      {},
    );
    assert.equal(disableRes.status, 200);

    const disabledGet = await worker.fetch(
      makeReq(`/api/vault?code=${vaultCode}`, { ip, headers: { cookie: newVaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(disabledGet.status, 404);

    const disabledImg = await worker.fetch(
      makeReq(sessionItem.coverImageUrl, { ip, headers: { cookie: newVaultCookie } }),
      envWithR2,
      {},
    );
    assert.equal(disabledImg.status, 401);
  });
});

test('POST /api/delivery-highlight-from-print enforces admin auth, copies into isolated highlights/ R2 prefix, replaces cover, and caps sneak peek at 6', async () => {
  const ip = '198.51.100.39';
  const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
  const r2Store = new Map([
    ['print/del-hl-print/LYR-003.webp', { bytes: webpBytes, contentType: 'image/webp' }],
  ]);
  const deletedKeys = [];
  let highlightRows = [];

  const mockBucket = {
    async get(key) {
      const entry = r2Store.get(key);
      if (!entry) return null;
      return {
        httpMetadata: { contentType: entry.contentType },
        async arrayBuffer() {
          return entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength);
        },
      };
    },
    async put(key, value, opts = {}) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      r2Store.set(key, { bytes, contentType: opts.httpMetadata?.contentType || 'image/webp' });
    },
    async delete(key) {
      deletedKeys.push(key);
      r2Store.delete(key);
    },
  };
  const envWithR2 = { ...BASE_ENV, PROOFING_BUCKET: mockBucket };

  await withMockFetch(async (url, init) => {
    const u = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([{ id: 'del-hl-print', short_code: 'hlprint12367' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/print_photos?')) {
      if (u.includes('id=eq.print-1') && u.includes('delivery_id=eq.del-hl-print')) {
        return new Response(JSON.stringify([{
          id: 'print-1',
          delivery_id: 'del-hl-print',
          filename: 'LYR-003.webp',
          r2_key: 'print/del-hl-print/LYR-003.webp',
        }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_highlights')) {
      if (method === 'GET') {
        return new Response(JSON.stringify(highlightRows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'DELETE') {
        if (u.includes('role=eq.cover')) {
          highlightRows = highlightRows.filter((row) => row.role !== 'cover');
        }
        return new Response(null, { status: 204 });
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}'));
        const created = { id: `hl-${highlightRows.length + 1}`, ...body };
        highlightRows.push(created);
        return new Response(JSON.stringify([created]), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    throw new Error(`Unexpected fetch: ${method} ${u}`);
  }, async () => {
    // 1. Unauthenticated rejected with 401
    const unauth = await worker.fetch(
      makeReq('/api/delivery-highlight-from-print', {
        method: 'POST',
        ip,
        body: { deliveryId: 'del-hl-print', printPhotoId: 'print-1', role: 'cover' },
      }),
      envWithR2,
      {},
    );
    assert.equal(unauth.status, 401);

    // Sign in as admin
    const login = await worker.fetch(
      makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
      envWithR2,
      {},
    );
    assert.equal(login.status, 200);
    const adminCookie = String(login.headers.get('set-cookie') || '').split(';')[0];

    // 2. Unknown or cross-delivery printPhotoId returns 404
    const missing = await worker.fetch(
      makeReq('/api/delivery-highlight-from-print', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { deliveryId: 'del-hl-print', printPhotoId: 'other-photo', role: 'cover' },
      }),
      envWithR2,
      {},
    );
    assert.equal(missing.status, 404);

    // 3. Promote print photo to Cover -> copied to isolated highlights/ prefix
    const firstCover = await worker.fetch(
      makeReq('/api/delivery-highlight-from-print', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { deliveryId: 'del-hl-print', printPhotoId: 'print-1', role: 'cover' },
      }),
      envWithR2,
      {},
    );
    assert.equal(firstCover.status, 200);
    const firstCoverKey = highlightRows.find((r) => r.role === 'cover')?.r2_key || '';
    assert.match(firstCoverKey, /^highlights\/del-hl-print\/.+-cover\.webp$/);
    assert.equal(r2Store.has('print/del-hl-print/LYR-003.webp'), true);

    // 4. Replacing Cover deletes previous cover R2 key while keeping source print photo intact
    const secondCover = await worker.fetch(
      makeReq('/api/delivery-highlight-from-print', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { deliveryId: 'del-hl-print', printPhotoId: 'print-1', role: 'cover' },
      }),
      envWithR2,
      {},
    );
    assert.equal(secondCover.status, 200);
    assert.equal(deletedKeys.includes(firstCoverKey), true);
    assert.equal(r2Store.has('print/del-hl-print/LYR-003.webp'), true);

    // 5. Total Hero Highlights cap is 6 (1 existing cover + 5 peeks = 6; 7th rejected with 400)
    for (let i = 0; i < 5; i += 1) {
      const peekRes = await worker.fetch(
        makeReq('/api/delivery-highlight-from-print', {
          method: 'POST',
          ip,
          headers: { cookie: adminCookie },
          body: { deliveryId: 'del-hl-print', printPhotoId: 'print-1', role: 'peek' },
        }),
        envWithR2,
        {},
      );
      assert.equal(peekRes.status, 200);
    }
    const seventhHero = await worker.fetch(
      makeReq('/api/delivery-highlight-from-print', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { deliveryId: 'del-hl-print', printPhotoId: 'print-1', role: 'peek' },
      }),
      envWithR2,
      {},
    );
    assert.equal(seventhHero.status, 400);
  });
});

test('POST /api/delivery-highlights-shuffle-from-print enforces admin auth, shuffles up to 6 selected print photos into highlights/, and replaces old highlights cleanly', async () => {
  const ip = '198.51.100.41';
  const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
  const r2Store = new Map([
    ['highlights/del-shuf/existing-cover.webp', { bytes: webpBytes, contentType: 'image/webp' }],
    ['highlights/del-shuf/old-peek-1.webp', { bytes: webpBytes, contentType: 'image/webp' }],
  ]);
  const selectedPrintRows = [];
  for (let i = 1; i <= 8; i += 1) {
    const key = `print/del-shuf/LYR-00${i}.webp`;
    r2Store.set(key, { bytes: webpBytes, contentType: 'image/webp' });
    selectedPrintRows.push({
      id: `p-${i}`,
      delivery_id: 'del-shuf',
      filename: `LYR-00${i}.webp`,
      r2_key: key,
    });
  }
  const deletedKeys = [];
  let highlightRows = [
    { id: 'hl-cover', delivery_id: 'del-shuf', role: 'cover', r2_key: 'highlights/del-shuf/existing-cover.webp', filename: 'cover.webp', sort_order: 0, bytes: 16 },
    { id: 'hl-old-peek', delivery_id: 'del-shuf', role: 'peek', r2_key: 'highlights/del-shuf/old-peek-1.webp', filename: 'old.webp', sort_order: 1, bytes: 16 },
  ];

  const mockBucket = {
    async get(key) {
      const entry = r2Store.get(key);
      if (!entry) return null;
      return {
        httpMetadata: { contentType: entry.contentType },
        async arrayBuffer() {
          return entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength);
        },
      };
    },
    async put(key, value, opts = {}) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      r2Store.set(key, { bytes, contentType: opts.httpMetadata?.contentType || 'image/webp' });
    },
    async delete(key) {
      deletedKeys.push(key);
      r2Store.delete(key);
    },
  };
  const envWithR2 = { ...BASE_ENV, PROOFING_BUCKET: mockBucket };

  await withMockFetch(async (url, init) => {
    const u = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([{ id: 'del-shuf', short_code: 'shuf1236789a' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/print_photos?') && u.includes('selected=eq.true')) {
      return new Response(JSON.stringify(selectedPrintRows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_highlights')) {
      if (method === 'GET') {
        return new Response(JSON.stringify(highlightRows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'DELETE') {
        highlightRows = [];
        return new Response(null, { status: 204 });
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}'));
        const rows = Array.isArray(body) ? body : [body];
        const created = rows.map((r, idx) => ({ id: `hl-new-${idx + 1}`, ...r }));
        highlightRows.push(...created);
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    throw new Error(`Unexpected fetch: ${method} ${u}`);
  }, async () => {
    const unauth = await worker.fetch(
      makeReq('/api/delivery-highlights-shuffle-from-print', {
        method: 'POST',
        ip,
        body: { deliveryId: 'del-shuf' },
      }),
      envWithR2,
      {},
    );
    assert.equal(unauth.status, 401);

    const login = await worker.fetch(
      makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
      envWithR2,
      {},
    );
    const adminCookie = String(login.headers.get('set-cookie') || '').split(';')[0];

    const res = await worker.fetch(
      makeReq('/api/delivery-highlights-shuffle-from-print', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { deliveryId: 'del-shuf', count: 6 },
      }),
      envWithR2,
      {},
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.addedCount, 6);
    assert.equal(data.highlights.length, 6);

    // Old highlight R2 objects cleaned up; all print source objects remain untouched
    assert.equal(deletedKeys.includes('highlights/del-shuf/old-peek-1.webp'), true);
    assert.equal(deletedKeys.includes('highlights/del-shuf/existing-cover.webp'), true);
    for (const row of selectedPrintRows) {
      assert.equal(r2Store.has(row.r2_key), true);
    }
    for (const row of highlightRows) {
      assert.match(row.r2_key, /^highlights\/del-shuf\/.+-peek\.webp$/);
    }
  });
});

test('POST /api/* enforces CSRF origin, fetch-site, and referer validation for JSON and multipart routes', async () => {
  const ip = '198.51.100.81';
  const login = await worker.fetch(
    makeReq('/api/admin-check', {
      method: 'POST',
      ip,
      headers: { origin: 'https://sshots.pages.dev' },
      body: { password: BASE_ENV.ADMIN_PASSWORD },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(login.status, 200);
  const adminCookie = String(login.headers.get('set-cookie') || '').split(';')[0];

  // Cross-origin JSON POST blocked with 403
  const evilJson = await worker.fetch(
    makeReq('/api/db-delete', {
      method: 'POST',
      ip,
      headers: { cookie: adminCookie, origin: 'https://evil.example' },
      body: { id: 'del-1' },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(evilJson.status, 403);

  // Cross-origin multipart/form-data POST blocked with 403 before reaching handler
  const form = new FormData();
  form.set('deliveryId', 'del-1');
  const evilMultipart = await worker.fetch(
    new Request('https://sshots.pages.dev/api/delivery-highlight-upload', {
      method: 'POST',
      headers: {
        'cf-connecting-ip': ip,
        cookie: adminCookie,
        origin: 'https://evil.example',
      },
      body: form,
    }),
    BASE_ENV,
    {},
  );
  assert.equal(evilMultipart.status, 403);

  // Origin: null (sandboxed iframe / data: URL) blocked with 403
  const nullOrigin = await worker.fetch(
    makeReq('/api/public-print-toggle', {
      method: 'POST',
      ip,
      headers: { origin: 'null' },
      body: { deliveryId: 'del-1', photoId: 'p-1' },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(nullOrigin.status, 403);

  // Sec-Fetch-Site: cross-site (without Origin) blocked with 403
  const crossSite = await worker.fetch(
    makeReq('/api/db-delete', {
      method: 'POST',
      ip,
      headers: { cookie: adminCookie, 'sec-fetch-site': 'cross-site' },
      body: { id: 'del-1' },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(crossSite.status, 403);

  // Untrusted Referer (without Origin) blocked with 403
  const evilReferer = await worker.fetch(
    makeReq('/api/db-delete', {
      method: 'POST',
      ip,
      headers: { cookie: adminCookie, referer: 'https://evil.example/csrf.html' },
      body: { id: 'del-1' },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(evilReferer.status, 403);

  // Preview deploy same-origin POST is allowed
  const previewLogin = await worker.fetch(
    new Request('https://preview-abc123.sshots.pages.dev/api/admin-check', {
      method: 'POST',
      headers: {
        'cf-connecting-ip': ip,
        'content-type': 'application/json',
        origin: 'https://preview-abc123.sshots.pages.dev',
      },
      body: JSON.stringify({ password: BASE_ENV.ADMIN_PASSWORD }),
    }),
    BASE_ENV,
    {},
  );
  assert.equal(previewLogin.status, 200);
});

test('ADMIN_SESSION_SECRET decouples session cookie HMAC signing from ADMIN_PASSWORD rotation', async () => {
  const ip = '198.51.100.82';
  const envWithSecret = {
    ...BASE_ENV,
    ADMIN_SESSION_SECRET: 'dedicated-random-session-secret-xyz987',
  };

  // Mint cookie with ADMIN_SESSION_SECRET configured
  const login = await worker.fetch(
    makeReq('/api/admin-check', {
      method: 'POST',
      ip,
      body: { password: envWithSecret.ADMIN_PASSWORD },
    }),
    envWithSecret,
    {},
  );
  assert.equal(login.status, 200);
  const dedicatedCookie = String(login.headers.get('set-cookie') || '').split(';')[0];

  // Rotating ADMIN_PASSWORD does NOT invalidate cookies signed by ADMIN_SESSION_SECRET
  const rotatedPasswordEnv = {
    ...envWithSecret,
    ADMIN_PASSWORD: 'brand-new-admin-password-456',
  };
  const stillValid = await worker.fetch(
    makeReq('/api/admin-check', {
      method: 'POST',
      ip,
      headers: { cookie: dedicatedCookie },
      body: {},
    }),
    rotatedPasswordEnv,
    {},
  );
  assert.equal(stillValid.status, 200);

  // Cookie minted WITHOUT ADMIN_SESSION_SECRET (using ADMIN_PASSWORD fallback) is rejected once ADMIN_SESSION_SECRET is set
  const legacyLogin = await worker.fetch(
    makeReq('/api/admin-check', {
      method: 'POST',
      ip,
      body: { password: BASE_ENV.ADMIN_PASSWORD },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(legacyLogin.status, 200);
  const legacyCookie = String(legacyLogin.headers.get('set-cookie') || '').split(';')[0];

  const rejectedLegacy = await worker.fetch(
    makeReq('/api/admin-check', {
      method: 'POST',
      ip,
      headers: { cookie: legacyCookie },
      body: {},
    }),
    envWithSecret,
    {},
  );
  assert.equal(rejectedLegacy.status, 401);
});

test('HTML responses include Strict-Transport-Security and PasswordGate has no stale 15m SESSION_MS constant', async () => {
  const envWithAssets = {
    ...BASE_ENV,
    ASSETS: {
      async fetch() {
        return new Response('<!doctype html><html><body>ok</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
  };
  const res = await worker.fetch(makeReq('/', { method: 'GET' }), envWithAssets, {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');

  const gateSrc = readFileSync(resolve('src/components/PasswordGate.jsx'), 'utf8');
  assert.equal(gateSrc.includes('const SESSION_MS'), false, 'PasswordGate.jsx should not keep an unused 15m SESSION_MS constant');
});

test('POST /api/clients-save accepts Mandarin/Unicode client names like 蔡慧思', async () => {
  const ip = '198.51.100.83';
  const login = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    BASE_ENV,
    {},
  );
  const adminCookie = String(login.headers.get('set-cookie') || '').split(';')[0];

  let savedPayload = null;
  await withMockFetch(async (url, opts = {}) => {
    const u = String(url);
    const method = String(opts.method || 'GET').toUpperCase();
    if (u.includes('/rest/v1/clients?select=*&normalized_name=eq.')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/clients') && method === 'POST') {
      savedPayload = JSON.parse(opts.body);
      return new Response(JSON.stringify([{ id: 'client-cjk-1', ...savedPayload }]), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if ((u.includes('/rest/v1/invoices?') || u.includes('/rest/v1/deliveries?')) && method === 'GET') {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch: ${method} ${u}`);
  }, async () => {
    const res = await worker.fetch(
      makeReq('/api/clients-save', {
        method: 'POST',
        ip,
        headers: { cookie: adminCookie },
        body: { title: 'Ms.', name: '蔡慧思', contact: '@ggolombina' },
      }),
      BASE_ENV,
      {},
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(savedPayload?.name, '蔡慧思');
    assert.equal(savedPayload?.normalized_name, '蔡慧思');
  });
});

test('Personal Vault excludes vendor deliveries and GET /g/<shortCode> redirects 301 while folder slug still blocks 404', async () => {
  const ip = '198.51.100.84';
  const login = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    BASE_ENV,
    {},
  );
  const adminCookie = String(login.headers.get('set-cookie') || '').split(';')[0];

  const clientRow = {
    id: 'client-rika-1',
    title: 'Ms.',
    name: 'Rika Lorenzo',
    vault_code: 'rikavault123',
    vault_enabled: true,
    vault_passcode_hash: 'pbkdf2_sha256$100000$salt$hash',
    vault_version: 1,
  };
  const clientDelivery = {
    id: 'del-client-1',
    client_id: 'client-rika-1',
    title: 'Ms.',
    client_name: 'Rika Lorenzo',
    folder_name: '260812 Jason ( 4th Birthday )',
    base_slug: '260812-jason-4th-birthday',
    short_code: 'tzbim3m3izpf',
    event_date: '2026-08-12',
    event_key: 'evt-1',
    delivery_done: true,
    created_at: '2026-08-13T00:00:00Z',
  };
  const vendorDelivery = {
    id: 'del-vendor-2',
    client_id: 'client-rika-1',
    title: '',
    client_name: 'Decor Vendor',
    folder_name: '260812 Jason ( 4th Birthday )',
    base_slug: '260812-jason-4th-birthday',
    short_code: 'vendcode9876',
    event_date: '2026-08-12',
    event_key: 'evt-1',
    delivery_done: true,
    created_at: '2026-08-13T00:01:00Z',
  };

  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/clients?select=*&vault_code=eq.rikavault123')) {
      return new Response(JSON.stringify([clientRow]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/deliveries?select=id,client_id,title,')) {
      return new Response(JSON.stringify([clientDelivery, vendorDelivery]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/invoices?select=id,invoice_data&client_id=eq.client-rika-1')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/delivery_highlights?')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/deliveries?') && u.includes('short_code=eq.abc123def678')) {
      return new Response(JSON.stringify([PASSWORDED_DELIVERY]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([PASSWORDED_DELIVERY]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const vaultRes = await worker.fetch(
      makeReq('/api/vault?code=rikavault123', { ip, headers: { cookie: adminCookie } }),
      BASE_ENV,
      {},
    );
    assert.equal(vaultRes.status, 200);
    const vaultData = await vaultRes.json();
    assert.equal(vaultData.sessions.length, 1);
    assert.equal(vaultData.sessions[0].id, 'del-client-1');
    assert.equal(vaultData.sessions[0].galleryPath, '/tzbim3m3izpf');

    // /g/<shortCode> redirects 301 to /<shortCode> even when delivery has a password
    const shortRedirect = await worker.fetch(
      makeReq(`/g/${PASSWORDED_DELIVERY.short_code}`, { ip }),
      BASE_ENV,
      {},
    );
    assert.equal(shortRedirect.status, 301);
    assert.equal(shortRedirect.headers.get('location'), `https://sshots.pages.dev/${PASSWORDED_DELIVERY.short_code}`);

    // /g/<folder-slug> on passworded delivery remains blocked with 404
    const folderBlocked = await worker.fetch(
      makeReq('/g/2026-12-08-jane-doe', { ip }),
      BASE_ENV,
      {},
    );
    assert.equal(folderBlocked.status, 404);
  });

  const { buildVaultMessage } = await import('../features/deliveries/deliveryMessages.js');
  const msg = buildVaultMessage({
    title: 'Ms.',
    clientName: '蔡慧思',
    link: 'https://sshots.pages.dev/v/rikavault123',
    passcode: 'abc789',
  });
  assert.match(msg, /蔡慧思/);
  assert.match(msg, /https:\/\/sshots\.pages\.dev\/v\/rikavault123/);
  assert.match(msg, /abc789/);
});

test('GET /api/db?q= matches folder names, Hanzi names via Pinyin, @usernames, and phone numbers without dashes/spaces', async () => {
  const ip = '198.51.100.85';
  const login = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    BASE_ENV,
    {},
  );
  const adminCookie = String(login.headers.get('set-cookie') || '').split(';')[0];

  const clients = [
    { id: 'c-cai', title: 'Ms.', name: '蔡慧思', normalized_name: '蔡慧思', contact: '@ggolombina', updated_at: '2026-07-23T00:00:00Z' },
    { id: 'c-angeline', title: 'Ms.', name: 'Angeline Tan', normalized_name: 'angeline tan', contact: '+62 822-6755-5557', updated_at: '2026-07-03T00:00:00Z' },
  ];
  const deliveries = [
    {
      id: 'd-cai',
      client_id: 'c-cai',
      title: 'Ms.',
      client_name: '蔡慧思',
      folder_name: '260723 Louwel Marbin ( 3rd Birthday )',
      base_slug: '260723-louwel-marbin-3rd-birthday',
      short_code: 'iew9jqreuosw',
      event_date: '2026-07-23',
      delivery_done: true,
      created_at: '2026-07-23T00:00:00Z',
    },
    {
      id: 'd-angeline',
      client_id: 'c-angeline',
      title: 'Ms.',
      client_name: 'Angeline Tan',
      folder_name: '260703 Baby Shower',
      base_slug: '260703-baby-shower',
      short_code: 'angeline1236',
      event_date: '2026-07-03',
      delivery_done: true,
      created_at: '2026-07-03T00:00:00Z',
    },
  ];
  const invoices = [
    {
      id: 'inv-cai',
      client_id: 'c-cai',
      client_name: '蔡慧思',
      client_contact: '@ggolombina',
      status: 'paid',
      event_date: '2026-07-23',
      invoice_date: '2026-07-01',
      venue: 'JW Marriott',
      invoice_data: { delivery_id: 'd-cai' },
      updated_at: '2026-07-23T00:00:00Z',
    },
  ];

  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/deliveries?')) return new Response(JSON.stringify(deliveries), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/rest/v1/invoices?')) return new Response(JSON.stringify(invoices), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/rest/v1/clients?')) return new Response(JSON.stringify(clients), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/rest/v1/payment_proofs?')) return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/rest/v1/print_photos?')) return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/rest/v1/delivery_links?')) return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/rest/v1/delivery_access_logs?')) return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/rest/v1/cull_sessions?')) return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const queryIds = async (q) => {
      const res = await worker.fetch(
        makeReq(`/api/db?q=${encodeURIComponent(q)}`, { ip, headers: { cookie: adminCookie } }),
        BASE_ENV,
        {},
      );
      assert.equal(res.status, 200);
      return res.json();
    };

    // 1. Folder name search finds 蔡慧思 and keeps her linked invoice attached
    const byFolder = await queryIds('louwel');
    assert.deepEqual(byFolder.clients.map((c) => c.client_id), ['c-cai']);
    assert.deepEqual(byFolder.invoices.map((i) => i.id), ['inv-cai']);

    // 2. Pinyin search (spaced, compact, initials) finds Hanzi client 蔡慧思
    for (const py of ['cai', 'cai hui si', 'caihuisi', 'chs']) {
      const res = await queryIds(py);
      assert.deepEqual(res.clients.map((c) => c.client_id), ['c-cai'], `Expected pinyin query "${py}" to match 蔡慧思`);
    }

    // 3. Username with or without '@'
    for (const handle of ['ggolombina', '@ggolombina']) {
      const res = await queryIds(handle);
      assert.deepEqual(res.clients.map((c) => c.client_id), ['c-cai'], `Expected handle query "${handle}" to match 蔡慧思`);
    }

    // 4. Phone number without spaces/dashes and with 08 / 62 / bare local prefix
    for (const phone of ['082267555557', '82267555557', '6282267555557', '0822-6755', '+62 822 6755']) {
      const res = await queryIds(phone);
      assert.deepEqual(res.clients.map((c) => c.client_id), ['c-angeline'], `Expected phone query "${phone}" to match Angeline Tan`);
    }
  });
});

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function mockEncryptDriveToken(secret, plaintext) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ss-gallery-aes-gcm-v1|${secret}`));
  const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return `ss_drive_enc:v1:${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ct))}`;
}

test('PR 1 security: Drive proxy blocks SVG/HTML (415) and enforces CSP + nosniff + attachment on full downloads', async () => {
  const ip = '198.51.100.71';
  const env = {
    ...BASE_ENV,
    ENCRYPTION_KEY: 'test-drive-encryption-key-32-bytes!!',
    GOOGLE_DRIVE_CLIENT_ID: 'cid',
    GOOGLE_DRIVE_CLIENT_SECRET: 'csec',
  };
  const loginRes = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    env,
    {},
  );
  assert.equal(loginRes.status, 200);
  const adminCookie = String(loginRes.headers.get('set-cookie') || '').split(';')[0];
  const encAccess = await mockEncryptDriveToken(env.ENCRYPTION_KEY, 'ya29.mock-token');
  const encRefresh = await mockEncryptDriveToken(env.ENCRYPTION_KEY, '1//mock-refresh');

  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/google_drive_connections?')) {
      return new Response(JSON.stringify([{
        id: 'conn-1',
        google_email: 'studio@starshots.id',
        access_token_enc: encAccess,
        refresh_token_enc: encRefresh,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/drive/v3/files/svgfile12345?fields=')) {
      return new Response(JSON.stringify({ name: 'xss.svg', mimeType: 'image/svg+xml' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/drive/v3/files/htmlfile12345?fields=')) {
      return new Response(JSON.stringify({ name: 'evil.html', mimeType: 'text/html' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/drive/v3/files/jpgfile12345?fields=')) {
      return new Response(JSON.stringify({ name: 'shot 01.jpg', mimeType: 'image/jpeg' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/drive/v3/files/jpgfile12345?alt=media')) {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const svgRes = await worker.fetch(
      makeReq('/api/google-drive-file?id=svgfile12345&variant=full', { ip, headers: { cookie: adminCookie } }),
      env,
      {},
    );
    assert.equal(svgRes.status, 415);

    const htmlRes = await worker.fetch(
      makeReq('/api/google-drive-file?id=htmlfile12345&variant=full', { ip, headers: { cookie: adminCookie } }),
      env,
      {},
    );
    assert.equal(htmlRes.status, 415);

    const jpgRes = await worker.fetch(
      makeReq('/api/google-drive-file?id=jpgfile12345&variant=full', { ip, headers: { cookie: adminCookie } }),
      env,
      {},
    );
    assert.equal(jpgRes.status, 200);
    assert.equal(jpgRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(jpgRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    assert.match(jpgRes.headers.get('content-disposition') || '', /^attachment; filename="shot 01\.jpg"$/);
  });
});

test('PR 1 security: cookie-less public API probes fail 401 without DB hits, open-link does not leak shortCode, and guest drive-file requires guest cookie', async () => {
  const ip = '198.51.100.72';
  const envWithBucket = { ...BASE_ENV, PROOFING_BUCKET: { async get() { return null; } } };
  let dbCalls = 0;

  await withMockFetch(async (url) => {
    dbCalls += 1;
    throw new Error(`Unexpected DB/network call on unauthenticated request: ${url}`);
  }, async () => {
    const probes = [
      '/api/public-invoice?slug=nonexistent-slug',
      '/api/public-print-photos?slug=nonexistent-slug',
      '/api/public-payment-proofs?slug=nonexistent-slug',
      '/api/public-print-image?slug=nonexistent-slug&id=p1',
      '/api/public-highlight-image?slug=nonexistent-slug&id=h1',
      '/api/open-link?deliveryId=del-1&service=gd',
      '/api/public-drive-file?deliveryId=del-1&fileId=jpgfile12345&guestCode=guest1234567',
    ];
    for (const path of probes) {
      const res = await worker.fetch(makeReq(path, { ip }), envWithBucket, {});
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${path}, got ${res.status}`);
      assert.equal(res.headers.get('location'), null, `${path} must not leak Location redirect`);
    }
    assert.equal(dbCalls, 0, 'Unauthenticated probes must not hit Supabase');
  });
});

test('PR 1 security: vault session cannot bypass vendor delivery even when clients.title is empty', async () => {
  const ip = '198.51.100.73';
  const vaultCode = 'vltcode12345';
  const salt = '0123456789abcdef0123456789abcdef';
  const keyMat = await crypto.subtle.importKey('raw', new TextEncoder().encode('secret123'), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' },
    keyMat,
    256,
  );
  const digestB64 = toBase64Url(new Uint8Array(bits));
  const clientRow = {
    id: 'client-blank-title',
    name: 'Amanda',
    title: '',
    vault_enabled: true,
    vault_code: vaultCode,
    vault_passcode_hash: `pbkdf2_sha256$100000$${salt}$${digestB64}`,
  };
  const vendorDelivery = {
    ...PASSWORDED_DELIVERY,
    id: 'del-vendor-1',
    client_id: 'client-blank-title',
    title: '',
    short_code: 'vndcode12345',
    event_key: '2026-06-01|amanda',
  };
  const vendorInvoice = {
    id: 'inv-vendor-1',
    client_id: 'client-blank-title',
    event_key: '2026-06-01|amanda',
    invoice_data: { delivery_id: 'del-vendor-1', invoiceType: 'vendor' },
  };

  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/clients?')) {
      return new Response(JSON.stringify([clientRow]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([vendorDelivery]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/invoices?')) {
      return new Response(JSON.stringify([vendorInvoice]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/delivery_highlights?') || u.includes('/rest/v1/delivery_links?')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const unlockRes = await worker.fetch(
      makeReq('/api/vault-unlock', { method: 'POST', ip, body: { code: vaultCode, passcode: 'secret123' } }),
      BASE_ENV,
      {},
    );
    assert.equal(unlockRes.status, 200);
    const vaultCookie = String(unlockRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(vaultCookie.startsWith('ss_vault_session='), 'Vault unlock should issue ss_vault_session');

    // Attempt to access vendor delivery's invoice via client's vault cookie -> must be 401
    const invRes = await worker.fetch(
      makeReq(`/api/public-invoice?slug=${vendorDelivery.short_code}`, { ip, headers: { cookie: vaultCookie } }),
      BASE_ENV,
      {},
    );
    assert.equal(invRes.status, 401, 'Vault session must not access vendor-scoped delivery');
  });
});

test('PR 2 security: admin session v2 has 12h cap, 5-failure lockout, and malformed cookies never throw 500', async () => {
  const ip = '198.51.100.81';
  // Malformed percent-encoding in cookie must return 401 cleanly, never 500 URIError
  const badCookieRes = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, headers: { cookie: 'ss_admin_session=%E0%A4%A' }, body: {} }),
    BASE_ENV,
    {},
  );
  assert.equal(badCookieRes.status, 401);

  // Valid login issues v2 session cookie with issuedAt + expiresAt
  const okRes = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    BASE_ENV,
    {},
  );
  assert.equal(okRes.status, 200);
  const cookieHeader = String(okRes.headers.get('set-cookie') || '');
  const cookieVal = decodeURIComponent(cookieHeader.split(';')[0].split('=')[1] || '');
  assert.ok(cookieVal.startsWith('v2.'), `Expected v2 admin session cookie, got ${cookieVal}`);

  // 5 failed logins lock out the 6th attempt with 429
  const ipLock = '198.51.100.82';
  for (let i = 0; i < 5; i += 1) {
    const r = await worker.fetch(
      makeReq('/api/admin-check', { method: 'POST', ip: ipLock, body: { password: 'wrong-password' } }),
      BASE_ENV,
      {},
    );
    assert.equal(r.status, 401);
  }
  const locked = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip: ipLock, body: { password: 'wrong-password' } }),
    BASE_ENV,
    {},
  );
  assert.equal(locked.status, 429);
});

test('PR 2 security: Google Drive OAuth uses PKCE S256, no-store, and safe getCookie state parsing', async () => {
  const ip = '198.51.100.83';
  const env = {
    ...BASE_ENV,
    GOOGLE_DRIVE_CLIENT_ID: 'test-client-id',
    GOOGLE_DRIVE_CLIENT_SECRET: 'test-client-secret',
  };
  const loginRes = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    env,
    {},
  );
  const adminCookie = String(loginRes.headers.get('set-cookie') || '').split(';')[0];

  const authRes = await worker.fetch(
    makeReq('/api/google-drive-auth?returnTo=/db', { ip, headers: { cookie: adminCookie } }),
    env,
    {},
  );
  assert.equal(authRes.status, 302);
  assert.equal(authRes.headers.get('cache-control'), 'no-store');
  const loc = new URL(authRes.headers.get('location') || '');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.ok((loc.searchParams.get('code_challenge') || '').length >= 32, 'PKCE code_challenge must be present');
  const stateCookie = String(authRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(stateCookie.startsWith('ss_gdrive_oauth_state='), 'State cookie must be set');
});

test('PR 2 security: HTML 404 fallback emits CSP and Permissions-Policy headers', async () => {
  const ip = '198.51.100.84';
  const envWithAssets = {
    ...BASE_ENV,
    ASSETS: {
      async fetch() {
        return new Response('Not Found', { status: 404 });
      },
    },
  };
  const res = await worker.fetch(
    makeReq('/definitely-unknown-route', { ip, headers: { accept: 'text/html' } }),
    envWithAssets,
    {},
  );
  assert.equal(res.status, 404);
  assert.ok(res.headers.get('content-security-policy'), 'HTML 404 must emit CSP');
  assert.equal(res.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('PR 3 security: verifyGalleryPassword rejects plaintext-only legacy rows when hash/salt are missing', async () => {
  const ip = '198.51.100.85';
  const plaintextOnlyDelivery = {
    id: 'del-legacy-plain',
    title: 'Ms.',
    client_name: 'Legacy User',
    short_code: 'legcode12345',
    password_hash: '',
    password_salt: '',
    password: 'legacy-plain-password',
  };

  await withMockFetch(async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/deliveries?')) {
      return new Response(JSON.stringify([plaintextOnlyDelivery]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/delivery_access_logs?')) {
      return new Response(JSON.stringify([]), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  }, async () => {
    const res = await worker.fetch(
      makeReq('/api/unlock', { method: 'POST', ip, body: { slug: plaintextOnlyDelivery.short_code, password: 'legacy-plain-password' } }),
      BASE_ENV,
      {},
    );
    assert.equal(res.status, 401, 'Plaintext fallback must be completely removed');
  });
});

test('Error sanitization: payment-proof-submit returns 400 for validation errors and 500 sanitized for internal errors', async () => {
  const ip = '198.51.100.86';

  // 1. Validation error (empty images) -> 400 with safe validation message
  const valRes = await worker.fetch(
    makeReq('/api/payment-proof-submit', {
      method: 'POST',
      ip,
      body: { slug: 'abc123def456', images: [] },
    }),
    BASE_ENV,
    {},
  );
  assert.equal(valRes.status, 400);
  const valData = await valRes.json();
  assert.equal(valData.error, 'Please upload at least one payment proof.');

  // 2. Internal error (missing Supabase env vars) -> 500 sanitized, never leaks internal message
  const loginRes = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip: '198.51.100.87', body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    BASE_ENV,
    {},
  );
  assert.equal(loginRes.status, 200);
  const adminCookie = String(loginRes.headers.get('set-cookie') || '').split(';')[0];
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const brokenEnv = { ...BASE_ENV, SUPABASE_URL: '', SUPABASE_SECRET_KEY: '' };
  const errRes = await worker.fetch(
    makeReq('/api/payment-proof-submit', {
      method: 'POST',
      ip: '198.51.100.87',
      headers: { cookie: adminCookie },
      body: { slug: 'abc123def456', images: [validPng] },
    }),
    brokenEnv,
    {},
  );
  assert.equal(errRes.status, 500);
  const errData = await errRes.json();
  assert.equal(errData.error, 'Could not upload payment proof.');
  assert.equal(/supabase|env|migration/i.test(JSON.stringify(errData)), false);
});

test('Error sanitization: global API catch omits Postgres/PostgREST error.code and unknown /api/* returns JSON 404', async () => {
  const ip = '198.51.100.88';

  // 1. Global API catch must not leak Postgres error.code or raw message
  await withMockFetch(async () => {
    return new Response(
      JSON.stringify({ code: '42P01', message: 'relation "deliveries" does not exist', hint: 'internal-hint' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }, async () => {
    const res = await worker.fetch(
      makeReq('/api/unlock', { method: 'POST', ip, body: { slug: 'abc123def456', password: 'pw' } }),
      BASE_ENV,
      {},
    );
    assert.equal(res.status, 500);
    const data = await res.json();
    assert.equal(data.error, 'Server error. Please try again later.');
    assert.equal('code' in data, false, 'Global API catch must not expose database error.code');
    assert.equal(/42P01|deliveries|internal-hint|API configuration/i.test(JSON.stringify(data)), false);
  });

  // 2. Unknown /api/* returns JSON 404 even when Accept: text/html is sent
  const notFoundRes = await worker.fetch(
    makeReq('/api/does-not-exist-xyz', { ip, headers: { accept: 'text/html,application/json' } }),
    BASE_ENV,
    {},
  );
  assert.equal(notFoundRes.status, 404);
  assert.match(String(notFoundRes.headers.get('content-type') || ''), /application\/json/i);
  const notFoundData = await notFoundRes.json();
  assert.equal(notFoundData.error, 'Not found.');
});

test('Error sanitization: admin print/cull catch blocks never leak raw error.message and assetOrFallback errors return 500 HTML', async () => {
  const ip = '198.51.100.89';
  const loginRes = await worker.fetch(
    makeReq('/api/admin-check', { method: 'POST', ip, body: { password: BASE_ENV.ADMIN_PASSWORD } }),
    BASE_ENV,
    {},
  );
  assert.equal(loginRes.status, 200);
  const adminCookie = String(loginRes.headers.get('set-cookie') || '').split(';')[0];
  const leakSentinel = 'SENSITIVE_INTERNAL_DB_DETAIL_99123';

  await withMockFetch(async () => {
    throw new Error(leakSentinel);
  }, async () => {
    const checks = [
      { path: '/api/print-photos?deliveryId=del-1', expected: 'Could not load print photos.' },
      { path: '/api/cull-sessions', expected: 'Could not load culling sessions.' },
      { path: '/api/cull-photos?sessionId=sess-1', expected: 'Could not load culling photos.' },
    ];
    for (const check of checks) {
      const res = await worker.fetch(
        makeReq(check.path, { ip, headers: { cookie: adminCookie } }),
        BASE_ENV,
        {},
      );
      assert.equal(res.status, 500, `Expected 500 on ${check.path}`);
      const data = await res.json();
      assert.equal(data.error, check.expected);
      assert.equal(JSON.stringify(data).includes(leakSentinel), false, `${check.path} must not leak raw error.message`);
    }
  });

  // assetOrFallback unexpected throw is caught inside fetch() and returns generic 500 HTML
  const envThrowingAssets = {
    ...BASE_ENV,
    ASSETS: {
      async fetch() {
        throw new Error(leakSentinel);
      },
    },
  };
  const pageRes = await worker.fetch(
    makeReq('/some-unmatched-page', { ip, headers: { accept: 'text/html' } }),
    envThrowingAssets,
    {},
  );
  assert.equal(pageRes.status, 500);
  const html = await pageRes.text();
  assert.match(html, /Something Went Wrong/);
  assert.equal(html.includes(leakSentinel), false, '500 HTML must not leak raw error.message');
});

