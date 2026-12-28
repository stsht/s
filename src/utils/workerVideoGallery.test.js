import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../_worker.js';
import {
  classifyDriveVideo,
  formatVideoDisplayTitle,
  formatVideoDuration,
  formatVideoResolution,
  isVideoSubfolderName,
} from './googleDrive.js';

function mockEnv() {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-service-key',
    ADMIN_PASSWORD: 'test-admin-password',
    GALLERY_TOKEN_SECRET: 'test-gallery-token-secret-1234567890',
    GOOGLE_DRIVE_CLIENT_ID: 'test-gd-client-id',
    GOOGLE_DRIVE_CLIENT_SECRET: 'test-gd-client-secret',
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

test('video folder & classification helpers support @videos, @full, @clip, filename, and duration hints', () => {
  assert.equal(isVideoSubfolderName('@videos'), true);
  assert.equal(isVideoSubfolderName('@full'), true);
  assert.equal(isVideoSubfolderName('@clip'), true);
  assert.equal(isVideoSubfolderName('clips'), true);
  assert.equal(isVideoSubfolderName('Highlights'), true);
  assert.equal(isVideoSubfolderName('RAW_BACKUP'), false);

  assert.equal(classifyDriveVideo({ name: 'Movie_01.mp4', folderName: '@clip' }), 'clip');
  assert.equal(classifyDriveVideo({ name: 'Movie_01.mp4', folderName: '@full' }), 'full');
  assert.equal(classifyDriveVideo({ name: '260817_JJ_Pastry_Highlight_Reel.mp4', folderName: '@videos' }), 'clip');
  assert.equal(classifyDriveVideo({ name: '260817_JJ_Pastry_Full_Film.mp4', folderName: '@videos' }), 'full');
  assert.equal(classifyDriveVideo({ name: 'IMG_001.mp4', folderName: '@videos', durationMs: 45000 }), 'clip');
  assert.equal(classifyDriveVideo({ name: 'IMG_002.mp4', folderName: '@videos', durationMs: 320000 }), 'full');

  assert.equal(formatVideoDisplayTitle('260817_JJ_Pastry_Highlight.mp4'), '260817 JJ Pastry Highlight');
  assert.equal(formatVideoDuration(252000), '04:12');
  assert.equal(formatVideoDuration(3735000), '1:02:15');
  assert.equal(formatVideoDuration(0), '');
  assert.equal(formatVideoResolution(3840, 2160), '4K');
  assert.equal(formatVideoResolution(1920, 1080), '1080p');
  assert.equal(formatVideoResolution(1080, 1920), '1080p');
  assert.equal(formatVideoResolution(1280, 720), '720p');
});

function createGuestDeliveryDriveMock() {
  const deliveryRow = {
    id: 'del-video-1',
    client_id: 'client-1',
    client_name: 'Yessy Kho',
    folder_name: '260817 JJ Pastry (Mooncake Festival)',
    short_code: 'abc123456789',
    guest_enabled: true,
    guest_code: 'guestcode123',
    guest_version: 1,
    delivery_done: true,
  };

  let lastRangeHeader = '';

  const fetchMock = async (url, init = {}) => {
    const u = new URL(String(url));

    // Supabase lookups
    if (u.hostname === 'example.supabase.co') {
      if (u.pathname === '/rest/v1/deliveries') {
        return new Response(JSON.stringify([deliveryRow]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (u.pathname === '/rest/v1/google_drive_connections') {
        return new Response(
          JSON.stringify([
            {
              id: 'default',
              email: 'studio@starshots.id',
              access_token_enc: '',
              refresh_token_enc: '',
              expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (u.pathname === '/rest/v1/delivery_links') {
        return new Response(
          JSON.stringify([
            {
              delivery_id: 'del-video-1',
              service: 'gd',
              original_url: 'https://drive.google.com/drive/folders/rootEventFolder123',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Google Drive API mocks
    if (u.hostname === 'www.googleapis.com') {
      if (u.pathname === '/drive/v3/files') {
        const q = u.searchParams.get('q') || '';
        // Subfolder discovery under rootEventFolder123
        if (q.includes("'rootEventFolder123' in parents") && q.includes('application/vnd.google-apps.folder')) {
          return new Response(
            JSON.stringify({
              files: [
                { id: 'folderVideos123', name: '@videos' },
                { id: 'folderLegacyClip123', name: '@clip' },
                { id: 'folderIgnore123', name: 'RandomNotes' },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Nested subfolder discovery under @videos
        if (q.includes("'folderVideos123' in parents") && q.includes('application/vnd.google-apps.folder')) {
          return new Response(
            JSON.stringify({
              files: [{ id: 'folderVideosClips123', name: 'clips' }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Root photos
        if (q.includes("'rootEventFolder123' in parents") && q.includes("mimeType contains 'image/'")) {
          return new Response(
            JSON.stringify({
              files: [
                { id: 'photoFile001', name: 'STS-001.jpg', mimeType: 'image/jpeg', size: '2500000' },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Root videos
        if (q.includes("'rootEventFolder123' in parents") && q.includes("mimeType contains 'video/'")) {
          return new Response(JSON.stringify({ files: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        // @videos videos (full film)
        if (q.includes("'folderVideos123' in parents") && q.includes("mimeType contains 'video/'")) {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: 'videoFull001',
                  name: '260817_JJ_Pastry_Full_Film.mp4',
                  mimeType: 'video/mp4',
                  size: '450000000',
                  videoMediaMetadata: { width: 3840, height: 2160, durationMillis: '320000' },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // @videos/clips videos
        if (q.includes("'folderVideosClips123' in parents") && q.includes("mimeType contains 'video/'")) {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: 'videoClip001',
                  name: 'Teaser_IG.mp4',
                  mimeType: 'video/mp4',
                  size: '48000000',
                  videoMediaMetadata: { width: 1080, height: 1920, durationMillis: '52000' },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Legacy @clip videos
        if (q.includes("'folderLegacyClip123' in parents") && q.includes("mimeType contains 'video/'")) {
          return new Response(JSON.stringify({ files: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
      }

      // Single file metadata / media stream
      if (u.pathname === '/drive/v3/files/videoClip001') {
        if (u.searchParams.get('alt') === 'media') {
          lastRangeHeader = init?.headers?.Range || '';
          return new Response('FAKE_MP4_CHUNK', {
            status: 206,
            headers: {
              'Content-Type': 'video/mp4',
              'Content-Range': 'bytes 0-13/1000',
              'Content-Length': '14',
            },
          });
        }
        return new Response(
          JSON.stringify({
            id: 'videoClip001',
            name: 'Teaser_IG.mp4',
            parents: ['folderVideosClips123'],
            trashed: false,
            mimeType: 'video/mp4',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (u.pathname === '/drive/v3/files/idorVideo999') {
        return new Response(
          JSON.stringify({
            id: 'idorVideo999',
            name: 'OtherClient.mp4',
            parents: ['otherClientFolder999'],
            trashed: false,
            mimeType: 'video/mp4',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
    }

    return new Response(JSON.stringify({ files: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  return { fetchMock, getLastRangeHeader: () => lastRangeHeader };
}

test('public-drive-gallery lists @videos + nested clips and public-drive-file streams 206 Range while blocking IDOR', async () => {
  const env = mockEnv();
  const { fetchMock, getLastRangeHeader } = createGuestDeliveryDriveMock();

  // Encrypt a valid Drive access token into the mock connection row using worker's guest flow
  // First obtain a valid guest session cookie via /api/guest-gallery
  await withMockFetch(async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === 'example.supabase.co' && u.pathname === '/rest/v1/google_drive_connections') {
      // Skip encrypted token by returning 200 empty -> we'll inject token via direct env helper below
    }
    return fetchMock(url, init);
  }, async () => {
    const guestRes = await worker.fetch(
      new Request('https://starshots.id/api/guest-gallery?code=guestcode123'),
      env,
      {},
    );
    assert.equal(guestRes.status, 200);
    const guestCookie = (guestRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(guestCookie.startsWith('ss_guest_session='));

    // Build an AES-GCM encrypted access token compatible with deriveGalleryCipherKeys(env, 'gdrive-token')
    const encKeyRaw = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`ss-gallery-aes-gcm-v1|${env.ADMIN_PASSWORD}`),
    );
    const aesKey = await crypto.subtle.importKey('raw', encKeyRaw, { name: 'AES-GCM' }, false, ['encrypt']);
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      new TextEncoder().encode('fake-drive-access-token'),
    );
    const b64u = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const encryptedAccessToken = `ss_drive_enc:v1:${b64u(iv)}.${b64u(new Uint8Array(cipherBuf))}`;

    const patchedFetch = async (url, init = {}) => {
      const u = new URL(String(url));
      if (u.hostname === 'example.supabase.co' && u.pathname === '/rest/v1/google_drive_connections') {
        return new Response(
          JSON.stringify([
            {
              id: 'default',
              email: 'studio@starshots.id',
              access_token_enc: encryptedAccessToken,
              refresh_token_enc: '',
              expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return fetchMock(url, init);
    };

    await withMockFetch(patchedFetch, async () => {
      // 1. Gallery endpoint returns both photos and categorized videos
      const galRes = await worker.fetch(
        new Request('https://starshots.id/api/public-drive-gallery?deliveryId=del-video-1&guestCode=guestcode123', {
          headers: { cookie: guestCookie },
        }),
        env,
        {},
      );
      assert.equal(galRes.status, 200);
      const galData = await galRes.json();
      assert.equal(galData.ok, true);
      assert.equal(galData.photos.length, 1);
      assert.equal(galData.videos.length, 2);
      assert.equal(galData.videos[0].id, 'videoFull001');
      assert.equal(galData.videos[0].category, 'full');
      assert.equal(galData.videos[1].id, 'videoClip001');
      assert.equal(galData.videos[1].category, 'clip');
      assert.match(galData.videos[1].streamUrl, /variant=video$/);
      assert.match(galData.videos[1].downloadUrl, /variant=video&download=1$/);

      // 2. Video streaming endpoint forwards Range header and returns 206 Partial Content
      const streamRes = await worker.fetch(
        new Request('https://starshots.id/api/public-drive-file?deliveryId=del-video-1&fileId=videoClip001&guestCode=guestcode123&variant=video', {
          headers: {
            cookie: guestCookie,
            Range: 'bytes=0-13',
          },
        }),
        env,
        {},
      );
      assert.equal(streamRes.status, 206);
      assert.equal(getLastRangeHeader(), 'bytes=0-13');
      assert.equal(streamRes.headers.get('content-type'), 'video/mp4');
      assert.equal(streamRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(streamRes.headers.get('content-range'), 'bytes 0-13/1000');
      assert.equal(streamRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(await streamRes.text(), 'FAKE_MP4_CHUNK');

      // 3. IDOR protection blocks video outside event's video subfolders
      const idorRes = await worker.fetch(
        new Request('https://starshots.id/api/public-drive-file?deliveryId=del-video-1&fileId=idorVideo999&guestCode=guestcode123&variant=video', {
          headers: { cookie: guestCookie },
        }),
        env,
        {},
      );
      assert.equal(idorRes.status, 403);
    });
  });
});
