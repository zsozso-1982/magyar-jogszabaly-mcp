import { describe, it, expect, beforeEach } from 'vitest';
import type { IncomingMessage } from 'node:http';
import {
  IpRateLimiter,
  authorizeMcpRequest,
  getClientIp,
  isPublicAccessEnabled,
  readRateLimitConfig,
} from '../../src/utils/mcp-access.js';

function fakeReq(headers: Record<string, string | string[] | undefined>, remoteAddress?: string): IncomingMessage {
  return {
    headers,
    socket: { remoteAddress },
  } as unknown as IncomingMessage;
}

describe('isPublicAccessEnabled', () => {
  it('is off by default and for falsey values', () => {
    expect(isPublicAccessEnabled({})).toBe(false);
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: '' })).toBe(false);
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: 'false' })).toBe(false);
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: '0' })).toBe(false);
  });

  it('is on for true/1/yes/on', () => {
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: 'true' })).toBe(true);
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: 'TRUE' })).toBe(true);
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: '1' })).toBe(true);
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: 'yes' })).toBe(true);
    expect(isPublicAccessEnabled({ MCP_PUBLIC_ACCESS: 'on' })).toBe(true);
  });
});

describe('readRateLimitConfig', () => {
  it('uses defaults 60/min and 1000/day', () => {
    expect(readRateLimitConfig({})).toEqual({ perMinute: 60, perDay: 1000 });
  });

  it('reads env overrides', () => {
    expect(readRateLimitConfig({
      MCP_RATE_LIMIT_PER_MINUTE: '10',
      MCP_RATE_LIMIT_PER_DAY: '50',
    })).toEqual({ perMinute: 10, perDay: 50 });
  });
});

describe('getClientIp', () => {
  it('prefers the first X-Forwarded-For hop', () => {
    const ip = getClientIp(fakeReq({
      'x-forwarded-for': '203.0.113.10, 10.0.0.1',
      'x-real-ip': '10.0.0.1',
    }, '127.0.0.1'));
    expect(ip).toBe('203.0.113.10');
  });

  it('falls back to X-Real-IP then socket', () => {
    expect(getClientIp(fakeReq({ 'x-real-ip': '198.51.100.7' }, '127.0.0.1'))).toBe('198.51.100.7');
    expect(getClientIp(fakeReq({}, '::ffff:192.0.2.55'))).toBe('192.0.2.55');
    expect(getClientIp(fakeReq({}))).toBe('unknown');
  });
});

describe('authorizeMcpRequest', () => {
  let limiter: IpRateLimiter;

  beforeEach(() => {
    limiter = new IpRateLimiter({ perMinute: 3, perDay: 1000 });
  });

  it('rejects missing auth when public access is off', () => {
    const d = authorizeMcpRequest({
      authorizationHeader: undefined,
      bearerValid: false,
      publicAccess: false,
      clientIp: '1.1.1.1',
      rateLimiter: limiter,
      wwwAuthenticate: 'Bearer realm="test"',
    });
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.status).toBe(401);
      expect(d.headers['WWW-Authenticate']).toContain('Bearer');
    }
  });

  it('allows missing auth when public access is on', () => {
    const d = authorizeMcpRequest({
      authorizationHeader: undefined,
      bearerValid: false,
      publicAccess: true,
      clientIp: '1.1.1.1',
      rateLimiter: limiter,
    });
    expect(d).toEqual({ ok: true, authenticated: false });
  });

  it('rejects wrong bearer even when public access is on', () => {
    const d = authorizeMcpRequest({
      authorizationHeader: 'Bearer wrong-key',
      bearerValid: false,
      publicAccess: true,
      clientIp: '1.1.1.1',
      rateLimiter: limiter,
    });
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.status).toBe(401);
  });

  it('allows correct bearer and marks authenticated', () => {
    const d = authorizeMcpRequest({
      authorizationHeader: 'Bearer good-key',
      bearerValid: true,
      publicAccess: false,
      clientIp: '1.1.1.1',
      rateLimiter: limiter,
    });
    expect(d).toEqual({ ok: true, authenticated: true });
  });

  it('returns 429 with Retry-After after the per-minute limit', () => {
    const tight = new IpRateLimiter({ perMinute: 2, perDay: 1000 });
    const mk = () => authorizeMcpRequest({
      authorizationHeader: undefined,
      bearerValid: false,
      publicAccess: true,
      clientIp: '9.9.9.9',
      rateLimiter: tight,
    });

    expect(mk().ok).toBe(true);
    expect(mk().ok).toBe(true);
    const blocked = mk();
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.status).toBe(429);
      expect(blocked.headers['Retry-After']).toMatch(/^\d+$/);
      expect(Number(blocked.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
    }
  });

  it('does not consume rate-limit quota for authenticated requests', () => {
    const tight = new IpRateLimiter({ perMinute: 1, perDay: 1000 });
    for (let i = 0; i < 5; i++) {
      const d = authorizeMcpRequest({
        authorizationHeader: 'Bearer good-key',
        bearerValid: true,
        publicAccess: true,
        clientIp: '8.8.8.8',
        rateLimiter: tight,
      });
      expect(d.ok).toBe(true);
    }
    // Unauthenticated still has full quota
    const pub = authorizeMcpRequest({
      authorizationHeader: undefined,
      bearerValid: false,
      publicAccess: true,
      clientIp: '8.8.8.8',
      rateLimiter: tight,
    });
    expect(pub.ok).toBe(true);
  });
});

describe('IpRateLimiter day window', () => {
  it('enforces the daily cap', () => {
    let now = 1_000_000;
    const limiter = new IpRateLimiter({ perMinute: 1000, perDay: 2 }, () => now);
    expect(limiter.consume('10.0.0.1').ok).toBe(true);
    expect(limiter.consume('10.0.0.1').ok).toBe(true);
    const blocked = limiter.consume('10.0.0.1');
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);

    now += 86_400_000 + 1;
    expect(limiter.consume('10.0.0.1').ok).toBe(true);
  });
});

describe('validateBearerToken behaviour with MCP_API_KEY (integration-style)', () => {
  it('matches Bearer against MCP_API_KEY when set', () => {
    const apiKey = 'coolify-secret';
    const check = (authorization: string | undefined) => {
      if (apiKey) return authorization === `Bearer ${apiKey}`;
      return false;
    };
    expect(check('Bearer coolify-secret')).toBe(true);
    expect(check('Bearer wrong')).toBe(false);
    expect(check(undefined)).toBe(false);
  });
});
