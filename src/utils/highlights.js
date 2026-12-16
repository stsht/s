export const MAX_SNEAK_PEEK_PHOTOS = 6;
export const MAX_HERO_HIGHLIGHTS = MAX_SNEAK_PEEK_PHOTOS;
export const COVER_MAX_DIM = 1920;
export const COVER_QUALITY = 0.85;
export const PEEK_MAX_DIM = 1600;
export const PEEK_QUALITY = 0.82;

export function normalizeHighlightRole(role = '') {
  return String(role || '').trim().toLowerCase() === 'cover' ? 'cover' : 'peek';
}

export function getHighlightCompressionPreset(role = 'peek') {
  const normalized = normalizeHighlightRole(role);
  if (normalized === 'cover') {
    return { role: 'cover', maxDim: COVER_MAX_DIM, quality: COVER_QUALITY };
  }
  return { role: 'peek', maxDim: PEEK_MAX_DIM, quality: PEEK_QUALITY };
}

export function splitHighlights(items = []) {
  const list = Array.isArray(items) ? items : [];
  let cover = null;
  const peeks = [];
  for (const raw of list) {
    if (!raw || !raw.id) continue;
    const role = normalizeHighlightRole(raw.role);
    const normalized = {
      id: String(raw.id),
      role,
      filename: String(raw.filename || ''),
      sort_order: Number(raw.sort_order || 0),
      width: Number.isFinite(Number(raw.width)) && Number(raw.width) > 0 ? Math.round(Number(raw.width)) : null,
      height: Number.isFinite(Number(raw.height)) && Number(raw.height) > 0 ? Math.round(Number(raw.height)) : null,
      bytes: Math.max(0, Math.round(Number(raw.bytes) || 0)),
      focalX: Number.isFinite(Number(raw.focalX ?? raw.focal_x))
        ? Math.max(0, Math.min(100, Math.round(Number(raw.focalX ?? raw.focal_x))))
        : 50,
      focalY: Number.isFinite(Number(raw.focalY ?? raw.focal_y))
        ? Math.max(0, Math.min(100, Math.round(Number(raw.focalY ?? raw.focal_y))))
        : 50,
      imageUrl: String(raw.imageUrl || ''),
      created_at: raw.created_at || null,
    };
    if (role === 'cover') {
      if (!cover) cover = normalized;
    } else {
      peeks.push(normalized);
    }
  }
  peeks.sort((a, b) => {
    const orderDiff = a.sort_order - b.sort_order;
    if (orderDiff !== 0) return orderDiff;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
  return {
    cover,
    peeks: peeks.slice(0, MAX_SNEAK_PEEK_PHOTOS),
  };
}

/**
 * Unifies any legacy `cover` + `peek` rows into a single ordered Hero
 * Highlights list capped at MAX_HERO_HIGHLIGHTS (6).
 */
export function normalizeHeroHighlights(items = []) {
  const { cover, peeks } = splitHighlights(items);
  const combined = cover ? [cover, ...peeks] : peeks;
  return combined.slice(0, MAX_HERO_HIGHLIGHTS);
}

export function buildLightboxHighlightList(items = []) {
  const { cover, peeks } = splitHighlights(items);
  return cover ? [cover, ...peeks] : peeks;
}

export function buildHighlightDownloadFilename(highlight = {}, folderLabel = '', index = 0) {
  const rawName = String(highlight?.filename || '').trim();
  const extMatch = rawName.match(/\.([a-z0-9]{2,5})$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'webp';
  const cleanFolder = String(folderLabel || '')
    .trim()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const role = normalizeHighlightRole(highlight?.role);
  if (cleanFolder) {
    const suffix = role === 'cover' ? 'cover' : `highlight-${String(index + 1).padStart(2, '0')}`;
    return `StarShots-${cleanFolder}-${suffix}.${ext}`;
  }
  const stem = rawName
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[^a-z0-9._-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${stem || `StarShots-highlight-${index + 1}`}.${ext}`;
}

export function formatHighlightBytes(bytes = 0) {
  const num = Math.max(0, Number(bytes) || 0);
  if (!num) return '';
  if (num < 1024 * 1024) return `${Math.max(1, Math.round(num / 1024))} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

export async function compressHighlightImage(file, role = 'peek') {
  const { maxDim, quality } = getHighlightCompressionPreset(role);
  const bitmap = typeof createImageBitmap === 'function'
    ? await createImageBitmap(file)
    : await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = (err) => { URL.revokeObjectURL(url); reject(err); };
        img.src = url;
      });
  try {
    const srcW = bitmap.width || bitmap.naturalWidth || 1;
    const srcH = bitmap.height || bitmap.naturalHeight || 1;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);

    let blob = await new Promise((resolve) => {
      canvas.toBlob((out) => resolve(out), 'image/webp', quality);
    });
    let ext = 'webp';
    if (!blob || blob.type !== 'image/webp') {
      ext = 'jpg';
      blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (out) => (out ? resolve(out) : reject(new Error('Could not encode image.'))),
          'image/jpeg',
          0.86,
        );
      });
    }
    const baseName = String(file?.name || 'highlight')
      .trim()
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .slice(0, 120) || 'highlight';
    return {
      blob,
      width,
      height,
      ext,
      filename: `${baseName}.${ext}`,
    };
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}

