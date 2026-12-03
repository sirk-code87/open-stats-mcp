import { readdirSync, readFileSync } from 'node:fs';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { fixtureFetch, type FixtureMap } from '@open-stats-mcp/core';

import { createOnsServerFactory } from '../src/server.ts';

const dir = new URL('./fixtures/', import.meta.url);

/** Fixtures were recorded on this date; staleness checks are judged against it. */
export const RECORDED_AT = Date.parse('2026-12-03T12:00:00Z');

export interface Recorded {
  url: string;
  status: number;
  body: unknown;
}

export function load(name: string): Recorded {
  return JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8')) as Recorded;
}

/** Every recorded fixture, keyed by URL, plus any overrides. */
export function recordedFixtures(overrides: FixtureMap = {}): FixtureMap {
  const map: FixtureMap = {};
  for (const file of readdirSync(dir)) {
    if (file === 'manifest.json' || !file.endsWith('.json')) continue;
    const { url, status, body } = load(file.slice(0, -5));
    map[url] = { status, body: body as object };
  }
  return { ...map, ...overrides };
}

/** An MCP client talking in-process to the real server, over recorded upstream responses. */
export async function connect(overrides: FixtureMap = {}) {
  const fetch = fixtureFetch(recordedFixtures(overrides));
  const handler = createMcpHandler(createOnsServerFactory({ fetch, sleep: async () => {}, now: () => RECORDED_AT }));
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const client = new Client({ name: 'ons-test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
  await client.connect(transport);
  return {
    client,
    calls: fetch.calls,
    async close() {
      await client.close();
      await handler.close();
    },
  };
}

export function text(result: { content?: unknown }): string {
  const blocks = (result.content ?? []) as Array<{ type: string; text?: string }>;
  return blocks.map((b) => b.text ?? '').join('\n');
}
