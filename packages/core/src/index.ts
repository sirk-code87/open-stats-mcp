export { TtlCache, MINUTE, HOUR, DAY, type TtlCacheOptions } from './cache.ts';
export { HttpClient, TokenBucket, UpstreamError, parseRetryAfter, type HttpClientOptions } from './http.ts';
export {
  ok,
  fail,
  guarded,
  table,
  upstreamFailure,
  ToolInputError,
  READ_ONLY,
  type ToolSuccess,
  type ToolFailure,
  type TextContent,
  type UpstreamHints,
} from './result.ts';
export { fixtureFetch, type FixtureMap } from './testing.ts';

export const REPOSITORY_URL = 'https://github.com/sirk-code87/open-stats-mcp';

/** Names the client and where to find it, as ONS asks; never personal details. */
export function userAgent(server: string, version: string): string {
  return `open-stats-mcp-${server}/${version} (+${REPOSITORY_URL})`;
}
