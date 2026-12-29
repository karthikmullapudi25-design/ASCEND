import type { NextFunction, Request, Response } from 'express';
import type { AuthedRequest } from '../auth/security.js';

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  /** Window length in milliseconds */
  windowMs: number;
  /** Maximum requests per window for authenticated users */
  maxAuthed: number;
  /** Maximum requests per window for guests (keyed by IP) */
  maxGuest: number;
  /** Route group label used to isolate buckets */
  name: string;
}

/**
 * Dependency-free in-memory rate limiter keyed by authenticated userId or IP.
 * Protects paid LLM/voice endpoints while keeping guest usage working within limits.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();

  // Periodically prune expired buckets so memory stays bounded
  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(60_000, options.windowMs));
  pruneInterval.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const authedReq = req as AuthedRequest;
    const isAuthed = Boolean(authedReq.userId);
    const identity = isAuthed
      ? `u:${authedReq.userId}`
      : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const key = `${options.name}:${identity}`;
    const max = isAuthed ? options.maxAuthed : options.maxGuest;
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - bucket.count)));

    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
      });
      return;
    }

    next();
  };
}
