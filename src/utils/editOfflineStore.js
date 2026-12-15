const DB_NAME = 'starshots-edit-offline-v1';
const DB_VERSION = 1;
const STORE_META = 'sessionsMeta';
const STORE_SNAPSHOTS = 'sessionSnapshots';
const STORE_PENDING = 'pendingOps';

export const OFFLINE_MEDIA_CACHE_NAME = 'starshots-edit-media-v1';

let dbPromise = null;

function hasIndexedDb() {
  return typeof indexedDB !== 'undefined';
}

function openOfflineDb() {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
          db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'sessionId' });
        }
        if (!db.objectStoreNames.contains(STORE_PENDING)) {
          db.createObjectStore(STORE_PENDING, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function runTx(storeName, mode, runner) {
  return openOfflineDb().then((db) => {
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = runner(store);
        if (req && typeof req === 'object' && 'onsuccess' in req) {
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => resolve(null);
        } else {
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(null);
        }
      } catch {
        resolve(null);
      }
    });
  });
}

export function makePendingOpKey(sessionId, photoId) {
  return `${String(sessionId || '')}:${String(photoId || '')}`;
}

export function mergePendingPatch(existing, incoming) {
  const prev = existing && typeof existing === 'object' ? existing : {};
  const next = incoming && typeof incoming === 'object' ? incoming : {};
  const merged = { ...prev };
  if (next.status !== undefined) merged.status = next.status;
  if (next.rating !== undefined) merged.rating = next.rating;
  if (next.colorLabel !== undefined) merged.colorLabel = next.colorLabel;
  if (next.editSettings !== undefined) merged.editSettings = next.editSettings;
  return merged;
}

export function applyPendingOpsToPhotos(photos, pendingOps, cloneSettings) {
  const list = Array.isArray(photos) ? photos : [];
  const ops = Array.isArray(pendingOps) ? pendingOps : [];
  if (!list.length || !ops.length) return list;

  const byPhotoId = new Map();
  for (const op of ops) {
    if (op?.photoId && op?.payload) byPhotoId.set(String(op.photoId), op.payload);
  }
  if (!byPhotoId.size) return list;

  return list.map((photo) => {
    const patch = byPhotoId.get(String(photo.id));
    if (!patch) return photo;
    const next = { ...photo };
    if (patch.status !== undefined) {
      next.flag = patch.status === 'picked' || patch.status === 'rejected' ? patch.status : 'unflagged';
    }
    if (patch.rating !== undefined) {
      const r = Number(patch.rating);
      next.rating = Number.isFinite(r) ? r : 0;
    }
    if (patch.colorLabel !== undefined) {
      next.colorLabel = patch.colorLabel || null;
    }
    if (patch.editSettings !== undefined) {
      next.settings = typeof cloneSettings === 'function'
        ? cloneSettings(patch.editSettings)
        : patch.editSettings;
    }
    return next;
  });
}

export async function saveOfflineSessionsList(payload) {
  if (!payload) return;
  await runTx(STORE_META, 'readwrite', (store) => store.put({
    id: 'list',
    sessions: Array.isArray(payload.sessions) ? payload.sessions : [],
    readyEvents: Array.isArray(payload.readyEvents) ? payload.readyEvents : [],
    dbEvents: Array.isArray(payload.events) ? payload.events : [],
    updatedAt: Date.now(),
  }));
}

export async function loadOfflineSessionsList() {
  return runTx(STORE_META, 'readonly', (store) => store.get('list'));
}

export async function saveOfflineSessionSnapshot(sessionId, session, rawPhotos, extra = {}) {
  const cleanId = String(sessionId || '').trim();
  if (!cleanId) return;
  const existing = await loadOfflineSessionSnapshot(cleanId);
  await runTx(STORE_SNAPSHOTS, 'readwrite', (store) => store.put({
    sessionId: cleanId,
    session: session || existing?.session || { id: cleanId, title: 'Event Session' },
    photos: Array.isArray(rawPhotos) ? rawPhotos : (existing?.photos || []),
    savedOffline: extra.savedOffline ?? existing?.savedOffline ?? false,
    cachedCount: extra.cachedCount ?? existing?.cachedCount ?? 0,
    updatedAt: Date.now(),
  }));
}

