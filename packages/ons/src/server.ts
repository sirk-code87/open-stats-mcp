import { McpServer } from '@modelcontextprotocol/server';
import { HOUR, HttpClient, userAgent } from '@open-stats-mcp/core';

import { OnsClient } from './ons-client.ts';
import { registerSeriesTools } from './series.ts';

export const VERSION = '0.1.0';

const INSTRUCTIONS = `UK official statistics from the Office for National Statistics (ONS).
For headline figures (inflation, unemployment, GDP, earnings, public finances), call ons_find_series, then ons_get_series with the CDID it returns.
Always report the period label, the release date and the source URL with a figure. This server is unofficial and not endorsed by ONS.`;

export interface OnsServerOptions {
  /** Injected for tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Clock for staleness checks; tests pin it to the fixture recording date. */
  now?: () => number;
}

/**
 * Returns a factory for the transport entry points. The HTTP client and its
 * caches are created once and shared by every server instance the factory
 * builds, since Streamable HTTP builds one instance per request.
 */
export function createOnsServerFactory(options: OnsServerOptions = {}): () => McpServer {
  const http = new HttpClient({
    userAgent: userAgent('ons', VERSION),
    ratePerSecond: 2,
    burst: 10,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });
  const ons = new OnsClient(http);
  return () => {
    const server = new McpServer(
      { name: 'open-stats-ons', version: VERSION },
      { instructions: INSTRUCTIONS, cacheHints: { 'tools/list': { ttlMs: HOUR, cacheScope: 'public' } } },
    );
    registerSeriesTools(server, ons, options.now);
    return server;
  };
}
