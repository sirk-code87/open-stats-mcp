import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { matchAliases } from '../src/aliases.ts';
import { seriesTtl, type SearchItem, type SeriesData } from '../src/ons-client.ts';
import { periodKey, sliceSeries } from '../src/series.ts';
import { connect, load, text } from './harness.ts';

const RECORDED = Date.parse('2026-12-03T12:00:00Z');

describe('curated aliases', () => {
  it('maps the CPI/CPIH pair the right way round (another server swaps them)', () => {
    assert.equal(matchAliases('cpih')[0]?.cdid, 'L55O');
    assert.equal(matchAliases('cpi')[0]?.cdid, 'D7G7');
    assert.ok(!matchAliases('cpi').some((a) => a.cdid === 'L55O'), 'cpi must not match CPIH series');
  });

  it('puts the headline series first for common phrasings', () => {
    assert.equal(matchAliases('unemployment rate')[0]?.cdid, 'MGSX');
    assert.equal(matchAliases('UK inflation')[0]?.cdid, 'L55O');
    assert.equal(matchAliases('wage growth')[0]?.cdid, 'KAC3');
    assert.deepEqual(matchAliases('xyzzy'), []);
  });
});

describe('series slicing', () => {
  const data = load('data-l55o-mm23').body as SeriesData;
  const hit = (load('search-cdid-l55o').body as { items: SearchItem[] }).items[0]!;

  it('sorts by period before taking the newest values, whatever order ONS sends', () => {
    const shuffled: SeriesData = { ...data, months: [...data.months].reverse() };
    const slice = sliceSeries(shuffled, hit, [hit], { lastN: 3, now: RECORDED });
    assert.deepEqual(
      slice.points.map((p) => p.period),
      ['2026 AUG', '2026 SEP', '2026 OCT'],
    );
    assert.equal(slice.points.at(-1)?.value, 3.7);
  });

  it('orders months, quarters and years correctly', () => {
    const p = (o: Partial<{ year: string; month: string; quarter: string; date: string }>) =>
      periodKey({ date: o.date ?? '', value: '', year: o.year ?? '', month: o.month ?? '', quarter: o.quarter ?? '' });
    assert.ok(p({ year: '2025', month: 'December' }) < p({ year: '2026', month: 'January' }));
    assert.ok(p({ year: '2026', quarter: 'Q1' }) < p({ year: '2026', quarter: 'Q4' }));
  });

  it('rejects a frequency the series lacks and names the ones it has', () => {
    const monthlyOnly: SeriesData = { ...data, quarters: [], years: [] };
    assert.throws(
      () => sliceSeries(monthlyOnly, hit, [hit], { frequency: 'year', lastN: 3, now: RECORDED }),
      (error: { message: string; hint?: string }) => /no yearly values/.test(error.message) && error.hint === 'Use frequency "month".',
    );
  });

  it('caches until the next release, within bounds', () => {
    const ttl = seriesTtl(data, Date.parse('2026-12-15T07:00:00Z'));
    assert.equal(ttl, 86_400_000, 'next release 16 Dec is a day away');
    const soon = seriesTtl(data, Date.parse('2026-12-16T06:59:00Z'));
    assert.equal(soon, 600_000, 'never shorter than 10 minutes');
  });
});

