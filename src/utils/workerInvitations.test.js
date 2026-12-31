import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../_worker.js';

function mockEnv() {
  const r2Store = new Map();
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-service-key',
    ADMIN_PASSWORD: 'test-admin-password',
    ADMIN_SESSION_SECRET: 'test-admin-session-secret-1234567890',
    GALLERY_TOKEN_SECRET: 'test-gallery-token-secret-1234567890',
    PROOFING_BUCKET: {
      put: async (key, val, opts) => { r2Store.set(key, { body: val, httpMetadata: opts?.httpMetadata }); },
      get: async (key) => r2Store.get(key) || null,
      list: async ({ prefix }) => ({
        objects: Array.from(r2Store.keys()).filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
        truncated: false,
      }),
      delete: async (keys) => { for (const k of keys) r2Store.delete(k); },
    },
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
  const res = await worker.fetch(
    new Request('https://starshots.id/api/admin-check', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://starshots.id' },
      body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
    }),
    env,
    {},
  );
  assert.equal(res.status, 200);
  return (res.headers.get('set-cookie') || '').split(';')[0];
}

test('full invitation lifecycle: submit -> pending quarantine -> admin publish -> public view & RSVP -> host dashboard', async () => {
  const env = mockEnv();
  const invitationsDb = [];
  const rsvpsDb = [];
  const inquiriesDb = [];

  const fetchMock = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = String(init.method || 'GET').toUpperCase();

    if (u.pathname === '/rest/v1/booking_inquiries' && method === 'POST') {
      const payload = JSON.parse(String(init.body || '{}'));
      const row = { id: `inq-${inquiriesDb.length + 1}`, ...payload };
      inquiriesDb.push(row);
      return new Response(JSON.stringify([row]), { status: 201, headers: { 'content-type': 'application/json' } });
    }

    if (u.pathname === '/rest/v1/invitations') {
      if (method === 'GET') {
        const slugEq = u.searchParams.get('slug');
        if (slugEq?.startsWith('eq.')) {
          const target = slugEq.slice(3);
          return new Response(
            JSON.stringify(invitationsDb.filter((r) => r.slug === target)),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify(invitationsDb), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (method === 'POST') {
        const payload = JSON.parse(String(init.body || '{}'));
        const row = { id: 'inv-uuid-1', created_at: new Date().toISOString(), ...payload };
        invitationsDb.push(row);
        return new Response(JSON.stringify([row]), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      if (method === 'PATCH') {
        const idEq = u.searchParams.get('id')?.slice(3);
        const patch = JSON.parse(String(init.body || '{}'));
        const found = invitationsDb.find((r) => r.id === idEq);
        if (found) Object.assign(found, patch);
        return new Response(JSON.stringify(found ? [found] : []), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    }

    if (u.pathname === '/rest/v1/invitation_rsvps') {
      if (method === 'GET') {
        return new Response(JSON.stringify(rsvpsDb), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (method === 'POST') {
        const payload = JSON.parse(String(init.body || '{}'));
        const row = {
          id: `rsvp-${rsvpsDb.length + 1}`,
          is_hidden: false,
          total_pax: Number(payload.adults_count || 0) + Number(payload.kids_count || 0),
          created_at: new Date().toISOString(),
          ...payload,
        };
        rsvpsDb.push(row);
        return new Response(JSON.stringify([row]), { status: 201, headers: { 'content-type': 'application/json' } });
      }
    }

    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  await withMockFetch(fetchMock, async () => {
    // 1. Public submission creates pending invitation + mirrors inquiry
    const submitRes = await worker.fetch(
      new Request('https://starshots.id/api/public-invitation-submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://starshots.id' },
        body: JSON.stringify({
          hostName: 'Clarissa Tan',
          contactChannel: 'whatsapp',
          contactValue: '081234567890',
          title: "Timothy's First Birthday",
          eventType: 'birthday',
          themeId: 'korean-pastel',
          slug: 'timothy-1st',
          eventDate: '2026-10-24',
          venueName: 'JW Marriott Medan',
          startedAt: Date.now() - 8000,
        }),
      }),
      env,
      {},
    );
    assert.equal(submitRes.status, 200);
    const submitData = await submitRes.json();
    assert.equal(submitData.ok, true);
    assert.equal(submitData.status, 'pending');
    assert.equal(submitData.slug, 'timothy-1st');
    assert.equal(inquiriesDb.length, 1);

    const hostKey = new URL(submitData.hostPortalUrl).searchParams.get('k');
    assert.ok(hostKey && hostKey.length >= 24);

    // 2. Pending invitation is quarantined (404 to public)
    const quarantinedRes = await worker.fetch(
      new Request('https://starshots.id/api/public-invitation?slug=timothy-1st'),
      env,
      {},
    );
    assert.equal(quarantinedRes.status, 404);

    // 3. Admin publishes invitation with 1 click
    const adminCookie = await getAdminCookie(env);
    const pubRes = await worker.fetch(
      new Request('https://starshots.id/api/admin-invitations-status', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://starshots.id', cookie: adminCookie },
        body: JSON.stringify({ id: submitData.id, status: 'published' }),
      }),
      env,
      {},
    );
    assert.equal(pubRes.status, 200);

    // 4. Published invitation is publicly readable without leaking host_contact
    const liveRes = await worker.fetch(
      new Request('https://starshots.id/api/public-invitation?slug=timothy-1st'),
      env,
      {},
    );
    assert.equal(liveRes.status, 200);
    const liveData = await liveRes.json();
    assert.equal(liveData.invitation.title, "Timothy's First Birthday");
    assert.equal(liveData.invitation.hostContact, undefined);
    assert.equal(liveData.invitation.host_contact, undefined);

    // 5. Guest submits RSVP with lowercase name + kids -> auto-formatted "Mr. Andy Wisley & Family" + silent group
    const rsvpRes = await worker.fetch(
      new Request('https://starshots.id/api/public-invitation-rsvp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://starshots.id' },
        body: JSON.stringify({
          slug: 'timothy-1st',
          honorific: 'mr',
          guestName: 'andy wisley',
          guestGroup: 'Teman SMA',
          attendance: 'yes',
          adultsCount: 2,
          kidsCount: 1,
          wishMessage: 'Happy 1st birthday Timothy!',
        }),
      }),
      env,
      {},
    );
    assert.equal(rsvpRes.status, 200);
    const rsvpData = await rsvpRes.json();
    assert.equal(rsvpData.rsvp.displayName, 'Mr. Andy Wisley & Family');
    assert.equal(rsvpData.rsvp.totalPax, 3);

    // 6. Host portal rejects wrong key (401) and returns full Adults/Kids/Group summary with valid key
    const badHostRes = await worker.fetch(
      new Request('https://starshots.id/api/host-invitation?slug=timothy-1st&k=wrongkey'),
      env,
      {},
    );
    assert.equal(badHostRes.status, 401);

    const hostRes = await worker.fetch(
      new Request(`https://starshots.id/api/host-invitation?slug=timothy-1st&k=${encodeURIComponent(hostKey)}`),
      env,
      {},
    );
    assert.equal(hostRes.status, 200);
    const hostData = await hostRes.json();
    assert.equal(hostData.summary.totalAdults, 2);
    assert.equal(hostData.summary.totalKids, 1);
    assert.equal(hostData.summary.totalPax, 3);
    assert.equal(hostData.summary.byGroup['Teman SMA'].totalPax, 3);
  });
});
