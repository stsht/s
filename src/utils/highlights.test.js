import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHighlightDownloadFilename,
  buildLightboxHighlightList,
  COVER_MAX_DIM,
  formatHighlightBytes,
  getHighlightCompressionPreset,
  MAX_HERO_HIGHLIGHTS,
  MAX_SNEAK_PEEK_PHOTOS,
  normalizeHeroHighlights,
  PEEK_MAX_DIM,
  pickEditShuffleCandidates,
  planHighlightUploadBatch,
  shuffleArray,
  splitHighlights,
} from './highlights.js';

test('getHighlightCompressionPreset uses 1920px for cover and 1600px for peek', () => {
  const cover = getHighlightCompressionPreset('cover');
  const peek = getHighlightCompressionPreset('peek');
  assert.equal(cover.role, 'cover');
  assert.equal(cover.maxDim, COVER_MAX_DIM);
  assert.equal(cover.maxDim, 1920);
  assert.equal(peek.role, 'peek');
  assert.equal(peek.maxDim, PEEK_MAX_DIM);
  assert.equal(peek.maxDim, 1600);
});

test('splitHighlights separates cover and sorts/caps sneak peeks to max 6', () => {
  const items = [
    { id: 'p3', role: 'peek', sort_order: 3, filename: '3.webp', imageUrl: '/p3' },
    { id: 'c1', role: 'cover', sort_order: 0, filename: 'cover.webp', imageUrl: '/c1' },
    { id: 'p1', role: 'peek', sort_order: 1, filename: '1.webp', imageUrl: '/p1' },
    { id: 'p2', role: 'peek', sort_order: 2, filename: '2.webp', imageUrl: '/p2' },
    { id: 'p4', role: 'peek', sort_order: 4, filename: '4.webp', imageUrl: '/p4' },
    { id: 'p5', role: 'peek', sort_order: 5, filename: '5.webp', imageUrl: '/p5' },
    { id: 'p6', role: 'peek', sort_order: 6, filename: '6.webp', imageUrl: '/p6' },
    { id: 'p7', role: 'peek', sort_order: 7, filename: '7.webp', imageUrl: '/p7' },
  ];
  const { cover, peeks } = splitHighlights(items);
  assert.equal(cover?.id, 'c1');
  assert.equal(peeks.length, MAX_SNEAK_PEEK_PHOTOS);
  assert.deepEqual(peeks.map((p) => p.id), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);

  const lightboxList = buildLightboxHighlightList(items);
  assert.equal(lightboxList.length, 7);
  assert.equal(lightboxList[0].id, 'c1');
  assert.equal(lightboxList[1].id, 'p1');
});

test('buildHighlightDownloadFilename creates clean IG-ready filenames', () => {
  assert.equal(
    buildHighlightDownloadFilename({ role: 'cover', filename: 'hero.webp' }, '2026.12.05 - Lyora & Kevin', 0),
    'StarShots-2026-12-05-Lyora-Kevin-cover.webp',
  );
  assert.equal(
    buildHighlightDownloadFilename({ role: 'peek', filename: 'shot.jpg' }, 'Lyora Wedding', 2),
    'StarShots-Lyora-Wedding-highlight-03.jpg',
  );
  assert.equal(
    buildHighlightDownloadFilename({ role: 'peek', filename: 'DSC_0412.webp' }, '', 0),
    'DSC_0412.webp',
  );
});

test('formatHighlightBytes formats KB and MB cleanly', () => {
  assert.equal(formatHighlightBytes(0), '');
  assert.equal(formatHighlightBytes(245760), '240 KB');
  assert.equal(formatHighlightBytes(1572864), '1.5 MB');
});

test('planHighlightUploadBatch caps sneak peeks to remaining slots and keeps single cover', () => {
  const photos = [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }];
  const coverPlan = planHighlightUploadBatch(photos, 'cover', 6);
  assert.equal(coverPlan.role, 'cover');
  assert.deepEqual(coverPlan.batch.map((p) => p.id), ['1']);
  assert.equal(coverPlan.clipped, false);

  const peekPlan = planHighlightUploadBatch(photos, 'peek', 4);
  assert.equal(peekPlan.role, 'peek');
  assert.deepEqual(peekPlan.batch.map((p) => p.id), ['1', '2']);
  assert.equal(peekPlan.clipped, true);
  assert.equal(peekPlan.remainingPeeks, 0);

  const fullPlan = planHighlightUploadBatch(photos, 'peek', 6);
  assert.equal(fullPlan.batch.length, 0);
  assert.equal(fullPlan.clipped, true);
});

test('shuffleArray returns a non-mutating shuffled copy', () => {
  const input = ['a', 'b', 'c', 'd'];
  const out = shuffleArray(input, () => 0);
  assert.deepEqual(input, ['a', 'b', 'c', 'd']);
  assert.equal(out.length, 4);
  assert.deepEqual([...out].sort(), ['a', 'b', 'c', 'd']);
});

