import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBoundedPrefetchQueue,
  shouldBypassWebGLRender,
  withRetry,
} from './exportPipeline.js';

test('shouldBypassWebGLRender skips GPU for unedited Fast =s1600 and unedited Original JPEG >= 90%', () => {
  assert.equal(shouldBypassWebGLRender({ hasEdits: false, format: 'webp', maxEdge: 1600, quality: 0.8 }), true);
  assert.equal(shouldBypassWebGLRender({ hasEdits: true, format: 'webp', maxEdge: 1600, quality: 0.8 }), false);
  assert.equal(shouldBypassWebGLRender({ hasEdits: false, format: 'jpeg', maxEdge: 0, quality: 0.9 }), true);
  assert.equal(shouldBypassWebGLRender({ hasEdits: false, format: 'jpeg', maxEdge: 0, quality: 1.0 }), true);
  // Intentional 80% / 70% JPEG compression still re-encodes to reduce file size
  assert.equal(shouldBypassWebGLRender({ hasEdits: false, format: 'jpeg', maxEdge: 0, quality: 0.8 }), false);
  assert.equal(shouldBypassWebGLRender({ hasEdits: true, format: 'jpeg', maxEdge: 0, quality: 0.9 }), false);
});

test('withRetry recovers cleanly from a transient failure', async () => {
  let calls = 0;
  const result = await withRetry(async () => {
    calls += 1;
    if (calls === 1) throw new Error('429 rate limit');
    return 'ok';
  }, { maxRetries: 1, retryDelayMs: 5 });
  assert.equal(result, 'ok');
  assert.equal(calls, 2);
});

test('createBoundedPrefetchQueue bounds in-flight fetches to concurrency and preserves order', async () => {
  const items = [10, 20, 30, 40, 50, 60];
  let inFlight = 0;
  let peakInFlight = 0;
  const queue = createBoundedPrefetchQueue(
    items,
    async (val) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 8));
      inFlight -= 1;
      return val * 2;
    },
    { concurrency: 3, maxRetries: 0, retryDelayMs: 0 },
  );

  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    out.push(await queue.take(i));
  }
  assert.deepEqual(out, [20, 40, 60, 80, 100, 120]);
  assert.ok(peakInFlight <= 3, `Expected peakInFlight <= 3, got ${peakInFlight}`);
  assert.ok(peakInFlight >= 2, `Expected prefetch overlap >= 2, got ${peakInFlight}`);
});
