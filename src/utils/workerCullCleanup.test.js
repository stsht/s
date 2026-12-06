import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runCullR2Cleanup,
  isAuthorizedCullCleanupRequest,
} from '../../_worker.js';

const UUID_EXPIRED = '11111111-1111-4111-8111-111111111111';
const UUID_ACTIVE = '22222222-2222-4222-8222-222222222222';
const UUID_ORPHAN_OLD = '33333333-3333-4333-8333-333333333333';
const UUID_ORPHAN_FRESH = '44444444-4444-4444-8444-444444444444';

function makeRequest(headers = {}) {
  return {
    headers: {
      get(name) {
        const key = String(name || '').toLowerCase();
        return headers[key] ?? null;
      },
    },
  };
}

test('isAuthorizedCullCleanupRequest accepts valid Bearer CLEANUP_CRON_SECRET and rejects wrong or missing secret', async () => {
  const env = { CLEANUP_CRON_SECRET: 'super-secret-token-123' };

  assert.equal(
    await isAuthorizedCullCleanupRequest(makeRequest({ authorization: 'Bearer super-secret-token-123' }), env),
    true,
  );
  assert.equal(
    await isAuthorizedCullCleanupRequest(makeRequest({ authorization: 'Bearer wrong-token' }), env),
    false,
  );
  assert.equal(
    await isAuthorizedCullCleanupRequest(makeRequest({}), env),
    false,
  );
  assert.equal(
    await isAuthorizedCullCleanupRequest(makeRequest({ authorization: 'Bearer super-secret-token-123' }), {}),
    false,
  );
});

test('runCullR2Cleanup skips cleanly when PROOFING_BUCKET is not bound', async () => {
  const res = await runCullR2Cleanup({}, { nowMs: Date.parse('2026-12-06T00:00:00.000Z') });
  assert.equal(res.ok, true);
  assert.equal(res.skipped, true);
  assert.equal(res.clearedSessions, 0);
  assert.equal(res.deletedOrphanKeys, 0);
});