test('pickEditShuffleCandidates always skips rejected photos, prefers picked, and falls back to unflagged', () => {
  const mixed = [
    { id: 'r1', flag: 'rejected' },
    { id: 'u1', flag: 'unflagged' },
    { id: 'p1', flag: 'picked' },
    { id: 'p2', flag: 'picked' },
    { id: 'r2', flag: 'rejected' },
  ];
  const fromPicked = pickEditShuffleCandidates(mixed, 6, () => 0.5);
  assert.equal(fromPicked.source, 'picked');
  assert.deepEqual(fromPicked.batch.map((p) => p.id).sort(), ['p1', 'p2']);

  const noPicked = [
    { id: 'r1', flag: 'rejected' },
    { id: 'u1', flag: 'unflagged' },
    { id: 'u2', flag: 'unflagged' },
    { id: 'r2', flag: 'rejected' },
  ];
  const fromUnflagged = pickEditShuffleCandidates(noPicked, 6, () => 0.5);
  assert.equal(fromUnflagged.source, 'all');
  assert.deepEqual(fromUnflagged.batch.map((p) => p.id).sort(), ['u1', 'u2']);

  const allRejected = [
    { id: 'r1', flag: 'rejected' },
    { id: 'r2', status: 'rejected' },
  ];
  const empty = pickEditShuffleCandidates(allRejected, 6);
  assert.equal(empty.source, 'none');
  assert.equal(empty.batch.length, 0);
});

test('normalizeHeroHighlights unifies legacy cover + peeks into one list capped at 6', () => {
  const items = [
    { id: 'c1', role: 'cover', sort_order: 0, imageUrl: '/c1' },
    { id: 'p1', role: 'peek', sort_order: 1, imageUrl: '/p1' },
    { id: 'p2', role: 'peek', sort_order: 2, imageUrl: '/p2' },
    { id: 'p3', role: 'peek', sort_order: 3, imageUrl: '/p3' },
    { id: 'p4', role: 'peek', sort_order: 4, imageUrl: '/p4' },
    { id: 'p5', role: 'peek', sort_order: 5, imageUrl: '/p5' },
    { id: 'p6', role: 'peek', sort_order: 6, imageUrl: '/p6' },
  ];
  const hero = normalizeHeroHighlights(items);
  assert.equal(hero.length, MAX_HERO_HIGHLIGHTS);
  assert.deepEqual(hero.map((h) => h.id), ['c1', 'p1', 'p2', 'p3', 'p4', 'p5']);
});

test('pickEditShuffleCandidates stays strictly inside [P] even when fewer than 6 picked exist', () => {
  const photos = [
    { id: 'p1', flag: 'picked', rating: 3 },
    { id: 'p2', flag: 'picked', rating: 2 },
    { id: 'p3', flag: 'picked', rating: 5 },
    { id: 'r1', flag: 'unflagged', rating: 5 },
    { id: 'r2', flag: 'unflagged', rating: 3 },
    { id: 'r3', flag: 'unflagged', rating: 2 },
  ];
  const res = pickEditShuffleCandidates(photos, 6, () => 0.4);
  assert.equal(res.source, 'picked');
  assert.equal(res.batch.length, 3);
  assert.deepEqual(res.batch.map((p) => p.id).sort(), ['p1', 'p2', 'p3']);
});

test('pickEditShuffleCandidates builds a balanced storytelling mix from stars when [P] is empty', () => {
  const photos = [
    { id: 's1a', flag: 'unflagged', rating: 1 },
    { id: 's1b', flag: 'unflagged', rating: 1 },
    { id: 's1c', flag: 'unflagged', rating: 1 },
    { id: 's2a', flag: 'unflagged', rating: 2 },
    { id: 's2b', flag: 'unflagged', rating: 2 },
    { id: 's3a', flag: 'unflagged', rating: 3 },
    { id: 's3b', flag: 'unflagged', rating: 3 },
    { id: 's4a', flag: 'unflagged', rating: 4 },
    { id: 's4b', flag: 'unflagged', rating: 4 },
    { id: 's5a', flag: 'unflagged', rating: 5 },
    { id: 's5b', flag: 'unflagged', rating: 5 },
    { id: 'rej', flag: 'rejected', rating: 5 },
  ];
  const res = pickEditShuffleCandidates(photos, 6, () => 0.5);
  assert.equal(res.source, 'stars');
  assert.equal(res.batch.length, 6);
  assert.equal(res.batch.some((p) => p.id === 'rej'), false);
  const countStar = (n) => res.batch.filter((p) => p.rating === n).length;
  assert.equal(countStar(1), 1, 'caps decor (★1) at 1 when core stars exist');
  assert.equal(countStar(4), 1, 'caps MC/entertainment (★4) at 1 when core stars exist');
  assert.ok(countStar(3) >= 1 && countStar(2) >= 1 && countStar(5) >= 1, 'includes ★3, ★2, and ★5');
});
