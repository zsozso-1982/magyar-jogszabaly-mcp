/**
 * Opt-in public MCP access and per-IP rate limiting.
 *
 * Used by the HTTP /mcp gate so ChatGPT can connect with "No authentication"
 * while bearer clients (Claude, Grok Bot) keep working with MCP_API_KEY.
 */

import type { IncomingMessage } from 'node:http';

export interface RateLimitConfig {
  /** Max unauthenticated requests per IP per rolling minute. Default 60. */
  perMinute: number;
  /** Max unauthenticated requests per IP per rolling day. Default 1000. */
  perDay: number;
}

export interface RateLimitResult {
  ok: boolean;
  /** Seconds until the limiting window resets (for Retry-After). */
  retryAfterSec: number;
}

export type McpAuthDecision =
  | { ok: true; authenticated: boolean }
  | {
      ok: false;
      status: 401 | 429;
      body: Record<string, unknown>;
      headers: Record<string, string>;
    };

const TRUTHY = new Set(['1', 'true', 'yes', 'on']);

/** MCP_PUBLIC_ACCESS — default off. */
export function isPublicAccessEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MCP_PUBLIC_ACCESS ?? '').trim().toLowerCase();
  return TRUTHY.has(raw);
}

export function readRateLimitConfig(env: NodeJS.ProcessEnv = process.env): RateLimitConfig {
  return {
    perMinute: positiveInt(env.MCP_RATE_LIMIT_PER_MINUTE, 60),
    perDay: positiveInt(env.MCP_RATE_LIMIT_PER_DAY, 1000),
  };
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return n;
}

function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.startsWith('::ffff:')) return trimmed.slice(7);
  return trimmed;
}

/**
 * Client IP behind Coolify/Traefik: first X-Forwarded-For hop, then X-Real-IP,
 * then the socket address.
 */
export function getClientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const first = forwarded.split(',')[0];
    if (first?.trim()) return normalizeIp(first);
  }
  if (Array.isArray(forwarded)) {
    for (const part of forwarded) {
      const first = part.split(',')[0];
      if (first?.trim()) return normalizeIp(first);
    }
  }

  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return normalizeIp(realIp);
  if (Array.isArray(realIp) && realIp[0]?.trim()) return normalizeIp(realIp[0]);

  const remote = req.socket?.remoteAddress;
  if (remote) return normalizeIp(remote);
  return 'unknown';
}

interface CounterWindow {
  count: number;
  resetAt: number;
}

/**
 * In-memory sliding fixed-window limiter (single process / Coolify instance).
 */
export class IpRateLimiter {
  private readonly minute = new Map<string, CounterWindow>();
  private readonly day = new Map<string, CounterWindow>();
  private readonly nowFn: () => number;

  constructor(
    private readonly config: RateLimitConfig,
    nowFn: () => number = () => Date.now(),
  ) {
    this.nowFn = nowFn;
  }

  /** Record one request; returns whether it is allowed. */
  consume(ip: string): RateLimitResult {
    const now = this.nowFn();
    const minuteResult = this.bump(this.minute, ip, now, 60_000, this.config.perMinute);
    if (!minuteResult.ok) return minuteResult;

    const dayResult = this.bump(this.day, ip, now, 86_400_000, this.config.perDay);
    if (!dayResult.ok) {
      // Roll back the minute bump so a day-block does not burn minute quota unevenly
      const m = this.minute.get(ip);
      if (m && m.count > 0) m.count -= 1;
      return dayResult;
    }

    return { ok: true, retryAfterSec: 0 };
  }

  /** Test helper — clear all counters. */
  reset(): void {
    this.minute.clear();
    this.day.clear();
  }

  private bump(
    store: Map<string, CounterWindow>,
    ip: string,
    now: number,
    windowMs: number,
    limit: number,
  ): RateLimitResult {
    let entry = store.get(ip);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(ip, entry);
    }

    if (entry.count >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      return { ok: false, retryAfterSec };
    }

    entry.count += 1;
    return { ok: true, retryAfterSec: 0 };
  }
}

/**
 * Authorize a POST /mcp request.
 *
 * - Authorization present → must be a valid bearer (API key or OAuth); no public fallback.
 * - No Authorization + public access → allow after per-IP rate limit.
 * - No Authorization + public off → 401 (legacy behaviour).
 * - Valid bearer → authenticated, rate-limit exempt.
 */
export function authorizeMcpRequest(input: {
  authorizationHeader: string | undefined;
  bearerValid: boolean;
  publicAccess: boolean;
  clientIp: string;
  rateLimiter: IpRateLimiter;
  wwwAuthenticate?: string;
}): McpAuthDecision {
  const auth = input.authorizationHeader;
  if (auth !== undefined && auth !== '') {
    if (!input.bearerValid) {
      const headers: Record<string, string> = {};
      if (input.wwwAuthenticate) headers['WWW-Authenticate'] = input.wwwAuthenticate;
      return {
        ok: false,
        status: 401,
        body: { error: 'unauthorized' },
        headers,
      };
    }
    return { ok: true, authenticated: true };
  }

  if (!input.publicAccess) {
    const headers: Record<string, string> = {};
    if (input.wwwAuthenticate) headers['WWW-Authenticate'] = input.wwwAuthenticate;
    return {
      ok: false,
      status: 401,
      body: { error: 'unauthorized' },
      headers,
    };
  }

  const limited = input.rateLimiter.consume(input.clientIp);
  if (!limited.ok) {
    return {
      ok: false,
      status: 429,
      body: {
        error: 'rate_limit_exceeded',
        message: 'Too many unauthenticated requests from this IP. Retry later or use a Bearer API key.',
      },
      headers: {
        'Retry-After': String(limited.retryAfterSec),
      },
    };
  }

  return { ok: true, authenticated: false };
}