describe('ons tools over MCP', () => {
  let h: Awaited<ReturnType<typeof connect>>;
  before(async () => {
    h = await connect();
  });
  after(async () => h.close());

  it('advertises read-only tools with output schemas', async () => {
    const { tools } = await h.client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['ons_find_series', 'ons_get_series']);
    for (const tool of tools) {
      assert.equal(tool.annotations?.readOnlyHint, true);
      assert.ok(tool.outputSchema, `${tool.name} has an outputSchema`);
    }
  });

  it('finds MGSX first for "unemployment rate", which ONS search alone ranks poorly', async () => {
    const result = await h.client.callTool({ name: 'ons_find_series', arguments: { query: 'unemployment rate' } });
    const matches = (result.structuredContent as { matches: Array<{ cdid: string; match: string }> }).matches;
    assert.equal(matches[0]?.cdid, 'MGSX');
    assert.equal(matches[0]?.match, 'curated');
    assert.match(text(result), /MGSX \| LMS/);
  });

  it('translates "inflation" into ONS title wording, so food inflation finds the CPI food rate', async () => {
    const result = await h.client.callTool({ name: 'ons_find_series', arguments: { query: 'food inflation' } });
    const s = result.structuredContent as { searched_as: string; matches: Array<{ cdid: string; title: string; note?: string }> };
    assert.equal(s.searched_as, 'food cpi annual rate');
    const top = s.matches.find((m) => m.cdid === 'D7GK');
    assert.ok(top, 'D7GK (CPI ANNUAL RATE 01.1 : FOOD) is among the matches');
    assert.equal(top.note, undefined, 'and is a full match, not a partial one');
  });

  it('gets the latest CPIH rate with its release dates and source, in text and structured form', async () => {
    const result = await h.client.callTool({ name: 'ons_get_series', arguments: { cdid: 'l55o', last_n: 2 } });
    assert.notEqual(result.isError, true);
    const s = result.structuredContent as { cdid: string; dataset_id: string; points: Array<{ period: string; value: number }>; next_release: string; source_url: string };
    assert.equal(s.cdid, 'L55O');
    assert.equal(s.dataset_id, 'MM23');
    assert.deepEqual(s.points.at(-1), { period: '2026 OCT', value: 3.7 });
    assert.equal(s.next_release, '16 December 2026');
    assert.equal(s.source_url, 'https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/l55o/mm23');
    const t = text(result);
    assert.match(t, /CPIH ANNUAL RATE/);
    assert.match(t, /2026 OCT \| 3\.7/);
  });

  it('quotes the rolling three-month label for labour market series, not the middle month', async () => {
    const result = await h.client.callTool({ name: 'ons_get_series', arguments: { cdid: 'MGSX', last_n: 1 } });
    const s = result.structuredContent as { points: Array<{ period: string; value: number }>; warnings: string[] };
    assert.deepEqual(s.points[0], { period: '2026 JUL-SEP', value: 4.6 });
    assert.ok(s.warnings.some((w) => w.includes('rolling three-month')));
  });

  it('picks the newest dataset for a CDID published in several, and lists the others', async () => {
    const result = await h.client.callTool({ name: 'ons_get_series', arguments: { cdid: 'ABMI', frequency: 'quarter', last_n: 4 } });
    const s = result.structuredContent as { dataset_id: string; other_datasets: Array<{ dataset_id: string }> };
    assert.equal(s.dataset_id, 'PN2');
    assert.deepEqual(s.other_datasets.map((o) => o.dataset_id).sort(), ['BB', 'PGDP', 'QNA', 'UKEA']);
  });

  it('turns an unknown CDID into a recoverable error that points at ons_find_series', async () => {
    const result = await h.client.callTool({ name: 'ons_get_series', arguments: { cdid: 'ZZZZ' } });
    assert.equal(result.isError, true);
    assert.match(text(result), /no time series with CDID "ZZZZ"[\s\S]*ons_find_series/);
  });

  it('rejects a dataset the CDID is not in, listing the ones it is in', async () => {
    const result = await h.client.callTool({ name: 'ons_get_series', arguments: { cdid: 'ABMI', dataset_id: 'MM23' } });
    assert.equal(result.isError, true);
    assert.match(text(result), /PN2, BB/);
  });

  it('explains an ONS outage instead of throwing', async () => {
    const outage = await connect({
      'https://api.beta.ons.gov.uk/v1/search?content_type=timeseries&cdids=L55O': { status: 503, body: 'down' },
    });
    const result = await outage.client.callTool({ name: 'ons_get_series', arguments: { cdid: 'L55O' } });
    await outage.close();
    assert.equal(result.isError, true);
    assert.match(text(result), /did not respond properly[\s\S]*try once more later/);
  });
});
