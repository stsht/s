/**
 * Export pipeline helpers for /edit:
 * - Smart WebGL bypass for unedited photos
 * - 1x retry with backoff for transient Drive 429/503 glitches
 * - Bounded 3-slot prefetch queue to overlap network download & WebGL render safely on tablet RAM
 */

export function shouldBypassWebGLRender({
  hasEdits = false,
  format = 'jpeg',
  maxEdge = 0,
  quality = 0.8,
  hasSource = true,
} = {}) {
  if (!hasSource || hasEdits) return false;
  if (format === 'webp') return true;
  // For Client Delivery JPEG at Original size, pass through lossless original when quality >= 90%.
  // When user intentionally chooses 70% or 80%, re-encode to hit the smaller 3-5 MB delivery target.
  if (format === 'jpeg' && Number(maxEdge) === 0 && Number(quality) >= 0.9) {
    return true;
  }
  return false;
}

export async function withRetry(fn, { maxRetries = 1, retryDelayMs = 600 } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= maxRetries) throw err;
      attempt += 1;
      if (retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  }
}

/**
 * Prefetches at most `concurrency` items ahead of the consumer so network latency
 * overlaps with WebGL rendering while keeping peak tablet RAM strictly bounded.
 */
export function createBoundedPrefetchQueue(
  items = [],
  fetcher,
  { concurrency = 3, maxRetries = 1, retryDelayMs = 600 } = {},
) {
  const list = Array.isArray(items) ? items : [];
  const limit = Math.max(1, Math.min(Number(concurrency) || 3, list.length || 1));
  const pending = new Map(); // index -> Promise<T>
  let nextToFetch = 0;

  const scheduleMore = (baseIndex = 0) => {
    while (nextToFetch < list.length && pending.size < limit && nextToFetch < baseIndex + limit) {
      const idx = nextToFetch;
      nextToFetch += 1;
      const p = withRetry(() => fetcher(list[idx], idx), { maxRetries, retryDelayMs });
      // Prevent unhandled rejection if consumer aborts early before awaiting idx
      p.catch(() => {});
      pending.set(idx, p);
    }
  };

  scheduleMore(0);

  return {
    async take(index) {
      if (index < 0 || index >= list.length) {
        throw new RangeError(`Prefetch index ${index} out of bounds.`);
      }
      if (!pending.has(index)) {
        const p = withRetry(() => fetcher(list[index], index), { maxRetries, retryDelayMs });
        p.catch(() => {});
        pending.set(index, p);
      }
      const promise = pending.get(index);
      try {
        return await promise;
      } finally {
        pending.delete(index);
        scheduleMore(index + 1);
      }
    },
    clear() {
      pending.clear();
      nextToFetch = list.length;
    },
  };
}
