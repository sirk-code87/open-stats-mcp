import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HttpClient, TtlCache, UpstreamError, fixtureFetch, guarded, ok, parseRetryAfter, table, ToolInputError } from '../src/index.ts';

const noSleep = async () => {};

describe('TtlCache', () => {
  it('expires entries and evicts the least recently used', () => {
    let now = 0;
    const cache = new TtlCache<number>({ maxEntries: 2, now: () => now });
    cache.set('a', 1, 100);
    cache.set('b', 2, 100);
    cache.get('a');
    cache.set('c', 3, 100);
    assert.equal(cache.get('b'), undefined, 'b was least recently used');
    assert.equal(cache.get('a'), 1);
    now = 150;
    assert.equal(cache.get('a'), undefined, 'a expired');
  });

  it('shares one load between concurrent callers and takes a value-dependent TTL', async () => {
    const cache = new TtlCache<string>();
    let loads = 0;
    const loader = async () => {
      loads++;
      return 'v';
    };
    const [x, y] = await Promise.all([cache.getOrLoad('k', () => 1000, loader), cache.getOrLoad('k', 1000, loader)]);
    assert.equal(x, 'v');
    assert.equal(y, 'v');
    assert.equal(loads, 1);
    await cache.getOrLoad('k', 1000, loader);
    assert.equal(loads, 1, 'served from cache');
  });
});

describe('HttpClient', () => {
  it('sends the User-Agent and retries a 429 after Retry-After', async () => {
    let n = 0;
    const waits: number[] = [];
    const seen: string[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      seen.push(new Headers(init.headers).get('User-Agent') ?? '');
      n++;
      return n === 1 ? new Response('slow down', { status: 429, headers: { 'Retry-After': '2' } }) : new Response('{"ok":true}');
    }) as unknown as typeof globalThis.fetch;
    const http = new HttpClient({ userAgent: 'test-agent/1', fetch, sleep: async (ms) => void waits.push(ms) });
    assert.deepEqual(await http.getJson('https://x.test/'), { ok: true });
    assert.deepEqual(seen, ['test-agent/1', 'test-agent/1']);
    assert.ok(waits.includes(2000));
  });

  it('reports a long Retry-After instead of waiting it out', async () => {
    const fetch = fixtureFetch({ 'https://x.test/': { status: 429, body: '', headers: { 'Retry-After': '3600' } } });
    const http = new HttpClient({ userAgent: 't', fetch, sleep: noSleep });
    await assert.rejects(http.getJson('https://x.test/'), (error: unknown) => {
      assert.ok(error instanceof UpstreamError);
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterMs, 3_600_000);
      return true;
    });
    assert.equal(fetch.calls.length, 1);
  });

  it('keeps the error body for 4xx so tools can explain it', async () => {
    const fetch = fixtureFetch({ 'https://x.test/': { status: 400, body: '{"error":"bad dimension"}' } });
    const http = new HttpClient({ userAgent: 't', fetch, sleep: noSleep });
    await assert.rejects(http.getJson('https://x.test/'), (error: unknown) => error instanceof UpstreamError && error.body.includes('bad dimension'));
  });

  it('parses Retry-After as seconds or a date', () => {
    assert.equal(parseRetryAfter('5'), 5000);
    assert.equal(parseRetryAfter('Wed, 03 Dec 2026 12:00:10 GMT', Date.parse('Wed, 03 Dec 2026 12:00:00 GMT')), 10_000);
    assert.equal(parseRetryAfter(null), undefined);
  });
});

describe('results', () => {
  it('turns known errors into recoverable tool failures with hints', async () => {
    const tool = guarded({ source: 'ONS', notFound: 'Check the id with ons_find_series.' }, async (args: { fail: string }) => {
      if (args.fail === 'input') throw new ToolInputError('No such series', 'Try ons_find_series.');
      if (args.fail === 'upstream') throw new UpstreamError('HTTP 404', 404, 'https://x.test/');
      return ok('fine', { ok: true });
    });
    const a = await tool({ fail: 'input' });
    assert.ok('isError' in a && a.isError);
    assert.match(a.content[0]!.text, /No such series\nHint: Try ons_find_series/);
    const b = await tool({ fail: 'upstream' });
    assert.match(b.content[0]!.text, /404[\s\S]*ons_find_series/);
    const c = await tool({ fail: 'none' });
    assert.deepEqual('structuredContent' in c && c.structuredContent, { ok: true });
  });

  it('renders a compact table and escapes pipes', () => {
    assert.equal(table([{ a: 1, b: 'x|y' }, { a: null }], ['a', 'b']), 'a | b\n1 | x/y\n | ');
  });
});
