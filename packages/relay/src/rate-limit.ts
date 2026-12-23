import type { Context } from "hono";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiterOptions {
  /** Max events allowed per key per window. Values <= 0 disable limiting. */
  limit: number;
  windowMs: number;
  maxKeys?: number;
  now?: () => number;
}

export class RateLimiter {
  readonly limit: number;
  readonly windowMs: number;
  readonly maxKeys: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: RateLimiterOptions) {
    this.limit = options.limit;
    this.windowMs = Math.max(1, options.windowMs);
    this.maxKeys = Math.max(1, options.maxKeys ?? 10_000);
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.buckets.size;
  }

  private pruneKey(key: string, currentNow: number): number[] {
    const existing = this.buckets.get(key);
    if (!existing) return [];
    const cutoff = currentNow - this.windowMs;
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      this.buckets.delete(key);
      return [];
    }
    this.buckets.delete(key);
    this.buckets.set(key, active);
    return active;
  }

  private evictIfFull(currentNow: number): void {
    if (this.buckets.size < this.maxKeys) return;
    const cutoff = currentNow - this.windowMs;
    for (const [k, timestamps] of this.buckets) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(k);
      } else {
        this.buckets.set(k, active);
      }
    }
    while (this.buckets.size >= this.maxKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }

  private retryAfterFrom(timestamps: number[], currentNow: number): number {
    if (timestamps.length === 0) return 0;
    const oldest = timestamps[0];
    const remainingMs = Math.max(0, oldest + this.windowMs - currentNow);
    return Math.max(1, Math.ceil(remainingMs / 1000));
  }

  check(key: string): RateLimitResult {
    if (this.limit <= 0) {
      return { allowed: true, remaining: Infinity, retryAfterSeconds: 0 };
    }
    const currentNow = this.now();
    const active = this.pruneKey(key, currentNow);
    if (active.length >= this.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: this.retryAfterFrom(active, currentNow),
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, this.limit - active.length),
      retryAfterSeconds: 0,
    };
  }

  consume(key: string): RateLimitResult {
    if (this.limit <= 0) {
      return { allowed: true, remaining: Infinity, retryAfterSeconds: 0 };
    }
    const currentNow = this.now();
    const active = this.pruneKey(key, currentNow);
    if (active.length >= this.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: this.retryAfterFrom(active, currentNow),
      };
    }
    if (!this.buckets.has(key)) {
      this.evictIfFull(currentNow);
    }
    active.push(currentNow);
    this.buckets.delete(key);
    this.buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, this.limit - active.length),
      retryAfterSeconds: 0,
    };
  }
}

export function extractClientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = c.req.header("x-forwarded-for");
    if (xff) {
      const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
      const last = parts[parts.length - 1];
      if (last) return last;
    }
    const realIp = c.req.header("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress || "local";
}