export async function loadOfflineSessionSnapshot(sessionId) {
  const cleanId = String(sessionId || '').trim();
  if (!cleanId) return null;
  return runTx(STORE_SNAPSHOTS, 'readonly', (store) => store.get(cleanId));
}

export async function listOfflineSavedSessionIds() {
  const all = await runTx(STORE_SNAPSHOTS, 'readonly', (store) => store.getAll());
  if (!Array.isArray(all)) return new Set();
  return new Set(all.filter((s) => s?.savedOffline).map((s) => String(s.sessionId)));
}

export async function enqueuePendingPhotoEdit(sessionId, photoId, payload) {
  const cleanSession = String(sessionId || '').trim();
  const cleanPhoto = String(photoId || '').trim();
  if (!cleanSession || !cleanPhoto || !payload) return null;
  const key = makePendingOpKey(cleanSession, cleanPhoto);
  const existing = await runTx(STORE_PENDING, 'readonly', (store) => store.get(key));
  const record = {
    key,
    sessionId: cleanSession,
    photoId: cleanPhoto,
    payload: mergePendingPatch(existing?.payload, payload),
    updatedAt: Date.now(),
  };
  await runTx(STORE_PENDING, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getAllPendingPhotoEdits(sessionId = null) {
  const all = await runTx(STORE_PENDING, 'readonly', (store) => store.getAll());
  const list = Array.isArray(all) ? all : [];
  const filtered = sessionId
    ? list.filter((item) => String(item.sessionId) === String(sessionId))
    : list;
  return filtered.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
}

export async function removePendingPhotoEdit(key) {
  if (!key) return;
  await runTx(STORE_PENDING, 'readwrite', (store) => store.delete(key));
}

export async function cacheSessionMediaOffline(photos, onProgress) {
  if (typeof caches === 'undefined') {
    throw new Error('Offline media cache is not supported in this browser.');
  }
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }

  const urls = [];
  const seen = new Set();
  for (const p of photos || []) {
    if (p?.thumbUrl && !seen.has(p.thumbUrl)) {
      seen.add(p.thumbUrl);
      urls.push(p.thumbUrl);
    }
    if (p?.proxyUrl && !seen.has(p.proxyUrl)) {
      seen.add(p.proxyUrl);
      urls.push(p.proxyUrl);
    }
  }

  const cache = await caches.open(OFFLINE_MEDIA_CACHE_NAME);
  let done = 0;
  let cached = 0;
  let cursor = 0;
  const total = urls.length;
  const concurrency = 4;

  const worker = async () => {
    while (cursor < total) {
      const idx = cursor;
      cursor += 1;
      const url = urls[idx];
      try {
        const existing = await cache.match(url);
        if (existing) {
          cached += 1;
        } else {
          const res = await fetch(url, { credentials: 'include' });
          if (res.ok) {
            await cache.put(url, res.clone());
            cached += 1;
          }
        }
      } catch {
        // skip individual failed image so remaining files still cache
      } finally {
        done += 1;
        if (typeof onProgress === 'function') {
          onProgress({ done, total, cached });
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () => worker()));
  return { total, cached };
}

export async function clearSessionMediaOffline(photos) {
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(OFFLINE_MEDIA_CACHE_NAME);
  for (const p of photos || []) {
    if (p?.thumbUrl) await cache.delete(p.thumbUrl).catch(() => {});
    if (p?.proxyUrl) await cache.delete(p.proxyUrl).catch(() => {});
  }
}

export async function clearOfflineSession(sessionId, photos = null, { removeSnapshot = false } = {}) {
  const cleanId = String(sessionId || '').trim();
  if (!cleanId) return;
  let targetPhotos = Array.isArray(photos) ? photos : null;
  const existing = await loadOfflineSessionSnapshot(cleanId);
  if (!targetPhotos && Array.isArray(existing?.photos)) {
    targetPhotos = existing.photos;
  }
  if (targetPhotos?.length) {
    await clearSessionMediaOffline(targetPhotos);
  }
  if (removeSnapshot) {
    await runTx(STORE_SNAPSHOTS, 'readwrite', (store) => store.delete(cleanId));
  } else if (existing) {
    await runTx(STORE_SNAPSHOTS, 'readwrite', (store) => store.put({
      ...existing,
      savedOffline: false,
      cachedCount: 0,
      updatedAt: Date.now(),
    }));
  }
}