test('runCullR2Cleanup clears expired sessions and sweeps only verified-absent UUID orphans older than 24h', async () => {
  const nowMs = Date.parse('2026-12-06T12:00:00.000Z');
  const oldIso = '2026-12-04T00:00:00.000Z';
  const freshIso = '2026-12-06T10:00:00.000Z';

  const deletedKeys = [];
  const supabaseCalls = [];

  const mockBucket = {
    async list({ prefix }) {
      if (prefix === `cull/${UUID_EXPIRED}/`) {
        return {
          truncated: false,
          objects: [
            { key: `cull/${UUID_EXPIRED}/a.jpg`, size: 1000, uploaded: oldIso },
            { key: `cull/${UUID_EXPIRED}/t-a.jpg`, size: 200, uploaded: oldIso },
          ],
        };
      }
      if (prefix === 'cull/') {
        return {
          truncated: false,
          objects: [
            { key: `cull/${UUID_ACTIVE}/ok.jpg`, size: 5000, uploaded: oldIso },
            { key: `cull/${UUID_ORPHAN_OLD}/stale.jpg`, size: 4096, uploaded: oldIso },
            { key: `cull/${UUID_ORPHAN_FRESH}/inflight.jpg`, size: 2048, uploaded: freshIso },
            { key: 'cull/not-a-uuid-folder/keep.jpg', size: 3000, uploaded: oldIso },
            { key: 'print/not-cull/keep.jpg', size: 9999, uploaded: oldIso },
          ],
        };
      }
      return { truncated: false, objects: [] };
    },
    async delete(keys) {
      deletedKeys.push(...keys);
    },
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = init.method || 'GET';
    supabaseCalls.push({ url: u, method });

    if (u.includes('/rest/v1/cull_sessions?select=id&previews_expire_at=not.is.null')) {
      return new Response(JSON.stringify([{ id: UUID_EXPIRED }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/rest/v1/cull_sessions?select=id&id=in.(')) {
      // Only UUID_ACTIVE exists in DB; UUID_ORPHAN_OLD is absent.
      return new Response(JSON.stringify([{ id: UUID_ACTIVE }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(null, { status: 204 });
  };

  try {
    const res = await runCullR2Cleanup(
      {
        PROOFING_BUCKET: mockBucket,
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SECRET_KEY: 'service-key',
      },
      { includeOrphans: true, nowMs },
    );

    assert.equal(res.ok, true);
    assert.equal(res.clearedSessions, 1);
    assert.equal(res.deletedOrphanKeys, 1);
    assert.equal(res.freedBytes, 4096);
    assert.deepEqual(deletedKeys, [
      `cull/${UUID_EXPIRED}/a.jpg`,
      `cull/${UUID_EXPIRED}/t-a.jpg`,
      `cull/${UUID_ORPHAN_OLD}/stale.jpg`,
    ]);
    // Ensure non-UUID folder and fresh upload were never queried or deleted
    const lookupCall = supabaseCalls.find((c) => c.url.includes('id=in.('));
    assert.ok(lookupCall, 'expected exact candidate id=in.(...) lookup');
    assert.equal(lookupCall.url.includes(UUID_ACTIVE), true);
    assert.equal(lookupCall.url.includes(UUID_ORPHAN_OLD), true);
    assert.equal(lookupCall.url.includes(UUID_ORPHAN_FRESH), false);
    assert.equal(lookupCall.url.includes('not-a-uuid-folder'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runCullR2Cleanup chunks candidate UUID lookups in batches of 50 with no row-limit truncation', async () => {
  const nowMs = Date.parse('2026-12-06T12:00:00.000Z');
  const oldIso = '2026-12-04T00:00:00.000Z';

  // Generate 65 distinct valid UUIDs (forces 2 batches: 50 + 15)
  const uuids = Array.from({ length: 65 }, (_, i) => {
    const hex = String(i + 1).padStart(12, '0');
    return `aaaaaaaa-aaaa-4aaa-8aaa-${hex}`;
  });
  const orphanUuid = uuids[64];

  const deletedKeys = [];
  let lookupBatchCount = 0;

  const mockBucket = {
    async list({ prefix }) {
      if (prefix === 'cull/') {
        return {
          truncated: false,
          objects: uuids.map((id) => ({ key: `cull/${id}/img.jpg`, size: 512, uploaded: oldIso })),
        };
      }
      return { truncated: false, objects: [] };
    },
    async delete(keys) {
      deletedKeys.push(...keys);
    },
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('previews_expire_at=not.is.null')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('id=in.(')) {
      lookupBatchCount += 1;
      const inPart = decodeURIComponent(u.split('id=in.(')[1].split(')')[0]);
      const queriedIds = inPart.split(',').filter(Boolean);
      // Every UUID except the last one (orphanUuid) exists in DB
      const found = queriedIds.filter((id) => id !== orphanUuid).map((id) => ({ id }));
      return new Response(JSON.stringify(found), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(null, { status: 204 });
  };

  try {
    const res = await runCullR2Cleanup(
      {
        PROOFING_BUCKET: mockBucket,
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SECRET_KEY: 'service-key',
      },
      { includeOrphans: true, nowMs },
    );

    assert.equal(lookupBatchCount, 2);
    assert.equal(res.deletedOrphanKeys, 1);
    assert.deepEqual(deletedKeys, [`cull/${orphanUuid}/img.jpg`]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runCullR2Cleanup aborts orphan sweep safely if any candidate batch lookup fails', async () => {
  const deletedKeys = [];
  const mockBucket = {
    async list() {
      return {
        truncated: false,
        objects: [{ key: `cull/${UUID_ORPHAN_OLD}/a.jpg`, size: 1000, uploaded: '2026-01-01T00:00:00.000Z' }],
      };
    },
    async delete(keys) {
      deletedKeys.push(...keys);
    },
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('DB unavailable', { status: 503 });

  try {
    const res = await runCullR2Cleanup(
      {
        PROOFING_BUCKET: mockBucket,
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SECRET_KEY: 'service-key',
      },
      { includeOrphans: true, nowMs: Date.parse('2026-12-06T12:00:00.000Z') },
    );
    assert.equal(res.clearedSessions, 0);
    assert.equal(res.deletedOrphanKeys, 0);
    assert.deepEqual(deletedKeys, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});