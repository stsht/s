import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../_worker.js';

function mockEnv() {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-service-key',
    ADMIN_PASSWORD: 'test-admin-password',
    ADMIN_SESSION_SECRET: 'test-admin-session-secret-1234567890',
    GALLERY_TOKEN_SECRET: 'test-gallery-token-secret-1234567890',
    ASSETS: {
      fetch: async () => new Response('ok', { status: 200 }),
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

async function getAdminCookie(env) {
  const loginRes = await worker.fetch(
    new Request('https://starshots.id/api/admin-check', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://starshots.id',
      },
      body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
    }),
    env,
    {}
  );
  assert.equal(loginRes.status, 200, 'admin login should succeed');
  const setCookie = loginRes.headers.get('set-cookie') || '';
  return setCookie.split(';')[0];
}

function buildSaveRequest(cookie, overrides = {}) {
  return new Request('https://starshots.id/api/save', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://starshots.id',
      cookie,
    },
    body: JSON.stringify({
      clientName: 'Yessy Kho',
      title: 'Ms.',
      folderName: '260817 JJ Pastry (Mooncake Festival)',
      baseSlug: '260817-jj-pastry',
      eventDate: '2026-08-17',
      links: [{ service: 'gd', originalUrl: 'https://drive.google.com/drive/folders/abc123' }],
      ...overrides,
    }),
  });
}

function createSupabaseMock({ clientRow, deliveriesAfterInsert }) {
  const clientPatches = [];
  const fetchMock = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = String(init.method || 'GET').toUpperCase();

    if (u.pathname === '/rest/v1/clients' && method === 'GET') {
      return new Response(JSON.stringify([clientRow]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (u.pathname === '/rest/v1/clients' && method === 'PATCH') {
      const payload = JSON.parse(String(init.body || '{}'));
      clientPatches.push(payload);
      return new Response(null, { status: 204 });
    }

    if (u.pathname === '/rest/v1/deliveries' && method === 'GET') {
      if (u.searchParams.has('short_code')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (u.searchParams.has('client_id')) {
        return new Response(JSON.stringify(deliveriesAfterInsert), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (u.pathname === '/rest/v1/deliveries' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      return new Response(
        JSON.stringify([{ id: 'del-new-2', ...body }]),
        { status: 201, headers: { 'content-type': 'application/json' } }
      );
    }

    if (u.pathname === '/rest/v1/delivery_links' && method === 'POST') {
      return new Response('', { status: 201 });
    }

    if (u.pathname === '/rest/v1/google_drive_connections' && method === 'GET') {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (u.pathname === '/rest/v1/cull_sessions' && method === 'PATCH') {
      return new Response(null, { status: 204 });
    }

    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetchMock, clientPatches };
}

test('auto-enables Personal Vault when a client reaches 2 client deliveries', async () => {
  const env = mockEnv();
  const clientRow = {
    id: 'client-1',
    name: 'Yessy Kho',
    normalized_name: 'yessy kho',
    title: 'Ms.',
    vault_enabled: false,
    vault_code: null,
    vault_passcode_hash: null,
    vault_version: 1,
  };
  const { fetchMock, clientPatches } = createSupabaseMock({
    clientRow,
    deliveriesAfterInsert: [
      { id: 'del-1', client_id: 'client-1', title: 'Ms.' },
      { id: 'del-new-2', client_id: 'client-1', title: 'Ms.' },
    ],
  });

  await withMockFetch(fetchMock, async () => {
    const cookie = await getAdminCookie(env);
    const res = await worker.fetch(buildSaveRequest(cookie), env, {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.personalVault?.auto_enabled, true);
    assert.equal(data.personalVault?.vault_enabled, true);
    assert.match(data.personalVault?.vault_code || '', /^[a-z0-9]{12}$/);
    assert.equal(data.personalVault?.vault_path, `/v/${data.personalVault.vault_code}`);

    const vaultPatch = clientPatches.find((p) => p.vault_enabled === true);
    assert.ok(vaultPatch, 'expected PATCH enabling vault on clients table');
    assert.equal(vaultPatch.vault_code, data.personalVault.vault_code);
    assert.ok(String(vaultPatch.vault_passcode_hash || '').length > 0);
  });
});

test('does not auto-enable Personal Vault when client has only 1 client delivery + 1 vendor delivery', async () => {
  const env = mockEnv();
  const clientRow = {
    id: 'client-2',
    name: 'Yessy Kho',
    normalized_name: 'yessy kho',
    title: 'Ms.',
    vault_enabled: false,
    vault_code: null,
    vault_passcode_hash: null,
    vault_version: 1,
  };
  const { fetchMock, clientPatches } = createSupabaseMock({
    clientRow,
    deliveriesAfterInsert: [
      { id: 'del-1', client_id: 'client-2', title: 'Ms.' },
      { id: 'del-vendor', client_id: 'client-2', title: '' },
    ],
  });

  await withMockFetch(fetchMock, async () => {
    const cookie = await getAdminCookie(env);
    const res = await worker.fetch(buildSaveRequest(cookie), env, {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.personalVault, undefined);
    assert.equal(clientPatches.some((p) => 'vault_enabled' in p), false);
  });
});

test('does not re-enable a Personal Vault that was manually disabled', async () => {
  const env = mockEnv();
  const clientRow = {
    id: 'client-3',
    name: 'Yessy Kho',
    normalized_name: 'yessy kho',
    title: 'Ms.',
    vault_enabled: false,
    vault_code: 'existingcode',
    vault_passcode_hash: 'existing-hash',
    vault_version: 2,
  };
  const { fetchMock, clientPatches } = createSupabaseMock({
    clientRow,
    deliveriesAfterInsert: [
      { id: 'del-1', client_id: 'client-3', title: 'Ms.' },
      { id: 'del-new-2', client_id: 'client-3', title: 'Ms.' },
    ],
  });

  await withMockFetch(fetchMock, async () => {
    const cookie = await getAdminCookie(env);
    const res = await worker.fetch(buildSaveRequest(cookie), env, {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.personalVault, undefined);
    assert.equal(clientPatches.some((p) => 'vault_enabled' in p), false);
  });
});

test('does not trigger auto-enable when saving a vendor delivery', async () => {
  const env = mockEnv();
  const clientRow = {
    id: 'client-4',
    name: 'Yessy Kho',
    normalized_name: 'yessy kho',
    title: 'Ms.',
    vault_enabled: false,
    vault_code: null,
    vault_passcode_hash: null,
    vault_version: 1,
  };
  const { fetchMock, clientPatches } = createSupabaseMock({
    clientRow,
    deliveriesAfterInsert: [
      { id: 'del-1', client_id: 'client-4', title: 'Ms.' },
      { id: 'del-2', client_id: 'client-4', title: 'Ms.' },
    ],
  });

  await withMockFetch(fetchMock, async () => {
    const cookie = await getAdminCookie(env);
    const res = await worker.fetch(buildSaveRequest(cookie, { type: 'vendor', title: '' }), env, {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.personalVault, undefined);
    assert.equal(clientPatches.some((p) => 'vault_enabled' in p), false);
  });
});
