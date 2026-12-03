# ONS / Nomis MCP servers: research notes (2026-12-03)

All API calls below were run with curl on 2026-12-03 and returned the results quoted. Not verified by curl: the rate-limit figures (taken from the ONS developer site, not tested) and whether they apply identically to `www.ons.gov.uk/.../data` routes. Source files were read from GitHub (raw copies in `scratchpad/src/`).

## 1. Existing servers

### 1.1 dwain-barnes/uk-ons-mcp-server (npm `uk_ons_mcp_server` v1.1.0, TypeScript, 1 star)

Repo: https://github.com/dwain-barnes/uk-ons-mcp-server (the repo name uses hyphens; the npm package uses underscores). One rewrite commit on 2026-07-09 ("Fix observation querying, modernize to MCP SDK 1.x"), otherwise untouched since July 2025.

Files: `src/index.ts` (tool registration), `src/api/ons-client.ts` (fetch client), `src/services/dataset-service.ts` (logic).

Tools (zod schemas in `src/index.ts`):

| Tool | Params | Returns |
|---|---|---|
| `list_datasets` | `limit` 1-1000 (20), `offset` | summarised dataset list (id, title, description, keywords, release_frequency, latest_version href) |
| `search_datasets` | `query`, `limit` 1-100 | same summary, client-side filtered |
| `get_dataset` | `dataset_id` | raw dataset metadata |
| `get_dataset_dimensions` | `dataset_id`, `edition?` | each dimension with total option count and 20 sample options |
| `get_dimension_options` | `dataset_id`, `dimension`, `edition?`, `limit` 1-200, `offset` | page of options, `has_more`, `next_offset` |
| `get_observation` | `dataset_id`, `dimensions` record, `edition?`, `version?` | observations capped at 500, `truncated`, `note` |
| `get_latest_data` | `dataset_id`, `geography?` (K02000001), `time_period?` (`*`) | auto-fills time=`*`, geography=UK and single-option dimensions |

Resources: `ons://popular_datasets` (hard-coded list), `ons://api_info`.

Architecture:
- Native fetch, 30 s timeout, one retry on 429/5xx/network (750 ms fixed delay, ignores `Retry-After`) (`ons-client.ts` `request`).
- Identifier allow-list `^[A-Za-z0-9._-]{1,100}$`, every path segment URL-encoded.
- Resolves "latest" to a numeric version by parsing `links.latest_version.href` (`parseVersionHref`).
- Case-insensitive dimension-name mapping; rejects >1 wildcard client-side; on missing dimensions builds an error listing each one with 10 sample codes (`MissingDimensionsError`). Good self-correction design.
- Errors returned as `isError: true` text, not thrown.
- Output: `JSON.stringify(data, null, 2)`, i.e. pretty-printed raw observation objects including per-row `href`s.
- No caching at all.

Weaknesses and bugs found:
1. **Stale data, no warning.** The README's flagship example is `cpih01`. Its latest version (v67) was released 2026-02-18 and its newest period is Jan-26; it also holds the index (2015=100), not the annual rate people ask for. The live CPIH annual rate (L55O) is at Oct 2026. Nothing in the server tells the model the dataset is frozen.
2. **Truncation drops the newest data.** The API returns observations in no particular order (verified: Jul-24, Mar-24, May-23 ...). `capObservations` keeps the first 500 of that unordered list (`dataset-service.ts`), so the latest periods can be cut.
3. **`get_latest_data` does not return the latest value.** It sets `time="*"` and returns every period, unsorted. The name promises something the code does not do.
4. **Search is a substring match of the whole query** (`ons-client.ts` `searchDatasets`): "cpih annual rate" matches nothing. The comment "The ONS API has no server-side dataset search" is wrong: `/v1/search` exists and is the documented replacement for the v0 search.
5. Every search downloads the full catalogue (`limit=1000`) with no cache; `get_dataset_dimensions` fans out N+1 requests.
6. Census Cantabular datasets (287 of 339 in the catalogue) are listed and searchable but cannot be queried: `/observations` returns 400 for them and the server has no `/json` path.
7. Comment says the literal version `latest` returns 500; today it returns 400 `invalid version requested`. Harmless, but shows drift.
8. Issue #1 (open, 2026-04-14, duncanharris): install instructions point at the old underscore repo name. Documentation, not code.

