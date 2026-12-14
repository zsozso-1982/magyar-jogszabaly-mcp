import { afterEach, describe, expect, it } from 'vitest';
import { fetchWithRateLimit } from '../../scripts/lib/fetcher.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('fetchWithRateLimit', () => {
  it('tries the alternate NJT host when the first returns 503', async () => {
    const hosts: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      hosts.push(url.hostname);
      if (url.hostname === 'njt.hu') {
        return new Response('unavailable', { status: 503 });
      }
      return new Response('<html>ok</html>', { status: 200 });
    }) as typeof fetch;

    const result = await fetchWithRateLimit('https://njt.hu/jogszabaly/2014-23-20-2X');

    expect(result.status).toBe(200);
    expect(result.body).toContain('ok');
    expect(hosts).toEqual(['njt.hu', 'njt.jog.gov.hu']);
  });
});
