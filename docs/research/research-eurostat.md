# Eurostat MCP servers and APIs: research notes (2026-12-03)

Commits read: cyanheads 0e51fe9c1c95, ano-kuhanathan c3a3dc6c1842, dcerecedo 984a7c70cda9, alexwall1 d6a9fffbd79b, statsmcp 5aca349d8e8a. Line anchors refer to these.

Research for a new TypeScript MCP server (official `@modelcontextprotocol/sdk`, Node 22). Sources: shallow clones of each repo, `gh issue list`, and live `curl` calls against Eurostat on 2026-12-03. GH = `https://github.com`.

## 0. What exists

| Repo | Lang | Stars | Status |
|---|---|---|---|
| cyanheads/eurostat-mcp-server | TS (Bun, own framework `@cyanheads/mcp-ts-core`, `@modelcontextprotocol/server` ^2.4, Node >=24) | 11 | v0.11.4, ~110 issues, active, hosted instance |
| ano-kuhanathan/eurostat-mcp | Python FastMCP, 1 file | 11 | single push 2026-01-09, no issues |
| dcerecedo/eurostat-mcp | Python FastMCP | 3 | single push 2026-03-07 |
| alexwall1/eurostat-mcp | TS, `@modelcontextprotocol/sdk` ^1.12.1 | 0 | Feb 2026, hosted on Render |
| Stats-MCP/statsmcp (`@statsmcp/eurostat`) | TS, `@modelcontextprotocol/server`, Node >=20 | 2 | active; one core for ~20 statistics offices |
| ManoloZocco/eurostat-mcp-suite | Python | 1 | Python port of cyanheads' design + ano's Comext code + Italian sources |
| pipeworx-io/mcp-eurostat | JS | 0 | thin client for the paid pipeworx gateway; no Eurostat logic of its own |

**Taru0208 / aru0208**: no such server. `gh api repos/Taru0208/eurostat-mcp-server`, `repos/aru0208/eurostat-mcp-server` and `repos/taru0208/eurostat-mcp` all 404; users Taru0208 and Aru0208 exist with 0 public repos; not in `gh search repos eurostat mcp` (30 results) or `eurostat-mcp` (25). Probably deleted or private.

Also in search results but not Eurostat-specific: hanlulong/openecon-data (98 stars, multi-source), fpanier/socioeconomic-data-mcp, LesterAJohn/eurostat-sbs-mcp, theluckystrike/eurostat-eu-macro-statistics-mcp (4 fixed indicators), linimeanie/eurostat-tam-mcp.

## 1. Tool surfaces and architecture

### cyanheads/eurostat-mcp-server (reference implementation)

Tools (README.md "Capability reference"):
- `eurostat_search_datasets(query, limit=20≤100, cursor)` → code, label, type, period coverage, obsCount, lastUpdated, themePath, totalMatches, nextCursor, `matchedValues` when found via dimension value labels, `nextStep`.
- `eurostat_browse_themes(theme_code?)` → children of a TOC folder with parentPath, otherPlacements.
- `eurostat_get_dataset_info(dataset_code)` → every dimension with valuesCount + ≤10 sampleValues, timeRange, obsCount, lastUpdated, ESMS metadataUrl. Also a resource `eurostat://dataset/{code}`.
- `eurostat_get_dimension_values(dataset_code, dimension, geo_level?, filter?, code_prefix?, limit=25≤1000, cursor?, canvas_id?)` → paged code/label list; can stage the whole list as a SQL table for joins.
- `eurostat_query_dataset(dataset_code, filters{dim:[codes]}, geo_level?, since_period?/until_period? | last_n_periods?, preview_limit=25≤500, lang EN/FR/DE, stage?, canvas_id?)` → decoded observations (code+label per dim, value, status, confStatus), obsCount, missingObsCount, absentCellCount, timeRange, truncated, unmatchedValues, emptyValues, appliedFilters. Above 5,000 obs the whole match goes to a DuckDB "canvas".
- `eurostat_download_dataset(dataset_code, filters, since/until, preview_limit)` → streams SDMX 2.1 TSV to DuckDB within a 50 MiB and 55 s budget (under the 60 s client timeout).
- `eurostat_dataframe_describe / _query (read-only SELECT) / _drop` over the DuckDB canvas.
- Skill `skill://eurostat-guide/SKILL.md` served over MCP.