Strengths worth copying: the self-correcting missing-dimension error, single-option auto-fill, numeric version resolution, identifier validation, smoke test that spawns the server over stdio (`test/smoke.mjs`).

### 1.2 brynmrgn/ons-mcp

Not found. `gh api repos/brynmrgn/ons-mcp` returns 404; the user has three public repos (brynmrgn.github.io, opennotes, slides). Nothing matching on npm or PyPI (`ons-mcp`, `ons_mcp`, `mcp-ons`, `uk-ons-mcp`, `nomis-mcp`, `mcp-server-ons`, `ons-mcp-server` all 404). Either private, deleted or misremembered.

### 1.3 stevecrawshaw/nomis-mcp (Python, FastMCP, 0 stars, last push 2026-10-06)

Repo: https://github.com/stevecrawshaw/nomis-mcp. The most careful of the lot. No open or closed issues.

Tools (`src/nomis_mcp/server.py`):

| Tool | Params | Returns |
|---|---|---|
| `check_auth` | none | whether `uid` is set, plus an empirical probe of the 25k cap (`client.probe_cell_limit`) |
| `search_datasets` | `query` (supports `name-`, `description-`, `keywords-`, `contenttype-`, `units-` prefixes; wildcards auto-added) | up to 40 datasets with id, name, description, keywords, status, last_updated |
| `get_dataset_dimensions` | `dataset_id` | dimensions with codelist size, plus geography types, from `.overview.json` |
| `search_codes` | `dataset_id`, `concept`, `pattern`, `type_code?` | codes (max 200); for geography without a type, returns the type list instead |
| `fetch_data` | `dataset_id`, `filters` dict, `select?`, `record_limit` (≤5000), `record_offset` | CSV rows parsed, `total` (from RECORD_COUNT), `truncated`, `next_offset`, warning text |
| `fetch_data_to_file` | as above | streams CSV to `NOMIS_OUTPUT_DIR`, returns path, bytes, row count |

Architecture:
- `uid` read from env or YAML, never a tool parameter; `redact()` strips it from every URL shown to the model (`client.py`). Handles the YAML 1.1 trap where unquoted `0x...` parses as an integer.
- httpx pool of 4 connections, 3 attempts with exponential backoff.
- Always appends `record_count,record_offset` to `select` so truncation can be detected by comparing RECORD_COUNT to rows returned.
- `parse.py` flattens SDMX annotation arrays and drops `_SORTORDER`, `_TYPECODE`, `URN` columns. Pure functions, tested against fixtures.
- Default `select` keeps date, geography name/code and value only.
- Companion Claude skill (`skills/nomis-extract/`) carries geography codes and dataset quirks (e.g. `NM_2014_1` duplicate "All Ages" rows, `NM_162_1` rounded to nearest 5).
- README lists the silent failures it guards: truncation at 200, unknown dataset id 200, unknown dimension 200 empty body, search without wildcards returns nothing, geography search above a type returns empty.
- No caching ("Not implemented: ... response caching").

