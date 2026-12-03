/**
 * HTTP client shared by every server: an identifying User-Agent, a token-bucket
 * rate limiter, timeouts, and retries that honour Retry-After.
 */
export interface HttpClientOptions {
  /** Identifies the client to the upstream. Never put personal details here. */
  userAgent: string;
  /** Injected for tests; defaults to global fetch. */
  fetch?: typeof fetch;
  /** Sustained request rate. */
  ratePerSecond?: number;
  /** Requests allowed in a burst before the rate applies. */
  burst?: number;
  timeoutMs?: number;
  /** Retries for 429, 502-504 and network errors. */
  maxRetries?: number;
  /** A Retry-After longer than this is reported, not waited out. */
  maxRetryWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class UpstreamError extends Error {
  readonly status: number;
  readonly url: string;
  readonly body: string;
  readonly retryAfterMs: number | undefined;

  constructor(message: string, status: number, url: string, body = '', retryAfterMs?: number) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.url = url;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class TokenBucket {
  #capacity: number;
  #ratePerMs: number;
  #tokens: number;
  #last: number;
  #sleep: (ms: number) => Promise<void>;
  #queue: Promise<void> = Promise.resolve();

  constructor(ratePerSecond: number, burst: number, sleep = defaultSleep) {
    this.#capacity = burst;
    this.#ratePerMs = ratePerSecond / 1000;
    this.#tokens = burst;
    this.#last = Date.now();
    this.#sleep = sleep;
  }

  /** Resolves when a request may be sent. Calls are served in order. */
  acquire(): Promise<void> {
    const next = this.#queue.then(async () => {
      this.#refill();
      if (this.#tokens < 1) {
        await this.#sleep(Math.ceil((1 - this.#tokens) / this.#ratePerMs));
        this.#refill();
      }
      this.#tokens -= 1;
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }

  #refill(): void {
    const now = Date.now();
    this.#tokens = Math.min(this.#capacity, this.#tokens + (now - this.#last) * this.#ratePerMs);
    this.#last = now;
  }
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

const RETRYABLE = new Set([429, 502, 503, 504]);

export class HttpClient {
  #options: Required<Omit<HttpClientOptions, 'fetch'>> & { fetch: typeof fetch };
  #bucket: TokenBucket;

  constructor(options: HttpClientOptions) {
    this.#options = {
      fetch: options.fetch ?? globalThis.fetch,
      userAgent: options.userAgent,
      ratePerSecond: options.ratePerSecond ?? 5,
      burst: options.burst ?? 10,
      timeoutMs: options.timeoutMs ?? 30_000,
      maxRetries: options.maxRetries ?? 2,
      maxRetryWaitMs: options.maxRetryWaitMs ?? 10_000,
      sleep: options.sleep ?? defaultSleep,
    };
    this.#bucket = new TokenBucket(this.#options.ratePerSecond, this.#options.burst, this.#options.sleep);
  }

  /** Sends the request; resolves only for 2xx, otherwise throws UpstreamError. */
  async request(url: string, init: RequestInit = {}): Promise<Response> {
    const { fetch, userAgent, timeoutMs, maxRetries, maxRetryWaitMs, sleep } = this.#options;
    const headers = new Headers(init.headers);
    headers.set('User-Agent', userAgent);
    for (let attempt = 0; ; attempt++) {
      await this.#bucket.acquire();
      let response: Response;
      try {
        response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        if (attempt < maxRetries) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        const reason = error instanceof Error && error.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : String(error);
        throw new UpstreamError(`Request failed: ${reason}`, 0, url);
      }
      if (response.ok) return response;
      const body = await response.text().catch(() => '');
      const retryAfterMs = parseRetryAfter(response.headers.get('Retry-After'));
      if (RETRYABLE.has(response.status) && attempt < maxRetries) {
        const wait = retryAfterMs ?? 1000 * 2 ** attempt;
        if (wait <= maxRetryWaitMs) {
          await sleep(wait);
          continue;
        }
      }
      throw new UpstreamError(`HTTP ${response.status} from upstream`, response.status, url, body, retryAfterMs);
    }
  }

  async getJson<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');
    const response = await this.request(url, { ...init, headers });
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new UpstreamError('Upstream returned something that is not JSON', response.status, url, text.slice(0, 500));
    }
  }

  async getText(url: string, init: RequestInit = {}): Promise<string> {
    const response = await this.request(url, init);
    return response.text();
  }
}
