# Research: UK Data Service programmatic access + MCP server best practice

Researched 2026-12-03. Endpoints were tested with curl on that date; rows marked "inferred" or "not tested" were not.

---

## Job A: UK Data Service (UKDS)

### Summary table

| Surface | Endpoint | Auth | Status | What it gives |
|---|---|---|---|---|
| Catalogue GraphQL API (AWS AppSync) | `https://ohlhy6cg7nhwtpuer664aeok2i.appsync-api.eu-west-2.amazonaws.com/graphql` | `x-api-key` (public key shipped in the catalogue's front end) | **Live**, introspection on | Study, series, dataset and variable search and detail, facets, DCAT and schema.org JSON-LD, file lists and presigned download URLs for open files |
| OAI-PMH | `https://oai.ukdataservice.ac.uk:8443/oai/provider` (port 443 also answers) | none | **Live**, updated daily (datestamps to 2026-11) | `oai_dc` and DDI Codebook 2.5 (study-level only: no `<var>`), 10,970 records, one set `DataCollections` |
| Data Explorer SDMX (.Stat Suite), open macrodata | `https://open.data.dataexplorer.ukdataservice.ac.uk/rest` (SDMX 2.1, `/rest/v2` also advertised) | none | **Live** | 115 dataflows: IMF (WEO, IFS, BOP, GFS), OECD, World Bank and others |
| Data Explorer SDMX, census | `https://census.data.dataexplorer.ukdataservice.ac.uk/rest` | none | **Live** | 2,188 dataflows: 2021 Census (ONS), NRS and 2011 Census tables |
| Data Explorer SDMX, closed | `https://closed.data.dataexplorer.ukdataservice.ac.uk/rest` | presumably login | 404 without auth; **not tested** with auth | unknown (unverified) |
| CKAN "statistics" portal | `https://statistics.ukdataservice.ac.uk/api/3/action/...` | none | **Live** | 906 packages (census tables as XLSX, boundaries, flow data), OGL licence |
| Nesstar | `nesstar.ukdataservice.ac.uk` | n/a | **Times out** (retired) | |
| Old REST API | `api.ukdataservice.ac.uk` | n/a | **Times out** (retired) | |
| `beta.ukdataservice.ac.uk/datacatalogue/studies/...` | redirect | n/a | 301 to `datacatalogue.ukdataservice.ac.uk/studies/study/<id>` (SPA HTML, no JSON) | |
| `datacatalogue.ukdataservice.ac.uk/api`, `/api/studies`, `/api/graphql`, `/oai` | n/a | n/a | all return 200 `text/html`: the SPA fallback page, no API | |

Framing corrections:
- **Stat-Xplore** is DWP's service, not UKDS's. It is out of scope here.
- **UK.Stat** (the old UKDS .Stat instance for international macrodata) has in effect been replaced by **Data Explorer** (OECD/SIS-CC .Stat Suite), which serves SDMX.
- **Census Support / InFuse** (`infuse.ukdataservice.ac.uk`) still loads as a web UI. Its aggregate census content appears to be served now through the `census.` SDMX host above (inferred, not confirmed by UKDS).

### 1. The catalogue's GraphQL API (the relaunch's "API integration instructions")

**How it was found.** `datacatalogue.ukdataservice.ac.uk` is a React SPA that runs on AWS Amplify.
- The landing page's "Developer resources" section links to `/postman` ("Developer API Access"). That page says: "This page provides everything you need to start exploring and integrating with our GraphQL API", and it links a public Postman workspace: https://www.postman.com/uk-data-service-domain/uk-data-archive/overview. The workspace's README is still largely a Postman template, last edited 27 Nov 2026.
- The API needs an `x-api-key` header. The key is used by the catalogue's own front end; it is not reproduced here, and this project does not extract it.

**Key rotation is certain.** AWS AppSync API keys last at most 365 days, and the owner can extend them by up to another 365 days ([AWS AppSync docs](https://docs.aws.amazon.com/appsync/latest/devguide/security-authz.html)). Project decision: the server reads the key from the `UKDS_API_KEY` environment variable, and a 401 produces an error telling the user to refresh it. UKDS publishes no terms for third-party clients, so the server does not read the key from the UKDS website. PolicyEngine's `ukds-mcp` takes the other approach.

Without the key the API answers `{"errorType":"UnauthorizedException","message":"Valid authorization header not provided."}`. With a wrong key the message is "You are not authorized to make this call."

**Query root fields** (from introspection): `getAutoSuggestions, getMessagesList, getDatasetItem, getDatasetList, getFileList, getFileUrl, getSeriesDCAT, getSeriesItem, getSeriesList, getSeriesSchema, getStudyDCAT, getStudyInfo, getStudyItem, getStudyList, getStudySchema, getThemesList, getVariableItem, getVariableList`.

**Search arguments** (`getStudyList`, `getSeriesList`, `getVariableList`, `getDatasetList`):
- `QueryString`, `Start`, `Rows`, `Sort` (the UI uses 2), `DateFrom` and `DateTo` (Int years), `Phrase` (Boolean), `QueryPath` (`"reshare"` switches to ReShare, the self-deposit repository).
- `FacetParams` is a `&`-joined string of `<Facet>=<v1>|<v2>`. Facet names: `SubjectFacet, KindOfDataFacet, AccessFacet, CountryFacet, StudyFacet, SeriesFacet, DatasetFacet, FileFormatFacet, CreatorFacet, KeywordFacet, DepositorFacet, DataFormatFacet, CollectionMethodFacet, TimeMethodFacet, SponsorFacet`.
- The UI rewrites `Keyword:foo` to `AutoKeyword.keyword:(foo)` in the query string. The query string is Lucene/Elastic-style.

**Example request 1: search.**
```bash
curl -s -X POST "$UKDS_GQL" -H "x-api-key: $UKDS_KEY" -H "Content-Type: application/json" \
  -d '{"query":"query($q:String,$s:Int,$r:Int){getStudyList(QueryString:$q,Start:$s,Rows:$r,Sort:2){Count Results{FriendlyId Id Title KindOfData LatestEditionReleaseDate Embargoed} Facets{AccessFacets{Key Count}}}}","variables":{"q":"labour force survey","s":0,"r":3}}'
```
```json
{"data":{"getStudyList":{"Count":865,"Results":[{"FriendlyId":"3936","Id":"3ccbcd1a-…","Title":"Labour Force Survey Household Dataset, 1990","KindOfData":["UK Survey data"],"LatestEditionReleaseDate":"2000-01-20T00:00:07.000Z","Embargoed":false}, …],
 "Facets":{"AccessFacets":[{"Key":"Open","Count":3},{"Key":"Safeguarded","Count":851},{"Key":"Controlled","Count":11}]}}}}
```

**Example request 2: open-only filter.** `FacetParams:"AccessFacet=Open"` gives `Count: 280` across the whole catalogue (about 4% of 6,992 studies). Combined with `QueryString:"census"` it returns 53 results, the first being `9581 Quarterly Labour Force Survey, January-March 2025: Open Teaching Dataset`.

**Example request 3: study detail.** `getStudyItem(FriendlyId:"9323"){Title DOI AccessCondition Abstract Datasets{Id Title} Documents{Name Type Uri Size}}` returns `"Quarterly Labour Force Survey, July - September, 2024"`, `DOI 10.5255/UKDA-SN-9323-4`, and an `AccessCondition` in HTML: "available to UK Data Service registered users subject to the End User Licence Agreement…".
- `Abstract` and `AccessCondition` are HTML, so strip them to text or Markdown.
- The full type has around 80 fields (ChangeLog, Citation, Creator, DataCollectionMethodology, Documents, Datasets, …). Select only what is needed.

**Example request 4: linked-data views.**
- `getStudyDCAT(FriendlyId:"9323")` returns a **JSON-LD string** with DCAT vocabulary (`dcterms:identifier`, `dcterms:title`, `dcterms:creator`, `dcterms:issued`…).
- `getStudySchema` returns schema.org `Dataset` JSON-LD as a string.

**Example request 5: variable search.** `getVariableList(QueryString:"tenure",Rows:3)` gives `Count: 8052`. The `VariableResults` fields are `Id, Label, Name, QuestionText, StudyNumber, StudyTitle`. `getDatasetItem` returns a nested `VariableGroups` tree with `Variables{Id Label Name}`, about 9 levels deep.

**Example request 6: files.**
- `getFileList(BucketName:"",FriendlyId:"9581")` returns three entries: SPSS, STATA and TAB zips, each with `Key` and `Size`.
- The same call for Safeguarded study 9323 returns `[]`.
- `getFileUrl(BucketName:"",Key:"Study_9581/9581tab_…_V1.zip")` returns a presigned GET URL on `colectica-open-data-prod.s3.eu-west-2.amazonaws.com` that expires after 3,600 s.
- A ranged GET (`curl -r 0-1023`) on that URL returned **206 with 1,024 bytes**, so **open-access files can be downloaded with no login**. A HEAD request returns 403, which is expected because the URL is signed for GET only.
- The bucket name itself says "open-data", and Safeguarded studies list no files.
- `getFileUrl` signs **any** key: it returned a presigned URL for `Study_9323/x.zip`, which does not exist. A returned URL proves nothing about existence or access. Only presign keys taken from `getFileList`, and give the tool its own not-found error.

**Open vs registration.** Every catalogue record has an access facet:
- **Open**: 280 studies, mostly teaching datasets and open-licence surveys. Files come from the API as above.
- **Safeguarded**: the large majority. Needs UKDS registration (UK Access Federation/Shibboleth, or a UKDS username) plus the End User Licence, and is ordered through a project in "My account" (`beta.ukdataservice.ac.uk/myaccount`). Commercial use needs the data owner's approval.
- **Controlled**: Special Licence or Secure Lab, which needs an application, often training (SRS), and a secure environment.

Metadata (catalogue, DDI, DCAT) is open for every tier.

### 2. OAI-PMH (DDI)

```bash
curl "https://oai.ukdataservice.ac.uk:8443/oai/provider?verb=Identify"
```
```xml
<repositoryName>UK Data Service OAI-PMH Repository (Production)</repositoryName>
<baseURL>https://oai.ukdataservice.ac.uk:8443/oai/provider</baseURL>
<protocolVersion>2.0</protocolVersion> <granularity>YYYY-MM-DDThh:mm:ssZ</granularity>
```
- `ListMetadataFormats` returns `ddi` and `oai_dc`. `ListSets` returns `DataCollections`.
- `ListIdentifiers&metadataPrefix=oai_dc` reports `completeListSize="10970"`, which includes ReShare and other collections.
- `ListIdentifiers&metadataPrefix=ddi&from=2026-11-01T00:00:00Z` returns records stamped 2026-11-01 and 2026-11-03, so the feed is maintained.
- `GetRecord&metadataPrefix=ddi&identifier=9323` returns 64 KB of DDI Codebook 2.5: `stdyDscr`, 140 `keyword`, `topcClas`, `restrctn`, `conditions`. There is **no `dataDscr`/`var`**, so variable-level metadata comes only from GraphQL.
- This is useful for bulk harvesting or building an offline index. For interactive search, GraphQL is better.

### 3. Data Explorer: SDMX REST (aggregate data)

The SPA at `https://dataexplorer.ukdataservice.ac.uk/` (stats.ukdataservice.ac.uk redirects to it) is SIS-CC .Stat Suite. Its page source names three NSI web services: `open.`, `census.` and `closed.data.dataexplorer.ukdataservice.ac.uk/rest` (plus `/rest/v2`).

```bash
# list dataflows
curl -H "Accept: application/vnd.sdmx.structure+json;version=1.0" \
  "https://census.data.dataexplorer.ukdataservice.ac.uk/rest/dataflow/all/all/latest"
#   → 2188 flows, e.g. ONS DF_RM002_2021 1.0 | 2021 Census RM002: Accommodation type by household size
# structure
curl -H "Accept: application/vnd.sdmx.structure+json;version=1.0" \
  "https://census.data.dataexplorer.ukdataservice.ac.uk/rest/dataflow/ONS/DF_RM002_2021/1.0?references=datastructure"
#   → dims TOP_LEVEL_GEOG, GEOG_GROUPING, GEOG_AREA, accommodation_type_5a, hh_size_2a, URESPOP, UNIT
# data (key must have all 7 positions; a 4-position key gives 422 "Not enough key values in query, expecting 7 got 4")
curl -H "Accept: application/vnd.sdmx.data+csv;labels=both" \
  "https://census.data.dataexplorer.ukdataservice.ac.uk/rest/data/ONS,DF_RM002_2021,1.0/..K04000001....?dimensionAtObservation=AllDimensions"
```
```
DATAFLOW,TOP_LEVEL_GEOG: Top-level Geography,…,TIME_PERIOD: Census Year,OBS_VALUE
ONS:DF_RM002_2021(1.0),K04000001: England and Wales,nat: England and Wales,K04000001: England and Wales,accommodation_type_5a_3: Terraced,hh_size_2a_0: 0 people in household,…,2021,334199
```
- `availableconstraint/ONS,DF_RM002_2021,1.0/all/all/GEOG_GROUPING` returns the valid codes per dimension and an `obs_count` annotation (87,420). Use it to steer the model and to estimate result size before fetching.
- On the `open.` host, `data/IMF,DF_IMF_WEO,2023.10/all?lastNObservations=1` returns CSV (HTTP 200). Note that the `NOTES` attribute can be very long, so drop it or truncate it.
- `closed.` returns 404 without auth and was not tested further.

### 4. CKAN "statistics" portal

```bash
curl "https://statistics.ukdataservice.ac.uk/api/3/action/package_search?rows=2"
# count 906; e.g. ons_2021_veterans_previously_served_person_in_the_uk_armed_forces | England and Wales Census 2021 - TS071 … | uk-ogl | ['XLSX', …]
curl "https://statistics.ukdataservice.ac.uk/api/3/action/organization_list"
# ["boundary","flow","national-records-of-scotland","office-national-statistics-national-records-scotland-northern-ireland-statistics-and-research"]
```
This is the standard CKAN Action API. The content is mostly census table XLSX files and boundary or flow files. It mostly duplicates what the census SDMX host and ONS already serve.

### 5. Existing MCP servers

- `gh search repos "uk data service" mcp` finds one: **PolicyEngine/ukds-mcp**. It is in Python (FastMCP), MIT-licensed, has 0 stars, and was last pushed 2026-10-12.
- Tools: `login` (Playwright browser flow for Shibboleth, saving cookies to `~/.config/ukds-mcp/session.json`), `search_datasets`, `get_dataset`, `list_projects`, `add_dataset_to_project` and download tools.
- It uses the same GraphQL endpoint.
- It does not cover SDMX, OAI-PMH or variables.
- No TypeScript UKDS server and no Data Explorer/SDMX MCP server for UKDS were found.

### 6. Overlap to decide before building

- The `census.` SDMX host serves the 2021 Census (ONS and NRS tables), and so does the ONS API that the other agent is covering. Decide which server owns Census 2021 so the model does not see two competing tools.
- The `open.` host (IMF, OECD, World Bank) overlaps neither ONS nor Eurostat (Eurostat has its own SDMX).

### Recommendation

**Build a small, read-only UKDS server, catalogue-first.** Recommended tools:
1. `ukds_search_studies`: query plus filters (access, kind of data, country, years, subject) and `limit`/`cursor`. Returns concise rows: id, title, years, access level, latest edition.
2. `ukds_get_study`: id plus `response_format`. Returns the abstract converted to text, the access condition in plain words, DOI, citation, datasets, documentation links, and open-file links when access is Open.
3. `ukds_search_variables`: question-level search (`Name`, `Label`, `QuestionText`, `StudyNumber`). This is the unique value that ONS and Eurostat lack.
4. Optional: `ukds_get_open_file_url` (presigned link only, with no download through the server), and an SDMX pair (`ukds_find_aggregate_tables`, `ukds_get_aggregate_data`) for the `open.` host's international macrodata. Add a census-host pair only if the ONS server is not taking Census 2021.

Skip login, projects and microdata download: Shibboleth plus EUL/Special Licence terms, which PolicyEngine already attempts. Skip OAI-PMH for the interactive server, and keep it in mind for an offline index.

Risks:
- The key is undocumented beyond the `/postman` page, and it rotates.
- There are no stated rate limits, so cache and throttle.
- The schema may change because it is a fresh relaunch, so pin queries and test them live in CI.

---

## Job B: MCP server best practice (data/statistics servers)

### Sources
- MCP spec, latest revision **2026-07-28** (`/specification/latest` redirects there): [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog), [tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools), [resources](https://modelcontextprotocol.io/specification/2026-07-28/server/resources), [pagination](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/pagination), [transports](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports), [schema](https://modelcontextprotocol.io/specification/2026-07-28/schema) (ToolAnnotations).
- TypeScript SDK: [README](https://github.com/modelcontextprotocol/typescript-sdk), [v2 docs](https://ts.sdk.modelcontextprotocol.io/v2/): [tools](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.md), [errors](https://ts.sdk.modelcontextprotocol.io/v2/servers/errors.md), [caching](https://ts.sdk.modelcontextprotocol.io/v2/clients/caching.md), [testing](https://ts.sdk.modelcontextprotocol.io/v2/testing.md), [protocol versions](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions.md), [upgrade to v2](https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2.md).
- Anthropic, [Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents).
- [MCP Inspector](https://github.com/modelcontextprotocol/inspector) (v2.17.0) and its [v1→v2 migration](https://github.com/modelcontextprotocol/inspector/blob/main/docs/v1-to-v2-migration.md).
- [MCP Registry quickstart](https://modelcontextprotocol.io/registry/quickstart).

### Platform facts to absorb first

1. **SDK package change.** `@modelcontextprotocol/sdk` is now the **v1 legacy line** (1.32.2). v2 shipped on 2026-07-27 as split packages: **`@modelcontextprotocol/server`** (2.4.0, Node ≥20) and `@modelcontextprotocol/client`, with optional `@modelcontextprotocol/node`, `express`, `hono` and `fastify` adapters. v1 gets fixes for at least six months after the v2 release (about late January 2027). Use v2 for a new build. Schemas are Standard Schema, and the docs use `import * as z from 'zod/v4'`.
2. **The spec went stateless in 2026-07-28.**
   - No `initialize` handshake and no `Mcp-Session-Id`.
   - Every request carries `_meta` (protocol version and client capabilities), and a new required `server/discover`.
   - `resultType` is on every result.
   - Sampling, Roots and Logging are deprecated (log to stderr or OpenTelemetry instead).
   - The v2 SDK serves both the "legacy" (2025) and the "modern" era from the same entry points, so older clients still work.
3. **Node version.** Inspector 2.17 declares `node: ^22.23.4 || ^24.22.1 || >=26.12.1`. Check `node -v`, because an older Node 22 patch will fail.

### Checklist

**Tool design and granularity**
- [ ] Build a few workflow-shaped tools, not one per API endpoint. Anthropic: "More tools don't always lead to better outcomes"; prefer `search_x` over `list_x`, and consolidate chained calls (for example `get_study` returns the access terms and file links together). For stats servers the core is usually **find dataset → inspect dimensions or codes → fetch a filtered slice**.
- [ ] Give each tool one distinct purpose with no overlap. Decide which server owns the 2021 Census (UKDS SDMX or ONS).
- [ ] Never return a whole dataset. Require filters (geography, time, dimension codes), and preflight size (SDMX `availableconstraint` gives `obs_count`) so the tool can refuse with guidance when a slice is too big.

**Naming**
- [ ] Namespace by service and resource: `ukds_search_studies`, `ons_get_observations`, `eurostat_search_datasets` (Anthropic; the spec notes collisions across servers and says not to rely on `serverInfo.name`). Test prefix against suffix forms in evals, because effects vary by model.
- [ ] Spec name rules: 1–128 characters, `[A-Za-z0-9_.-]`, case-sensitive, unique, no spaces.
- [ ] Name parameters unambiguously (`study_id`, not `id`; `geography_code`, not `geo`). Put formats, examples and vocabularies in `.describe()`, which is the only per-argument documentation the model sees (SDK docs).

**Descriptions**
- [ ] Write tool descriptions as if for a new hire: explain niche terms (SDMX key syntax, access tiers, FriendlyId versus DOI), relationships ("get ids from `ukds_search_studies`") and limits. Anthropic calls this one of the most effective levers.

**Annotations**
- [ ] Every tool on these servers: `annotations: { readOnlyHint: true, openWorldHint: true }` plus a `title`. `destructiveHint` and `idempotentHint` only matter when `readOnlyHint` is false, so omit them. Annotations are hints, untrusted by clients, and never change execution (spec schema; SDK tools page).

**Output: structured plus text**
- [ ] Declare `outputSchema` (zod) and return `structuredContent`. The SDK validates it at runtime and type-checks the handler. With a typed `outputSchema` you may omit `content`, and the SDK then sends the JSON as text. Spec 2026-07-28 says a tool returning structured content SHOULD also return the serialised JSON in a text block, and the SDK default (omit `content`) does exactly that. Replacing it with a concise Markdown summary saves tokens but departs from that SHOULD; decide per tool, and check in evals which the model handles better.
- [ ] For large artefacts (CSV extracts, DDI XML, JSON-LD), return a `resource_link` or embedded `resource`, not inline megabytes.

**Token efficiency**
- [ ] Use a `response_format: "concise" | "detailed"` enum. Concise gives names, labels and values with no internal ids; detailed adds ids for follow-up calls. Anthropic's Slack example used about a third of the tokens in concise mode.
- [ ] Resolve codes to labels: send `K04000001: England and Wales`, not a bare code. Drop UUIDs, `__typename` and HTML (UKDS `Abstract` is HTML). Anthropic: semantic identifiers reduce hallucination.
- [ ] Use defaults that keep responses small (`limit` 10–20), with hard caps. Claude Code caps tool responses at 25,000 tokens by default (Anthropic article), so stay well under it.
- [ ] When you truncate, say so and steer: "Showing 20 of 865; narrow with `access` or `years`, or pass `cursor`".

**Pagination (two kinds; keep them separate)**
- [ ] **Protocol pagination** (`cursor`/`nextCursor`) applies only to list methods: `tools/list`, `resources/list`, `resources/templates/list`, `prompts/list`. The cursor is opaque and the page size is server-chosen.
- [ ] **Tool-result pagination** is your own design: `limit` plus an opaque `cursor` (or `offset`) argument. Return `next_cursor` and `total` in `structuredContent` and mention them in the text. Keep cursors opaque (for example a base64 `{start,query hash}`), matching the spec's stateful-handle guidance: opaque, with bounded lifetime, and a clear error when stale.

**Errors that steer the model**
- [ ] Return API, validation and business-rule failures as `isError: true` tool results with a recovery hint ("No study 99999. Did you mean 9323? Search with `ukds_search_studies`"). Use JSON-RPC protocol errors only for malformed or unknown-tool cases, which the model may never see (spec Error Handling; SDK errors page: "Put the recovery hint in `text`").
- [ ] Zod rejections come back as `isError` automatically, so put constraints in the schema (`.int().max(50)`, enums for facet names and access levels).
- [ ] Translate upstream errors. For example SDMX 422 "expecting 7 got 4" should become "This table has 7 dimensions: TOP_LEVEL_GEOG, …; pass a code or `*` for each", and AppSync `UnauthorizedException` should tell the user to refresh `UKDS_API_KEY`.

**Caching**
- [ ] **Protocol cache hints.** Spec 2026-07-28 requires `ttlMs` and `cacheScope` on list, read and discover results. Set them through `new McpServer(info, { cacheHints: { 'tools/list': { ttlMs: 3_600_000, cacheScope: 'public' } } })`. Without them the SDK emits `ttlMs: 0` and clients never cache. Clients cap TTL at 24 h. Return `tools/list` in a deterministic order (prompt-cache hits).
- [ ] **Upstream cache** (yours). Use an in-memory LRU with TTL, optionally on disk:
  - dataflow lists and DSDs or codelists: hours to days
  - catalogue search: minutes
  - study detail: about an hour

  Respect the upstream and send an identifying `User-Agent`.

**Resources and prompts (optional)**
- [ ] Resources are application-driven (the host decides when to attach them). They suit static reference material such as codelists, a "how to build an SDMX key" guide, or a study's DDI. Use URI templates (`ukds://study/{id}/ddi`). Don't rely on resources for core flows, because many hosts are tool-first.

**Transport**
- [ ] **stdio** for local use with Claude Code or Desktop (`@modelcontextprotocol/server/stdio`). Log only to stderr: stdout is the protocol channel.
- [ ] **Streamable HTTP** (`createMcpHandler`, plus `@modelcontextprotocol/node` or a framework adapter) if you want one hosted endpoint. It is stateless now, so it suits serverless. The old HTTP+SSE transport is deprecated. Validate the Host header (the adapters do this).
- [ ] Ship both from one `createServer()` factory.

**Testing**
- [ ] Unit and integration tests: an in-process v2 `Client` wired to `createMcpHandler(...).fetch`, with no port (SDK Testing page). Snapshot `tools/list`, assert `structuredContent` shapes, and test the `isError` paths.
- [ ] Inspector: `npx @modelcontextprotocol/inspector node build/index.js` (web), or CLI `npx @modelcontextprotocol/inspector --cli node build/index.js --method tools/list` / `--method tools/call --tool-name ukds_search_studies --tool-args-json '{"query":"labour force"}'`. In v2 the CLI exits non-zero when a tool returns `isError`, which suits CI.
- [ ] Live contract tests behind an env flag (the PolicyEngine pattern) to catch upstream schema drift and key expiry.
- [ ] Evals (Anthropic): write about 10–30 realistic tasks ("What share of households in England and Wales live in flats?"), run them through Claude, read the transcripts, and tune descriptions, defaults and errors.

**Publishing**
- [ ] npm: add `"bin"` and a `#!/usr/bin/env node` shebang so `npx -y <pkg>` works. Add `"mcpName": "io.github.<user>/<server>"` to `package.json`, then `npm publish --access public`.
- [ ] MCP Registry (still in **preview**): install `mcp-publisher` (a Windows binary is offered), then `mcp-publisher init` → edit `server.json` (`$schema …/2025-12-11/server.schema.json`, `packages` with an npm entry, or `remotes` for a hosted HTTP server) → `mcp-publisher login github` (unverified subcommand form; check `mcp-publisher login --help`) → `mcp-publisher publish`. GitHub auth requires the `io.github.<user>/` namespace. There is also a GitHub Actions automation guide.
- [ ] Document data licences in the README: UKDS metadata, OGL for census, and EUL for safeguarded data that the server does not fetch.