Weaknesses:
- `search_codes` docstring says codes "cannot be guessed or derived from ONS GSS codes". Wrong for the `geography` parameter: Nomis accepts GSS codes directly (verified below with E06000023, K02000001, E92000001). The two-step geography dance is unnecessary for most queries.
- A search matching nothing raises `'NoneType' object has no attribute 'get'` (documented in its README): the API returns `"keyfamilies": null`.
- Dataset search is ordered by id, not relevance, so `claimant` puts `NM_1_1` (Jobseeker's Allowance only) first. The README's worked example "Claimant count for Bristol" queries `NM_1_1` and gets 626. JSA is still updated (verified: Bristol October 2026 = 576), but it is not the claimant count: `NM_162_1` gives 12,790 for Bristol in October 2026. A model following the README's example understates claimant count about twentyfold.
- West of England defaults baked into the skill; Python, so not reusable directly.

### 1.4 pipeworx-io/mcp-uk-ons (npm `@pipeworx/mcp-uk-ons`)

A closed relay. `lib/index.js` forwards every JSON-RPC message to `https://gateway.pipeworx.io/uk-ons/mcp`; the ONS logic is not in the repo. Anonymous cap of 50 calls a day, 200 with a free key; the hosted endpoint also injects about 30 gateway meta-tools. Tools (from `tools.json`): `list_datasets(limit 1-100, offset)`, `get_dataset(dataset_id)`, `list_editions(dataset_id)`, `get_version(dataset_id, edition, version)`, `get_observations(dataset_id, edition, version, dimensions)`. A thin 1:1 mapping of CMD endpoints, with the model left to resolve versions itself. Only useful as a negative example.

### 1.5 olitreadwell/uk-open-data-connectors (`@uk-open-data-connectors/uk-mcp`)

A multi-source UK open-data library with an MCP wrapper. MCP tools include `uk_ons_datasets` (catalogue only, `limit` 1-1000) and `uk_nomis_datasets` (Nomis SDMX catalogue). An `onsBetaObservations` adapter exists in `packages/uk-sources` but is not exposed as an MCP tool (`packages/uk-mcp/src/ukOpenDataMcpServer.ts`). Useful notes in `packages/uk-sources/README.md`: `api.ons.gov.uk` was retired 2024-11-25 and every path now answers with a decommission notice (verified: today it answers 404 text/plain); blank ONS observations arrive as `""`.

### 1.6 uk.co.reliness/uk-statistics-money (hosted, no public source)

Found in the official MCP registry (`registry.modelcontextprotocol.io/v0/servers?search=uk-statistics-money`). Remote at `https://ukdata.reliness.co.uk/mcp/uk-statistics-money`, credit-metered. `tools/list` (called live): `ons_search(query, limit)`, `ons_timeseries(cdid, dataset, frequency, limit)`, `boe_series(series, from, to)`, `fca_search(query, type, limit)`. The only existing server that uses the CDID time-series route. Its `ons_timeseries` description is wrong: it says "D7G7 CPIH annual rate, L55O CPIH index"; D7G7 is the CPI annual rate and L55O the CPIH annual rate (verified via search titles). The same mistake in a new server would give a model the wrong inflation measure.

### 1.7 Others

The MCP registry has `io.github.pipeworx-io/uk-ons` and the reliness server; nothing for "nomis", "office-for-national" or "onsdigital". `gh search repos` for "ons mcp", "nomis mcp", "uk statistics mcp", "office for national statistics mcp" finds nothing else relevant (dozens of Onshape CAD servers; `xinshoujiajia/ons-mcp` is an NScripter game-engine tool; `ONSBR/TIAGO-Dados-Abertos` is Brazil's electricity operator). Non-MCP references worth reading: `ropensci/nomisr` (R), `kvasilopoulos/onsr` (R, ONS filter flow).

## 2. ONS API: verified behaviour and gotchas

Base: `https://api.beta.ons.gov.uk/v1`. No key. Rate limits (developer site, `ONSdigital/dp-developer-site/static/bots/index.md`): 120 requests per 10 s, 200 per minute, 15 per 10 s for "high demand" assets; 429 carries `Retry-After`, and ignoring it can earn a block of up to an hour. They ask for a named, versioned User-Agent with a URL or organisational contact (no personal details).

### 2.1 The catalogue is mostly census and the rest is often stale

`GET /datasets?limit=1000` returns all 339 datasets in one call. Types: 161 `cantabular_flexible_table`, 126 `cantabular_multivariate_table` (Census 2021 TS/RM/ST), 39 untyped (CMD), 11 `filterable`, 2 `static`. Of the 52 non-census datasets, 39 have not been updated since before 2025 (e.g. `wellbeing-quarterly` 2023-12-13, `house-prices-local-authority` 2022-10-14). The monthly flagships that remain have been frozen since February 2026: `cpih01` 2026-02-18 (latest period Jan-26), `trade` 2026-02-19, `retail-sales-index` 2026-02-20. `labour-market` is a one-off edition `PWT24` (2025-06-30). `next_release` often says "To be announced". A server must surface `last_updated` / `release_date` on every answer.

### 2.2 Headline series live in the time-series (CDID) store, not CMD

The documented route (v0 retirement migration guide, `static/retirement/v0api/index.md`) is search then data:

```
GET /v1/search?content_type=timeseries&cdids=L55O
  -> items[0].uri = /economy/inflationandpriceindices/timeseries/l55o/mm23, dataset_id MM23, release_date 2026-11-18
GET /v1/data?uri=/economy/inflationandpriceindices/timeseries/l55o/mm23
  -> { years[], quarters[], months[], description{title, unit "%", date "2026 OCT", number "3.7", releaseDate, nextRelease "16 December 2026", keyNote "Change over 12 months"}, ... }
```

- CPIH annual rate: L55O (MM23), Oct 2026 = 3.7 %.
- CPI annual rate: D7G7 (MM23). CPI index: D7BT. RPI 12-month: CZBH.
- Unemployment rate 16+ SA: MGSX (LMS), `/employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms`; latest `date "2026 AUG"`, `label "2026 JUL-SEP"`, value 4.6, released 2026-11-17, next 15 December 2026. LFS months are rolling three-month periods: the `date` field is the middle month, the `label` the real period. Show the label.
- Employment rate 16-64: LF24 (LMS). Inactivity rate 16-64: LF2S (LMS).
- AWE total pay growth 3m avg y/y: KAC3; regular pay: KAI9 (LMS).
- GDP: ABMI (CVM SA £m) appears in UKEA, BB, PGDP, PN2, QNA; PGDP stopped 2018-04-26, PN2 is newest (2026-11-12). Quarterly growth IHYQ, annual IHYP. Monthly GDP (GVA index) ECY2, m/m growth ECYX (MGDP).
- `cdids` and `dataset_ids` both filter search: `/search?content_type=timeseries&cdids=ABMI&dataset_ids=PN2`.
- The `/data` URI must be exact: `/data?uri=/timeseries/mgsx/lms`, a wrong topic path, or a missing dataset suffix all return 404.
- The same JSON is served at `https://www.ons.gov.uk/<uri>/data`, and CSV at `https://www.ons.gov.uk/generator?format=csv&uri=<uri>` (header block then `"1989","5.7"` rows). No Sunset/Deprecation headers on `/v1/data` today.
- Free-text search ranks headline series badly: `/search?q=unemployment%20rate&content_type=timeseries` returns 3,430 hits, top five are DT2Z, YCPM, DT2W, GUMJ, DTJG, and MGSX is not among them. A curated alias table is needed.
- Values are strings; blank values exist.
- `api.ons.gov.uk/timeseries/...` (old v0) returns 404 "decommissioned ... 25/11/2024". `api.beta.ons.gov.uk/v1/timeseries/...` returns 404 "No API is defined".

### 2.3 CMD observations

```
GET /v1/datasets/cpih01                                   -> links.latest_version.href .../editions/time-series/versions/67
GET /v1/datasets/cpih01/editions/time-series/versions/67   -> dimensions [time, geography, aggregate], downloads.csv/xlsx/csvw
GET /v1/datasets/cpih01/editions/time-series/versions/67/dimensions/time/options?limit=3  -> total 457, Jan-26, Dec-25, Nov-25
GET /v1/datasets/cpih01/editions/time-series/versions/67/observations?time=*&geography=K02000001&aggregate=CP00
    -> total_observations 457, unit "Index: 2015=100", unordered
GET .../observations?time=Jan-26&geography=K02000001&aggregate=CP00 -> [{"observation":"139.4"}]
```

Gotchas, all verified:
- Every dimension needs a value: missing gives 400 `missing query parameters for the following dimensions: [geography aggregate]`.
- One wildcard only: 400 `only one wildcard (*) is allowed`.
- `versions/latest` gives 400 `invalid version requested`; resolve the number from `latest_version.href`.
- **Unknown option code returns 200** with `total_observations: 0`, `observations: null`. Validate codes against `/dimensions/{d}/options` first or flag empty results.
- Observations come back in arbitrary order; time codes are strings such as `Jan-26` (codelist `mmm-yy`). Parse and sort before truncating.
- Only the wildcard dimension appears in each observation's `dimensions` object.
- Response `href`s leak internal addresses (`http://10.30.157.122:10500/code-lists/...`). Never follow or show them.
- Default observation page `limit` 10000.

### 2.4 CMD filter flow (for multi-option queries and CSV)

```
POST /v1/filters?submitted=true
{"dataset":{"id":"cpih01","edition":"time-series","version":67},
 "dimensions":[{"name":"geography","options":["K02000001"]},{"name":"aggregate","options":["CP00","CP01"]}]}
 -> filter_id, links.filter_output.id 03f4ac64-...   (hrefs again point at http://10.30.156.205:10450/...)
GET /v1/filter-outputs/03f4ac64-...  -> state "completed" on first poll, downloads.csv.href https://download.ons.gov.uk/downloads/filter-outputs/<id>.csv
GET that csv -> 301 to https://static.ons.gov.uk/datasets/<id>/cpih01-time-series-v67-filtered-<timestamp>.csv
```

CSV header `v4_0,mmm-yy,Time,uk-only,Geography,cpih1dim1aggid,Aggregate`: `v4_N` means value column plus N data-marking columns, then code/label pairs per dimension. Rows unordered. Dimensions omitted from the filter return all options. Rebuild URLs from ids against the public base; follow redirects. Full-version CSV is at `downloads.csv.href` on the version (cpih01 v67: 4.7 MB, too large for model context).

### 2.5 Census 2021 (Cantabular) datasets

`/observations` on them returns 400 (`incorrect selection of query parameters: [geography]`). Use:

```
GET /v1/datasets/TS058/editions/2021/versions/4/json?area-type=ctry,W92000004
 -> {dimensions:[{dimension_name:"ctry",options:[...]},{dimension_name:"workplace_travel",options:[...]}],
     observations:[1739043,158919,...], total_observations, blocked_areas, total_areas, areas_returned}
```

`observations` is a flat array of numbers in the cartesian order of the dimension options, first-listed dimension varying slowest; it must be zipped back to labels. Verified with `?area-type=ctry` (England, Wales × 11 travel bands): `total_observations` 22, values 1-11 are England (first 30,084,834), values 12-22 are Wales (first 1,739,043, matching the Wales-only call). `blocked_areas` reports disclosure-controlled areas. Area types come from `/v1/population-types/{pop}/area-types` (39 population types; e.g. `UR` has nat, ctry, rgn, utla, ltla, ...). The dataset's population type is in `is_based_on["@id"]`. Note the census edition is `2021` and version numbers move (TS058 is at v4).

### 2.6 Search

`/v1/search?q=...&content_type=...&limit=&offset=` plus `cdids=`, `dataset_ids=`. Content types include `timeseries`, `dataset`, `dataset_landing_page`, `bulletin`, `article`, `release`. CMD datasets show up as `dataset_landing_page` with uri `/datasets/cpih01/...`; most `dataset_landing_page` hits are spreadsheet-only pages with no API data.

## 3. Nomis API: verified behaviour and gotchas

Base `https://www.nomisweb.co.uk/api/v01`. No published rate limit; nomis-mcp keeps 4 connections and backs off.

- Dataset search: `/dataset/def.sdmx.json?search=*claimant*` returned 41 datasets ordered by id (NM_1_1 JSA first). No match returns 200 with `"keyfamilies": null`. Wildcards are required.
- Dimensions: `/dataset/NM_162_1.overview.json` (dimensions: geography, time, gender, age, measure, measures). Codelists: `/dataset/NM_162_1/geography.def.sdmx.json` (7 top nodes, UK = 2092957697).
- **GSS codes work in `geography`**:
  - `/dataset/NM_162_1.data.csv?geography=E06000023&gender=0&age=0&measure=1&measures=20100&time=latest&select=date_name,geography_name,geography_code,obs_value,record_count` -> `"October 2026","Bristol, City of","E06000023",12790,1`
  - `/dataset/NM_17_5.data.csv?geography=K02000001&variable=84&measures=20599&time=latest&select=date_name,geography_name,variable_name,obs_value` -> `"Jul 2025-Jun 2026","United Kingdom","Unemployment rate - aged 16-64 ",4.5`; `E92000001` gives England 4.7.
  - `TYPE151` (2021 LSOAs), `TYPE424` style codes select whole levels.
- APS unemployment (NM_17_5 var 84) is 16-64, annual rolling, 4.5 %; ONS headline MGSX is LFS 16+, three-month, 4.6 %. A server must state source, definition and period. `measures` 20599 value, 21001 numerator, 21002 denominator, 21003 confidence.
- **25,000-cell cap, silent**: `NM_162_1.data.csv?geography=TYPE151&...&time=latest,previous&select=geography_code,obs_value,record_count` returned HTTP 200 with 25,000 data rows while `RECORD_COUNT` = 71,344. Always select `record_count` and compare. `uid=0x...` lifts the cap (help page: treat it as a password).
- Unknown dimension name: 200 with an empty body.
- Formats: `.data.csv`, `.data.tsv`, `.data.json` (proprietary; 1,660 bytes for one observation, 15 fields per obs), `.jsonstat.json`, SDMX XML. CSV with `select=` is the compact choice.
- `time` accepts `latest`, `previous`, `prevyear`, `first`, `latestMINUS12`, ranges, explicit dates. `RecordLimit` / `RecordOffset` paginate.
- Censored/rounded data: `NM_162_1` claimant count is rounded to the nearest 5 (nomis-mcp reference.md); APS has `obs_status` / confidence.

## 4. Recommended tool set

Design principles drawn from the above:
- Route the headline questions to the time-series store, since that is where the current numbers are; treat CMD as secondary and say how old it is.
- Every data answer carries source, series id, unit, period label, release date, next release, and a `stale` flag when the release is older than the stated frequency.
- Sort by time before truncating; default to the latest N periods, not the first N rows.
- Compact output: a small header object plus rows as arrays or CSV text, not pretty-printed objects; drop hrefs.
- Detect every silent failure (ONS empty 200, Nomis 25k cap, Nomis empty body, `keyfamilies: null`).
- In-memory TTL cache: catalogue and codelists for hours, series data until `nextRelease`/a short TTL; token-bucket limiter under 120/10 s honouring `Retry-After`; named User-Agent.

Tools:

1. `find_series(query, limit)`: checks a curated alias table first (CPIH rate L55O/MM23, CPI rate D7G7, CPI index D7BT, RPI CZBH, unemployment MGSX/LMS, employment LF24, inactivity LF2S, pay growth KAC3/KAI9, GDP q/q IHYQ, y/y IHYP, monthly GDP ECY2/ECYX), then `/v1/search?content_type=timeseries`. Returns cdid, dataset_id, title, release_date, uri; collapses duplicate CDIDs to the newest dataset.
2. `get_series(cdid, dataset_id?, frequency?, last_n=24 | from/to)`: `/v1/data?uri=`. Returns metadata plus the chosen frequency's rows, newest last, with label (not just date). Answers "what is CPIH now" in two calls, or one via the alias table.
3. `search_datasets(query, kind?: cmd|census|all)`: cached catalogue with token-wise matching plus `/v1/search`, returning id, title, type, last_updated, stale flag.
4. `describe_dataset(dataset_id)`: resolves edition/version; for CMD lists dimensions with option counts and samples; for census lists population type, area types and variables.
5. `get_dimension_options(dataset_id, dimension, filter?, limit, offset)`: filter by text, so the model never pages through 457 time codes.
6. `query_dataset(dataset_id, filters, last_n?)`: CMD via `/observations` (one wildcard, validated codes, sorted, capped) and census via `/json?area-type=` (zipped to labels). Falls back to the filter flow when more than one dimension needs multiple values, and returns a CSV URL rather than inline data when the result exceeds the cap.
7. Nomis: `nomis_search(query)`, `nomis_describe(dataset_id)` (overview + geography types), `nomis_codes(dataset_id, concept, pattern, type?)`, `nomis_fetch(dataset_id, filters, select?, limit, offset)` accepting GSS codes, always checking RECORD_COUNT.

Nomis in the same server: yes, as a separate namespace (`nomis_*`) in the same process, optional via a `NOMIS_UID` env var (works without it, warns on truncation). Reasons: users ask for "unemployment in Bristol" without knowing which service holds it; GSS codes are shared, so one geography resolver serves both; the ONS headline and Nomis local rates differ by definition, and one server can label that. Keep the code split into two modules with separate clients and limits, so either half can be removed. Keep the tool count around ten; the earlier servers' 1:1 endpoint mappings (pipeworx) push version resolution onto the model and fail on stale or census datasets.
