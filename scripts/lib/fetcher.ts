/**
 * Rate-limited HTTP client for Hungarian legislation from njt.hu.
 *
 * - 1200ms minimum delay between requests (government-friendly 1-2s window)
 * - User-Agent header identifying this MCP
 * - Retry on 429/5xx with exponential backoff
 */

const USER_AGENT =
  'Hungarian-Law-MCP/1.0 (+https://github.com/Ansvar-Systems/Hungarian-law-mcp; hello@ansvar.eu)';
const MIN_DELAY_MS = 1200;
const NJT_ORIGINS = ['https://njt.hu', 'https://njt.jog.gov.hu'];

let lastRequestTime = 0;
let pinnedNjtOrigin: string | null = null;

function isNjtHost(hostname: string): boolean {
  return hostname === 'njt.hu' || hostname === 'njt.jog.gov.hu';
}

function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TypeError' || /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket|network|empty reply/i.test(error.message);
}

/**
 * njt.hu and njt.jog.gov.hu serve the same Nemzeti Jogszabálytár.
 * Prefer a host that already answered; if the primary host is unreachable,
 * retry the same path on the other origin.
 */
function candidateUrls(url: string): string[] {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [url];
  }

  if (!isNjtHost(parsed.hostname)) return [url];

  const origins = pinnedNjtOrigin
    ? [pinnedNjtOrigin, ...NJT_ORIGINS.filter(origin => origin !== pinnedNjtOrigin)]
    : NJT_ORIGINS;

  const pathAndQuery = `${parsed.pathname}${parsed.search}`;
  return origins.map(origin => new URL(pathAndQuery, origin).toString());
}

function rememberNjtOrigin(url: string): void {
  try {
    const origin = new URL(url).origin;
    const hostname = new URL(url).hostname;
    if (isNjtHost(hostname)) pinnedNjtOrigin = origin;
  } catch {
    // Ignore non-URL responses.
  }
}

async function rateLimit(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < MIN_DELAY_MS) {
    await new Promise(resolve => setTimeout(resolve, MIN_DELAY_MS - elapsed));
  }
  lastRequestTime = Date.now();
}

export interface FetchResult {
  status: number;
  body: string;
  contentType: string;
  url: string;
}

async function requestWithRetry(
  url: string,
  init: RequestInit,
  maxRetries: number
): Promise<FetchResult> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (attempt < maxRetries) {
        const backoff = Math.pow(2, attempt + 1) * 1000;
        const message = error instanceof Error ? error.message : String(error);
        console.log(`  Network error for ${url}: ${message}. Retrying in ${backoff}ms...`);
        await new Promise(resolve => setTimeout(resolve, backoff));
        continue;
      }
      throw error;
    }

    if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
      const backoff = Math.pow(2, attempt + 1) * 1000;
      console.log(`  HTTP ${response.status} for ${url}, retrying in ${backoff}ms...`);
      await new Promise(resolve => setTimeout(resolve, backoff));
      continue;
    }

    const body = await response.text();
    return {
      status: response.status,
      body,
      contentType: response.headers.get('content-type') ?? '',
      url: response.url,
    };
  }

  throw new Error(`Failed to fetch ${url} after ${maxRetries} retries`);
}

/**
 * Fetch a URL with rate limiting and retries on transient failures.
 */
async function fetchAcrossNjtHosts(
  url: string,
  init: RequestInit,
  maxRetries: number,
): Promise<FetchResult> {
  const candidates = candidateUrls(url);
  let lastError: unknown;

  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    const isLast = index === candidates.length - 1;
    // A dead host throws. Fail over immediately so the backoff stays on the
    // host that still answers. HTTP 429/5xx is a response, so the last host
    // keeps the full retry budget, and any earlier host yields to the next one.
    const retries = isLast ? maxRetries : 0;
    try {
      await rateLimit();
      const result = await requestWithRetry(candidate, init, retries);
      const transient = result.status === 429 || result.status >= 500;
      if (transient && !isLast) {
        console.log(`  HTTP ${result.status} for ${candidate}, trying alternate Nemzeti Jogszabálytár host...`);
        continue;
      }
      rememberNjtOrigin(result.url || candidate);
      return result;
    } catch (error) {
      lastError = error;
      if (!isNetworkError(error) || isLast) throw error;
      console.log(`  ${candidate} unreachable, trying alternate Nemzeti Jogszabálytár host...`);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

export async function fetchWithRateLimit(url: string, maxRetries = 3): Promise<FetchResult> {
  return fetchAcrossNjtHosts(
    url,
    {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
    },
    maxRetries,
  );
}

export async function postJsonWithRateLimit(
  url: string,
  payload: unknown,
  maxRetries = 3
): Promise<FetchResult> {
  return fetchAcrossNjtHosts(
    url,
    {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/json,*/*',
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      redirect: 'follow',
    },
    maxRetries,
  );
}