Architecture:
- Statistics API JSON-stat for slices (`src/services/eurostat-data/eurostat-data-service.ts#L393`), SDMX 2.1 TSV bulk for whole datasets (`src/services/eurostat-bulk/eurostat-bulk-service.ts`).
- TOC `catalogue/toc/txt?lang=en` cached in memory 12 h, stale-while-error, one shared in-flight refresh (`eurostat-catalogue-service.ts#L201-L257`, `#L472`). Comext `DS-*` dataflows merged into the tree from `comext/dissemination/sdmx/2.1/dataflow/ESTAT`.
- Fallback search index built from `catalogue/metabase.txt.gz` (dataset→dimension→code) plus the global codelist dump with English labels, so "pharmacist" finds `med_spec=PHARM` (`dimension-value-index.ts`).
- Metadata from SDMX 2.1 `dataflow/ESTAT/{code}/1.0?references=descendants&detail=referencepartial` plus `contentconstraint/ESTAT/{code}` (`eurostat-data-service.ts#L416-L426`, `#L564-L579`); LRU cache 1 h, 64 MiB budget (`#L141`, `#L150`). Unversioned datastructure, because a pinned `/1.0` returns the dataset's first DSD (comment at `#L412-L415`).
- 413 classification: split on label `ASYNCHRONOUS_RESPONSE` (retryable by caller, never retried in-loop) vs `EXTRACTION_TOO_BIG` (`#L701-L730`).
- OBS_FLAG and CONF_STATUS split (`|C` encoding) into separate fields (`#L324-L360`).
- Every error has a typed `reason` + `recovery.hint` naming the next tool.
- JSON-stat formatting for the model: each observation decoded to code+label per dimension plus value/status/confStatus; single-valued dimensions printed once above the rows instead of on every row (`src/mcp-server/tools/hoist-dimensions.ts`, #86); totals and notices over the whole match, a bounded preview inline.
- AGENTS.md rule: `structuredContent` and `content[]` must carry the same data, because Claude Code reads `structuredContent` and Claude Desktop reads `content[]` (AGENTS.md L73-L76, L418). Relevant to any SDK v1 server that returns both.

### ano-kuhanathan/eurostat-mcp (`server.py`)
Tools: `search_datasets(query, limit)`, `get_dataset_info(dataset_id)`, `query_eurostat_data(dataset_id, filters "DIM=v&DIM2=v", time_period, geo, last_n_observations, format csv|json)`, `get_available_values(dataset_id, dimension)`, `list_popular_datasets()`, `export_to_csv(...)`, `export_multiple_datasets(...)`.
- Data via SDMX 3.0 `c[DIM]=` (falls back to SDMX 2.1 on 400); Comext via SDMX 2.1 key path.
- TOC cached in a module dict with TTL; substring match on code/title, first N.
- Output: raw CSV cut to 100 lines, or `str(response.json())`.

### dcerecedo/eurostat-mcp (`src/eurostat_mcp/`)
Tools: `search_datasets(query, dataset_only=True, lang)`, `get_dataset_dimensions(dataset_code, lang)`, `get_dataset_data(code, filters, since/until/last, geo, geo_level, lang, max_rows=500)`; resources `eurostat://datasets/{query}`, `eurostat://dataset/{code}/dimensions`; prompts `explore_topic`, `compare_countries`.
- Statistics API only; JSON-stat flattened to records with labels only (codes dropped), `status` raw.
- No caching at all.

### alexwall1/eurostat-mcp (`src/`)
Tools: `search_datasets(query, lang, limit)`, `get_dataset_structure(code, lang)`, `get_dataset_data(code, filters, lang)`, `preview_data(code)`, `find_geo_code(query)` (fuzzy name→GEO code from the GEO codelist), `get_dataset_url(code, filters)` (TSV link for Excel).
- TOC cached 1 h, 350 ms client-side rate limit, regex XML parsing of the dataflow.
- Output: pipe-delimited text table of labels.

### Stats-MCP/statsmcp (`packages/core/src/eurostat-client.ts`)
Tools: `search_tables(query, lang)`, `get_table_metadata(code, valueFilter, lang)`, `query_table(code, selections, latest, lang)` → CSV with labels, source line and data-browser link.
- Pre-flight budget: computes cells from metadata before the request, refuses over `maxCells` or over ~30,000 output chars and names the dimension to cut (`query-plan.ts#L19`, `#L183-L205`).
- Dataflow read with `/latest` version (`eurostat-client.ts#L332`). TOC cached; falls back to a statsmcp.dev copy, then a bundled copy. Golden eval fixtures (`packages/core/eval/golden/eurostat-en.json`).

## 2. Strengths and weaknesses

### cyanheads
Strong: the most complete model of Eurostat's behaviour; dataset-scoped metadata (dataflow + constraint) rather than probing data; staged SQL for big results; typed recovery hints; label+code on every observation; disclosure of unmatched filter values, empty values and gap periods.
Weak:
- Heavy: tools/list was 82 KB at 0.11.3, 64 KB of it description prose (#110, closed 2026-11-15 with descriptions trimmed; current size not measured here). Descriptions and errors are very long; this costs context every session.
- Node >=24 + Bun + its own framework + `@modelcontextprotocol/server` v2; not a drop-in reference for SDK v1 on Node 22.
- Design churn: the decision log in `docs/design.md` (L733-L814) reverses async retryability twice (retryable 2026-05-23, non-retryable 2026-08-04, retryable again 2026-11-14), plus a 2026-09-25 entry removing it from two tools.
- No async polling (design.md L662); asks the model to repeat the call "in a few minutes".
- Open: #119 GR/GB vs Eurostat EL/UK (reproduced: `geo=GR` returns HTTP 200 with geo size 0 and no error); #115 comma-joined filter values fail; #113 structure-read 403/422/429 reach caller without reason; #118 `code` alias; #117 DOI; #116 diacritics.
- Closed issues worth reading as a gotcha list: #17 (probe with lastTimePeriod=1 loses history), #21 (time valuesCount always 1), #35 (`|C` leaking into flag), #36 (all-confidential slice reported as no_results), #44/#57 (unfiltered probe 413s), #79 (last_n_periods counts empty positions), #84/#88 (period bounds), #100 (`.`/`+` in values read as SDMX key syntax), #108 (download past 60 s client timeout), #15 (content[] dropped rows after 200).
- All issues are filed by the maintainer from field tests; no third-party bug reports.

### ano-kuhanathan (11 stars, untouched since day one)
- On the SDMX 2.1 paths (Comext `DS-*` codes, and any query where SDMX 3.0 answered 400) `time_period="2020-Q1"` or `"2020-01"` is split on `-` to `startPeriod=2020&endPeriod=Q1` (`server.py#L513`, `#L626`). The main SDMX 3.0 path sends `c[TIME_PERIOD]=eq:2020-Q1` and is unaffected.
- JSON format returns a Python repr via `str(response.json())` (`#L554`, `#L664`).
- CSV cut at 100 lines with no way to page (`#L549`).
- Comext key order hard-coded (`#L612`); matches DS-045409's DSD today (freq, reporter, partner, product, flow, indicators, verified) but other DS-* collections differ. Fragile.
- SDMX 3.0 as the primary path (slow; see §3).
- No status flags; `get_available_values` for Comext is a hard-coded list.

### dcerecedo
- Downloads the 2 MB TOC on every search, no cache (`server.py#L112`).
- `raise_for_status()` before parsing (`client.py#L40`), so Eurostat's error labels (e.g. `INVALID_QUERY_DIMENSION: Dimension "FOO" is not defined`) never reach the model; the in-body branch treats `error` as a dict (`client.py#L219`) though Eurostat sends an array.
- Loops over the whole cartesian product (`client.py#L279`) even for sparse cubes.
- `dataset_only=True` drops the 1,545 `table` rows of the TOC (`server.py#L117`).
- Dimensions from an unfiltered `lastTimePeriod=1` data request: 413s on big datasets (verified on `earn_ses_annual`) and lists only the latest period's codes.
- Returns every code of every dimension, unpaged.

### alexwall1
- Ignores `status` flags entirely; provisional/estimated values are presented as final.
- Formatter has "no truncation" (`eurostat-api.ts#L340`, `#L372`): an unfiltered call can return megabytes.
- Silently slices dimension values to 200 (`#L220`), so NUTS3 codes beyond 200 look non-existent.
- Would miss the HTTP-200 async warning (only checks `!res.ok`, `#L283`); that warning's shape is from cyanheads' docs, not observed here.
- Regex XML parsing tied to `xml:lang="en"`; `preview_data` uses the same unfiltered `lastTimePeriod=1` probe.
- Good ideas: `find_geo_code` (name→code), `get_dataset_url`.

### statsmcp
- Good: pre-flight size budget, CSV output with labels, attribution/licence line, eval fixtures, offline TOC fallback.
- Weak: generic multi-office abstraction, so Eurostat specifics (flags, confidentiality, async, NUTS levels) are thinner.

### Cross-server pattern
Three servers read structure with an unfiltered `statistics/1.0/data/{code}?lastTimePeriod=1` probe: dcerecedo `get_dataset_dimensions`, alexwall1 `preview_data`, and cyanheads before #44. That request returns 413 `EXTRACTION_TOO_BIG` on `earn_ses_annual` (verified) and, per cyanheads #17, lists only the latest period. Use dataflow + contentconstraint instead.

## 3. API gotchas (verified live 2026-12-03 unless marked)

Base: `https://ec.europa.eu/eurostat/api/dissemination`. Comext/PRODCOM `DS-*` codes: `https://ec.europa.eu/eurostat/api/comext/dissemination`.

**Statistics API (JSON-stat 2.0)** `GET /statistics/1.0/data/{code}?format=JSON&lang=EN&{dim}={code}&...`
- `…/nama_10_gdp?geo=DE&unit=CP_MEUR&na_item=B1GQ&sinceTimePeriod=2021` → 200, 3 KB, 5 values; `status: {"2":"p",...}`; `extension.status.label: {"p":"provisional"}`.
- `value` and `status` are sparse objects keyed by flat row-major index over `size`; decode by index, never iterate the dense cube.
- Repeat a key for OR: `time=2019&time=2023`, `geo=DE&geo=FR`. Keys are case-insensitive (`GEO=DE` works).
- `sinceTimePeriod`, `untilTimePeriod`, `lastTimePeriod=N`, `time=`; per cyanheads #79, N counts time positions, which may hold no values (my `lastTimePeriod=3` on une_rt_m returned three populated months); monthly literal `2026-06` works. Same-year since/until on annual data returned exactly that year (the cyanheads #88 one-day bug concerns daily ranges; not reproduced here).
- `geoLevel=aggregate|country|nuts1|nuts2|nuts3`: `nama_10r_2gdp?unit=MIO_EUR&geoLevel=nuts2&lastTimePeriod=1` → 309 regions, 291 values.
- `lang=EN|FR|DE`: labels and flag labels translate (`p` → `vorläufig`).
- `extension.annotation` carries `OBS_COUNT`, `OBS_PERIOD_OVERALL_OLDEST/LATEST`, `UPDATE_DATA`, `ESMS_HTML`, DOI and footnotes; `extension.positions-with-no-data` exists.
- Errors are a JSON **array**: 404 `{"error":[{"status":404,"id":100,"label":"ERR_NOT_FOUND_4: …"}]}`; 400 id 150 `INVALID_QUERY_DIMENSION: … Dimension "FOO" is not defined`; 413 id 413 `EXTRACTION_TOO_BIG: … estimated 5821200 rows, max authorised is 5000000` (from `earn_ses_annual?lastTimePeriod=1`).
- An unknown filter value is **not** an error: `geo=GR` → HTTP 200, geo `size` 0, empty `value`. Eurostat uses EL (Greece) and UK, not GR/GB. Validate filter values against the constraint yourself.
- From cyanheads only (not reproduced): `ASYNCHRONOUS_RESPONSE` arrives as HTTP 413 error array or HTTP 200 `{"warning":{"status":413,…}}`, same status/id as EXTRACTION_TOO_BIG, label is the only discriminator; served on a repeat minutes later. Confidential cells arrive as `status:"|C"` with empty `value` (fixture `tests/fixtures/sts-inpr-m-ie-confidential.json`).
- Latency: 0.15–3 s typically; one `une_rt_m` call returned an empty body, the repeat 0.15 s. Use a timeout and one retry.

**SDMX 2.1** `GET /sdmx/2.1/data/{code}/{key}?startPeriod=&endPeriod=&format=TSV|SDMX-CSV`
- Key is dot-separated in DSD order, `+` for OR, empty for all: `/sdmx/2.1/data/nama_10_gdp/A.CP_MEUR.B1GQ.DE+FR?startPeriod=2022&format=TSV` → wide TSV, flag appended to value (`4254930.0 p`).
- `format=SDMX-CSV` → long CSV with `OBS_VALUE,OBS_FLAG,CONF_STATUS` columns: the easiest format for a model.
- Dimension order must come from the DSD; never hard-code.
- Errors are SOAP XML faults, not JSON: Comext `DS-045409/M.DE....` → HTTP 413 `<faultcode>413</faultcode><faultstring>EXTRACTION_TOO_BIG … estimated 1483946208 rows …`. The estimate is the cartesian product of codes, so narrowing any dimension helps.
- Large extractions may return a SOAP `syncResponse` with `<queued><id>…</id><status>SUBMITTED</status>` on HTTP 200 (cyanheads fixture `ds-045409-queue-ticket.xml`; not reproduced in two attempts). Observed: `/1.0/async/status/{id}` exists and answers `400 UNKNOWN_REQUEST` for a stale id (`/1.0/async/data/{id}` → 500). Two attempts to get a fresh ticket on DS-045409 both came back as an immediate 413 with a row estimate, not a queue. Whether polling works end to end is unverified; check Eurostat's API guidelines before designing around it.

**SDMX 3.0** `GET /sdmx/3.0/data/dataflow/ESTAT/{code}/1.0/{key|*}?c[dim]=v1,v2&c[TIME_PERIOD]=ge:2023&format=csvdata`
- Works (`c[geo]=DE,FR`, `ge:`/`le:` operators, upper- or lower-case keys) but took ~20 s and once more than 120 s for a 4-row answer, against ~3 s for the same slice on the Statistics API. Not a primary path.

**Structure / metadata**
- Dataset-scoped: `/sdmx/2.1/dataflow/ESTAT/nama_10_gdp/latest?references=descendants&detail=referencepartial` → 128 KB, 5 s, codelists FREQ/UNIT/NA_ITEM/GEO/OBS_FLAG/CONF_STATUS restricted to codes the dataset uses (163 codes). `/sdmx/2.1/contentconstraint/ESTAT/nama_10_gdp` → 5.6 KB, actual values per dimension including every `TIME_PERIOD` (1975…).
- Global codelist `/sdmx/2.1/codelist/ESTAT/GEO` → 3.4 MB, 4,292 codes: too big to hand a model, fine to cache for name→code lookup.
- `/sdmx/2.1/codelist/ESTAT/OBS_FLAG` → 42 codes including combinations (`bep`, `bdp`, `pu`…): b break, d definition differs, e estimated, f forecast, n not significant, p provisional, u low reliability; `i` and `m` also appear (meanings not checked, read the codelist labels); CONF_STATUS separate. Take flag labels from the response's `extension.status.label` (localised) and fall back to this codelist.
- DSD versions move (nama_10_gdp DSD is 142.0); request `latest` or unversioned for datastructure.
- Comext DS-045409 dataflow is ~23 MB (cyanheads design.md); needs a long timeout and streaming.

**Catalogue**
- `/catalogue/toc/txt?lang=en` → 2 MB, ~3 s, 12,403 lines, TSV with quoted fields: `title code type "last update of data" "last table structure change" "data start" "data end" values`. Hierarchy is encoded by **4-space indentation in the title**; types: 8,919 dataset rows, 1,545 table rows, 1,938 folders; 7,617 unique dataset/table codes; 2,133 codes appear more than once (filed under several themes): de-duplicate. Folder date cells are `" "`.
- `/catalogue/toc/xml?lang=en` also 200.
- `/catalogue/metabase.txt.gz`: dataset→dimension→code triples for every dataset (used by cyanheads and dcerecedo for value search).

**Limits**: 5,000,000 estimated rows per extraction (both APIs). No API key. Licence: reuse with attribution; non-EU/EFTA country data is non-commercial only (statsmcp README).

## 4. Recommended tool set

Principles: return the same data in `structuredContent` and `content[]` text; small tool definitions (cyanheads #110 shows description bloat is a real cost), Statistics API for slices, SDMX 2.1 SDMX-CSV for bulk, structure from dataflow + constraint, pre-flight size check, flags always shown, codes and labels both returned.

1. `search_datasets(query, limit=20, cursor?)`: in-memory TOC (12–24 h TTL, de-duplicated, word-AND match with label-first ranking, theme path). Return code, title, type, coverage, last update. Add browse via `theme` param instead of a separate tool unless browsing proves needed.
2. `describe_dataset(code)`: dataflow + contentconstraint, cached. Per dimension: id, label, count, first ~10 codes with labels; time range; obs count; last update; ESMS link; DOI. No data probe.
3. `list_dimension_values(code, dimension, search?, prefix?, geo_level?, limit=50, cursor?)`: paged, searchable by code or label; derive NUTS level from code length.
4. `query_data(code, filters{dim:[codes]}, since?, until?, last_n?, geo_level?, lang?, max_rows=200)`: validate keys and values against the cached constraint first (catch GR→EL, unknown codes, `+`/`,`/`.` inside values); estimate cells from the constraint and refuse with "narrow X" before calling Eurostat; return a compact long table (one row per observation: dims as code, value, flag) plus a legend of codes→labels and flags once (cyanheads' hoisting of single-valued dimensions, #86), totals, truncation notice, the effective URL, source line. Handle 413 by label.
5. `download_data(code, filters, since?, until?, path?)` (optional, later): SDMX 2.1 SDMX-CSV to a local file and return path + row count + head. Gives bulk data without a DuckDB dependency. Decide whether to implement async ticket polling here.
6. Optional `find_geo_code(name)` from the cached GEO codelist (alexwall1's idea), mapping GR/GB aliases.

Leave out at first: a SQL canvas (DuckDB native binding, heavy; add only if analysis across big slices is a real use), SDMX 3.0, "popular datasets" lists, CSV export to arbitrary paths per call.

Closest reference for the stack: alexwall1 uses `@modelcontextprotocol/sdk` v1 on Node with `server.tool(...)`, but its logic is the weakest; take behaviour from cyanheads (`eurostat-data-service.ts`, `docs/design.md`, the closed issue list) and the size budget from statsmcp `query-plan.ts`.
