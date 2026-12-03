/**
 * ONS time series by CDID: the route to current headline figures (CPIH,
 * unemployment, GDP). The CMD dataset catalogue is often months behind for
 * these, so ons_find_series and ons_get_series are the first port of call.
 */
import { McpServer } from '@modelcontextprotocol/server';
import { guarded, ok, READ_ONLY, table, ToolInputError, type UpstreamHints } from '@open-stats-mcp/core';
import * as z from 'zod/v4';

import { matchAliases, tokens, toTitleVocabulary } from './aliases.ts';
import { ONS_SITE, type OnsClient, type SearchItem, type SeriesData, type SeriesPoint } from './ons-client.ts';

const HINTS: UpstreamHints = {
  source: 'ONS',
  notFound: 'Check the CDID with ons_find_series.',
  badRequest: 'Check the CDID with ons_find_series.',
};

/** A release older than this is flagged: the series has probably been discontinued or moved. */
const STALE_AFTER_DAYS = 400;

const day = (iso: string | undefined) => (iso ? iso.slice(0, 10) : undefined);

function ageDays(iso: string, now: number): number {
  return Math.floor((now - Date.parse(iso)) / 86_400_000);
}

/** Groups search hits by CDID, newest release first within each group. */
export function groupByCdid(items: SearchItem[]): Map<string, SearchItem[]> {
  const groups = new Map<string, SearchItem[]>();
  for (const item of items) {
    if (!item.cdid) continue;
    const key = item.cdid.toUpperCase();
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  for (const list of groups.values()) list.sort((a, b) => b.release_date.localeCompare(a.release_date));
  return groups;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Sort key: year*100 + month (1-12) or quarter-end month; years sort as month 0. */
export function periodKey(point: SeriesPoint): number {
  const year = Number(point.year) || Number(point.date.slice(0, 4));
  const month = MONTHS.indexOf(point.month.toLowerCase()) + 1;
  if (month > 0) return year * 100 + month;
  const quarter = Number(point.quarter.replace(/\D/g, ''));
  if (quarter) return year * 100 + quarter * 3;
  return year * 100;
}

function toNumber(value: string): number | null {
  if (value === undefined || value === null || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export type Frequency = 'month' | 'quarter' | 'year';
const ARRAY_FOR: Record<Frequency, 'months' | 'quarters' | 'years'> = { month: 'months', quarter: 'quarters', year: 'years' };

export interface SeriesSlice {
  cdid: string;
  dataset_id: string;
  title: string;
  unit: string;
  note: string | undefined;
  frequency: Frequency;
  available_frequencies: Frequency[];
  release_date: string | undefined;
  next_release: string | undefined;
  source_url: string;
  total_points: number;
  points: Array<{ period: string; value: number | null }>;
  other_datasets: Array<{ dataset_id: string; release_date: string | undefined }>;
  warnings: string[];
}

export function sliceSeries(
  data: SeriesData,
  hit: SearchItem,
  others: SearchItem[],
  options: { frequency?: Frequency | undefined; lastN: number; now?: number },
): SeriesSlice {
  const now = options.now ?? Date.now();
  const available = (Object.keys(ARRAY_FOR) as Frequency[]).filter((f) => (data[ARRAY_FOR[f]]?.length ?? 0) > 0);
  if (available.length === 0) throw new ToolInputError(`ONS series ${hit.cdid} has no observations.`);
  const frequency = options.frequency ?? available[0]!;
  if (!available.includes(frequency)) {
    throw new ToolInputError(`Series ${hit.cdid} has no ${frequency}ly values.`, `Use frequency ${available.map((f) => `"${f}"`).join(' or ')}.`);
  }
  // ONS returns these oldest first today; sort anyway so truncation never drops the newest values.
  const all = [...data[ARRAY_FOR[frequency]]].sort((a, b) => periodKey(a) - periodKey(b));
  const shown = all.slice(-options.lastN);
  const warnings: string[] = [];
  const rolling = shown.some((p) => p.label && p.label !== p.date);
  if (rolling) warnings.push('Each period label is the window the value covers (e.g. "2026 JUL-SEP" is a rolling three-month average); quote the label, not the middle month.');
  const released = data.description.releaseDate ?? hit.release_date;
  if (released && ageDays(released, now) > STALE_AFTER_DAYS) {
    warnings.push(`This series was last updated ${day(released)}; it may be discontinued. Check other_datasets or ons_find_series for a current equivalent.`);
  }
  const newer = others.find((o) => o.release_date > hit.release_date);
  if (newer) warnings.push(`Dataset ${newer.dataset_id} has a newer release of this CDID (${day(newer.release_date)}).`);
  const unit = [data.description.preUnit, data.description.unit].filter(Boolean).join(' ');
  return {
    cdid: (data.description.cdid || hit.cdid || '').toUpperCase(),
    dataset_id: (data.description.datasetId || hit.dataset_id || '').toUpperCase(),
    title: data.description.title,
    unit,
    note: data.description.keyNote || undefined,
    frequency,
    available_frequencies: available,
    release_date: day(released),
    next_release: data.description.nextRelease || undefined,
    source_url: ONS_SITE + hit.uri,
    total_points: all.length,
    points: shown.map((p) => ({ period: p.label || p.date, value: toNumber(p.value) })),
    other_datasets: others.filter((o) => o !== hit).map((o) => ({ dataset_id: o.dataset_id ?? '', release_date: day(o.release_date) })),
    warnings,
  };
}

export function renderSlice(s: SeriesSlice): string {
  const head = [
    `${s.title} (${s.cdid}, dataset ${s.dataset_id})${s.unit ? `, unit: ${s.unit}` : ''}${s.note ? `, ${s.note}` : ''}`,
    `Released ${s.release_date ?? 'unknown'}; next release ${s.next_release ?? 'not announced'}. Source: ${s.source_url}`,
    `Showing the last ${s.points.length} of ${s.total_points} ${s.frequency}ly values${s.available_frequencies.length > 1 ? ` (also available: ${s.available_frequencies.filter((f) => f !== s.frequency).map((f) => `${f}ly`).join(', ')})` : ''}.`,
  ];
  if (s.other_datasets.length) head.push(`Also published in: ${s.other_datasets.map((o) => `${o.dataset_id} (${o.release_date})`).join(', ')}.`);
  for (const w of s.warnings) head.push(`Note: ${w}`);
  return `${head.join('\n')}\n\n${table(s.points, ['period', 'value'])}`;
}

const pointSchema = z.object({ period: z.string(), value: z.number().nullable() });

const sliceSchema = z.object({
  cdid: z.string(),
  dataset_id: z.string(),
  title: z.string(),
  unit: z.string(),
  note: z.string().optional(),
  frequency: z.enum(['month', 'quarter', 'year']),
  available_frequencies: z.array(z.enum(['month', 'quarter', 'year'])),
  release_date: z.string().optional(),
  next_release: z.string().optional(),
  source_url: z.string(),
  total_points: z.number(),
  points: z.array(pointSchema),
  other_datasets: z.array(z.object({ dataset_id: z.string(), release_date: z.string().optional() })),
  warnings: z.array(z.string()),
});

const matchSchema = z.object({
  cdid: z.string(),
  dataset_id: z.string(),
  title: z.string(),
  last_release: z.string().optional(),
  other_datasets: z.array(z.string()),
  match: z.enum(['curated', 'search']),
  note: z.string().optional(),
});

type Match = z.infer<typeof matchSchema>;

export async function findSeries(client: OnsClient, query: string, limit: number, now: number): Promise<{ matches: Match[]; total_search_hits: number; searched_as: string }> {
  const matches: Match[] = [];
  const seen = new Set<string>();
  const push = (m: Match) => {
    const key = `${m.cdid}/${m.dataset_id}`;
    if (seen.has(m.cdid) || seen.has(key)) return;
    seen.add(m.cdid);
    seen.add(key);
    matches.push(m);
  };

  const aliases = matchAliases(query);

  // A bare CDID: list every dataset it appears in. A topic word that happens
  // to be a CDID ("debt", say) still gets the curated matches instead.
  const trimmed = query.trim();
  if (/^[A-Za-z0-9]{4}$/.test(trimmed)) {
    const items = await client.seriesByCdid(trimmed);
    const [newest, ...rest] = groupByCdid(items).get(trimmed.toUpperCase()) ?? [];
    const namesCuratedTopic = aliases.length > 0 && !aliases.some((a) => a.cdid === trimmed.toUpperCase());
    if (newest && !namesCuratedTopic) {
      push({
        cdid: newest.cdid!.toUpperCase(),
        dataset_id: newest.dataset_id ?? '',
        title: newest.title,
        last_release: day(newest.release_date),
        other_datasets: rest.map((r) => r.dataset_id ?? ''),
        match: 'search',
        note: staleNote(newest.release_date, now),
      });
      return { matches, total_search_hits: items.length, searched_as: query.trim() };
    }
  }

  for (const alias of aliases) {
    push({ cdid: alias.cdid, dataset_id: alias.dataset, title: alias.name, other_datasets: [], match: 'curated', note: alias.note });
  }

  // ONS search matches any of the words, so "house building completions"
  // ranks ship-building series highly. Rerank by how many query words each
  // title contains, then by recency, and label partial matches.
  const searchedAs = toTitleVocabulary(query);
  const response = await client.searchSeries(searchedAs, Math.min(100, limit * 4));
  const words = tokens(searchedAs);
  const ranked = [...groupByCdid(response.items ?? [])]
    .map(([cdid, [newest, ...rest]]) => ({ cdid, newest: newest!, rest, overlap: titleOverlap(newest!.title, words) }))
    .sort((a, b) => b.overlap - a.overlap || b.newest.release_date.localeCompare(a.newest.release_date));
  for (const { cdid, newest, rest, overlap } of ranked) {
    const notes = [overlap < words.length ? `Partial match (${overlap} of ${words.length} words).` : undefined, staleNote(newest.release_date, now)];
    push({
      cdid,
      dataset_id: newest.dataset_id ?? '',
      title: newest.title,
      last_release: day(newest.release_date),
      other_datasets: rest.map((r) => r.dataset_id ?? ''),
      match: 'search',
      note: notes.filter(Boolean).join(' ') || undefined,
    });
  }
  return { matches: matches.slice(0, limit), total_search_hits: response.count ?? 0, searched_as: searchedAs };
}

function titleOverlap(title: string, words: string[]): number {
  const have = new Set(tokens(title));
  return words.filter((word) => have.has(word)).length;
}

function staleNote(release: string, now: number): string | undefined {
  return ageDays(release, now) > STALE_AFTER_DAYS ? `Not updated since ${day(release)}; may be discontinued.` : undefined;
}

export async function getSeries(
  client: OnsClient,
  args: { cdid: string; dataset_id?: string | undefined; frequency?: Frequency | undefined; last_n: number },
  now: number,
): Promise<SeriesSlice> {
  const cdid = args.cdid.trim().toUpperCase();
  const items = groupByCdid(await client.seriesByCdid(cdid)).get(cdid) ?? [];
  if (items.length === 0) {
    throw new ToolInputError(`ONS has no time series with CDID "${cdid}".`, 'CDIDs are four characters, e.g. L55O. Find one with ons_find_series.');
  }
  let hit = items[0]!;
  if (args.dataset_id) {
    const wanted = items.find((i) => i.dataset_id?.toUpperCase() === args.dataset_id!.toUpperCase());
    if (!wanted) {
      throw new ToolInputError(`CDID ${cdid} is not published in dataset "${args.dataset_id}".`, `It is in: ${items.map((i) => i.dataset_id).join(', ')}. Omit dataset_id to use the newest.`);
    }
    hit = wanted;
  }
  const data = await client.seriesData(hit.uri);
  return sliceSeries(data, hit, items, { frequency: args.frequency, lastN: args.last_n, now });
}

export function registerSeriesTools(server: McpServer, client: OnsClient, clock: () => number = Date.now): void {
  server.registerTool(
    'ons_find_series',
    {
      title: 'Find ONS time series',
      description:
        'Find UK headline statistics (inflation, unemployment, GDP, earnings, retail sales, public finances, and about 50,000 other ONS time series) and their four-character CDIDs. ' +
        'Checks a curated list of headline series first, then ONS search. Pass a topic ("cpih", "unemployment rate", "gdp growth") or a CDID to see every dataset it appears in. ' +
        'Then call ons_get_series with the CDID.',
      inputSchema: z.object({
        query: z.string().min(1).describe('Topic words or a CDID, e.g. "wage growth" or "L55O"'),
        limit: z.number().int().min(1).max(50).default(10).describe('Maximum matches to return'),
      }),
      outputSchema: z.object({ matches: z.array(matchSchema), total_search_hits: z.number(), searched_as: z.string() }),
      annotations: READ_ONLY,
    },
    guarded(HINTS, async ({ query, limit }: { query: string; limit: number }) => {
      const result = await findSeries(client, query, limit, clock());
      if (result.matches.length === 0) {
        throw new ToolInputError(`No ONS time series matched "${query}".`, 'Use fewer or broader words, e.g. "inflation" rather than "inflation rate for food in 2026".');
      }
      const text =
        `${result.matches.length} series for "${query}"${result.searched_as !== query ? ` (ONS searched as "${result.searched_as}")` : ''}, curated headline series first. Fetch values with ons_get_series.\n\n` +
        table(
          result.matches.map((m) => ({ ...m, other_datasets: m.other_datasets.join(' '), note: m.note ?? '' })),
          ['cdid', 'dataset_id', 'title', 'last_release', 'other_datasets', 'match', 'note'],
        );
      return ok(text, result);
    }),
  );

  server.registerTool(
    'ons_get_series',
    {
      title: 'Get ONS time series values',
      description:
        'Latest values of one ONS time series by CDID, newest last, with unit, release date and next release date. ' +
        'Uses the most recently released dataset for the CDID unless dataset_id is given. Get CDIDs from ons_find_series.',
      inputSchema: z.object({
        cdid: z.string().regex(/^[A-Za-z0-9]{4}$/, 'A CDID is four letters or digits, e.g. L55O').describe('Four-character series id, e.g. L55O (CPIH annual rate)'),
        dataset_id: z.string().optional().describe('Dataset to read from, e.g. MM23; omit for the newest'),
        frequency: z.enum(['month', 'quarter', 'year']).optional().describe('Defaults to the most frequent available'),
        last_n: z.number().int().min(1).max(600).default(12).describe('Number of most recent periods to return'),
      }),
      outputSchema: sliceSchema,
      annotations: READ_ONLY,
    },
    guarded(HINTS, async (args: { cdid: string; dataset_id?: string; frequency?: Frequency; last_n: number }) => {
      const slice = await getSeries(client, args, clock());
      return ok(renderSlice(slice), slice);
    }),
  );
}
