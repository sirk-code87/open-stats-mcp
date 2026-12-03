/**
 * A fetch stand-in for tests: answers from recorded responses keyed by exact
 * URL, and fails loudly on any URL it was not given, so a test can never
 * reach the network by accident.
 */
export interface FixtureResponse {
  status?: number;
  body: string | object;
  headers?: Record<string, string>;
}

export type FixtureMap = Record<string, FixtureResponse | (() => FixtureResponse)>;

export function fixtureFetch(fixtures: FixtureMap): typeof fetch & { calls: string[] } {
  const calls: string[] = [];
  const fake = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const entry = fixtures[url];
    if (!entry) throw new Error(`No fixture for ${url}`);
    const fixture = typeof entry === 'function' ? entry() : entry;
    const body = typeof fixture.body === 'string' ? fixture.body : JSON.stringify(fixture.body);
    return new Response(body, { status: fixture.status ?? 200, headers: fixture.headers ?? {} });
  };
  return Object.assign(fake as typeof fetch, { calls });
}
