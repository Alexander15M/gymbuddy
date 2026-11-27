import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { fail } from "../response";

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
  keyFn?: (c: Context) => string;
  nowFn?: () => number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 1000;

function defaultKey(c: Context): string {
  return c.req.header("CF-Connecting-IP") ?? "unknown";
}

/**
 * Lightweight per-isolate fixed-window rate limiter.
 * Keeps zero extra infrastructure on Cloudflare's free tier while guarding against bursts.
 */
export function createRateLimit(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  const keyFn = options.keyFn ?? defaultKey;
  const nowFn = options.nowFn ?? Date.now;

  return createMiddleware(async (c, next) => {
    const now = nowFn();
    const key = keyFn(c);

    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(k);
      }
    }

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      await next();
      return;
    }

    if (existing.count >= options.limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000),
      );
      c.header("Retry-After", String(retryAfterSeconds));
      return fail(
        c,
        429,
        "rate_limited",
        "Too many requests. Please try again later.",
      );
    }

    existing.count += 1;
    await next();
  });
}
