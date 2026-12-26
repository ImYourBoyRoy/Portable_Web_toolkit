// ./Web_Toolkit/preview_check/src/lib/pool.mjs
/**
 * Bounded concurrency with results in input order, so parallel page checks print the same report as serial ones.
 */

export const DEFAULT_CONCURRENCY = 4;
const MAX_CONCURRENCY = 16;

/** `--concurrency <n>`: a whole number from 1 to 16; anything else is an error rather than a silent default. */
export function resolveConcurrency(flags = {}) {
  const raw = flags.concurrency;
  if (raw === undefined) return DEFAULT_CONCURRENCY;
  const value = Number(raw);
  if (raw === true || !Number.isInteger(value) || value < 1 || value > MAX_CONCURRENCY) {
    throw new Error(`--concurrency must be a whole number from 1 to ${MAX_CONCURRENCY}`);
  }
  return value;
}

/**
 * Runs `task(item, index)` for every item, at most `limit` at a time. Resolves to results in input order. After the first
 * failure no new item starts; running ones finish, then the failure is thrown (so a page is never used after it closes).
 */
export async function mapPool(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  let failure = null;
  const worker = async () => {
    while (next < items.length && !failure) {
      const index = next;
      next += 1;
      try {
        results[index] = await task(items[index], index);
      } catch (error) {
        failure = failure ?? { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  if (failure) throw failure.error;
  return results;
}