export function planHighlightUploadBatch(items = [], role = 'peek', existingPeekCount = 0) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  const normalized = normalizeHighlightRole(role);
  if (normalized === 'cover') {
    const batch = list.length ? [list[0]] : [];
    return {
      role: 'cover',
      batch,
      clipped: false,
      remainingPeeks: Math.max(0, MAX_SNEAK_PEEK_PHOTOS - Math.max(0, Number(existingPeekCount) || 0)),
    };
  }
  const current = Math.max(0, Number(existingPeekCount) || 0);
  const remaining = Math.max(0, MAX_SNEAK_PEEK_PHOTOS - current);
  const batch = list.slice(0, remaining);
  return {
    role: 'peek',
    batch,
    clipped: list.length > remaining,
    remainingPeeks: Math.max(0, remaining - batch.length),
  };
}

/**
 * Returns a new Fisher-Yates shuffled copy of `items` without mutating input.
 */
export function shuffleArray(items = [], rng = Math.random) {
  const copy = Array.isArray(items) ? [...items] : [];
  const rand = typeof rng === 'function' ? rng : Math.random;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function readStarRating(photo) {
  const r = Math.floor(Number(photo?.rating ?? 0));
  return Number.isFinite(r) && r >= 1 && r <= 5 ? r : 0;
}

/**
 * Builds a balanced storytelling mix across StarShots' 1–5 star categories:
 *   - Core categories: ★3 (portrait/close-up), ★2 (wide/docu), ★5 (85mm)
 *   - Accent categories (capped at 1 each when core photos exist): ★1 (decor), ★4 (MC/entertainment)
 * Round-robins through shuffled buckets so 6 Hero photos feel like a complete mini-story.
 */
function pickBalancedStarStory(candidates, cap, rng) {
  const buckets = { 1: [], 2: [], 3: [], 4: [], 5: [], 0: [] };
  for (const item of shuffleArray(candidates, rng)) {
    buckets[readStarRating(item)].push(item);
  }

  const chosen = [];
  const chosenSet = new Set();
  const takeFrom = (star) => {
    while (buckets[star].length > 0) {
      const next = buckets[star].shift();
      if (!chosenSet.has(next)) {
        chosenSet.add(next);
        chosen.push(next);
        return true;
      }
    }
    return false;
  };

  // Pass 1: 1 from each core category (★3 portrait, ★2 wide, ★5 85mm)
  const coreOrder = [3, 2, 5];
  for (const star of coreOrder) {
    if (chosen.length >= cap) break;
    takeFrom(star);
  }

  // Pass 2: at most 1 accent from ★1 (decor) and at most 1 from ★4 (MC/entertainment)
  if (chosen.length < cap) takeFrom(1);
  if (chosen.length < cap) takeFrom(4);

  // Pass 3: fill remaining slots round-robin from core categories first
  let progressed = true;
  while (chosen.length < cap && progressed) {
    progressed = false;
    for (const star of coreOrder) {
      if (chosen.length >= cap) break;
      if (takeFrom(star)) progressed = true;
    }
  }

  // Pass 4: if still short (e.g. session only has ★1/★4 or unrated), fill from remaining
  for (const star of [4, 1, 0]) {
    while (chosen.length < cap && takeFrom(star)) {
      // continue
    }
  }

  return chosen;
}

/**
 * Picks up to `maxCount` shuffled candidates from `/edit` photos for Hero Highlights.
 * Priority:
 *   1. Strict `[P]` (picked): when ANY non-rejected photo is picked, uses ONLY picked
 *      photos (even if fewer than `maxCount`), balancing star variety when > `maxCount`.
 *   2. Storytelling Mix from ★1–★5: when no `[P]` exists but rated photos exist, blends
 *      ★3 (portrait), ★2 (wide), ★5 (85mm) + at most 1 ★1 (decor) & 1 ★4 (MC).
 *   3. Fallback non-rejected: shuffles all non-rejected photos.
 */
export function pickEditShuffleCandidates(
  photos = [],
  maxCount = MAX_SNEAK_PEEK_PHOTOS,
  rng = Math.random,
) {
  const list = Array.isArray(photos) ? photos.filter(Boolean) : [];
  const cap = Math.max(0, Math.min(MAX_SNEAK_PEEK_PHOTOS, Math.floor(Number(maxCount) || 0)));
  if (!list.length || cap === 0) return { batch: [], source: 'none' };

  const nonRejected = list.filter((p) => {
    const flag = String(p?.flag ?? p?.status ?? 'unflagged').trim().toLowerCase();
    return flag !== 'rejected';
  });
  if (!nonRejected.length) return { batch: [], source: 'none' };

  const pickedOnly = nonRejected.filter((p) => {
    const flag = String(p?.flag ?? p?.status ?? '').trim().toLowerCase();
    return flag === 'picked';
  });
  if (pickedOnly.length > 0) {
    const hasRatings = pickedOnly.some((p) => readStarRating(p) > 0);
    const batch = pickedOnly.length > cap && hasRatings
      ? pickBalancedStarStory(pickedOnly, cap, rng)
      : shuffleArray(pickedOnly, rng).slice(0, cap);
    return { batch, source: 'picked' };
  }

  const ratedOnly = nonRejected.filter((p) => readStarRating(p) > 0);
  if (ratedOnly.length > 0) {
    return {
      batch: pickBalancedStarStory(nonRejected, cap, rng),
      source: 'stars',
    };
  }

  return {
    batch: shuffleArray(nonRejected, rng).slice(0, cap),
    source: 'all',
  };
}
