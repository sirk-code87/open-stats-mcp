/**
 * Thin client for the ONS beta API (https://api.beta.ons.gov.uk/v1) with
 * caching. ONS asks for at most 120 requests per 10 s and 200 per minute; the
 * limiter stays well under both.
 */
import { DAY, HOUR, HttpClient, MINUTE, TtlCache } from '@open-stats-mcp/core';

export const ONS_API = 'https://api.beta.ons.gov.uk/v1';
export const ONS_SITE = 'https://www.ons.gov.uk';

export interface SearchItem {
  type: string;
  cdid?: string;
  dataset_id?: string;
  title: string;
  uri: string;
  release_date: string;
  summary?: string;
}

export interface SearchResponse {
  count: number;
  items: SearchItem[] | null;
}

export interface SeriesPoint {
  date: string;
  value: string;
  label?: string;
  year: string;
  month: string;
  quarter: string;
  sourceDataset?: string;
  updateDate?: string;
}

export interface SeriesDescription {
  title: string;
  cdid: string;
  datasetId: string;
  unit?: string;
  preUnit?: string;
  keyNote?: string;
  releaseDate?: string;
  nextRelease?: string;
}

export interface SeriesData {
  description: SeriesDescription;
  months: SeriesPoint[];
  quarters: SeriesPoint[];
  years: SeriesPoint[];
}

/** Parses ONS's "16 December 2026"; returns undefined for "To be announced". */
export function parseReleaseDate(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const time = Date.parse(`${text} 07:00 GMT`);
  return Number.isNaN(time) ? undefined : time;
}

/** Cache series data until shortly after its next scheduled release. */
export function seriesTtl(data: SeriesData, now = Date.now()): number {
  const next = parseReleaseDate(data.description?.nextRelease);
  if (next === undefined || next <= now) return HOUR;
  return Math.max(10 * MINUTE, Math.min(DAY, next - now));
}

export class OnsClient {
  readonly http: HttpClient;
  #search = new TtlCache<SearchResponse>({ maxEntries: 300 });
  #data = new TtlCache<SeriesData>({ maxEntries: 200 });

  constructor(http: HttpClient) {
    this.http = http;
  }

  /** All datasets a CDID appears in. */
  seriesByCdid(cdid: string): Promise<SearchItem[]> {
    const url = `${ONS_API}/search?content_type=timeseries&cdids=${encodeURIComponent(cdid.toUpperCase())}`;
    return this.#search.getOrLoad(url, HOUR, () => this.http.getJson<SearchResponse>(url)).then((r) => r.items ?? []);
  }

  searchSeries(query: string, limit: number): Promise<SearchResponse> {
    const url = `${ONS_API}/search?content_type=timeseries&q=${encodeURIComponent(query)}&limit=${limit}`;
    return this.#search.getOrLoad(url, HOUR, () => this.http.getJson<SearchResponse>(url));
  }

  /** `uri` must be exact, as returned by search, e.g. /economy/.../timeseries/l55o/mm23. */
  seriesData(uri: string): Promise<SeriesData> {
    const url = `${ONS_API}/data?uri=${uri}`;
    return this.#data.getOrLoad(url, (data) => seriesTtl(data), () => this.http.getJson<SeriesData>(url));
  }
}
