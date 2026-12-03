# Design

Three MCP servers for UK and European official statistics, built after studying the servers that already exist for each source. Research notes, with every verified request, are in `docs/research/`.

## Decisions

| Decision | Choice | Reason |
|---|---|---|
| Packaging | One repo, npm workspaces: `core`, `ons`, `eurostat`, `ukds` | Shared plumbing written once; each server keeps a short tool list, so a user loads only the sources they need. |
| SDK | `@modelcontextprotocol/server` 2.4.0 (v2), `zod/v4` | v1 (`@modelcontextprotocol/sdk`) is in maintenance until early 2027. v2 was verified on Node 22.20 with an in-process client before any code was written. |
| Nomis | Inside the ONS server, as `nomis_*` tools | People ask "unemployment in Bristol" without knowing which service holds it; both use GSS geography codes; one server can label the ONS/Nomis definition gap (16+ three-month rate vs 16-64 annual rate). |
| 2021 Census | ONS server owns it | ONS is the primary source. The UKDS census SDMX host duplicates it, and two tools for the same data make the model guess. |
| UKDS API key | `UKDS_API_KEY` environment variable only | UKDS invites developers to its GraphQL API but publishes no third-party terms; reading the key out of its website bundle would look like scraping a credential in a public repo. |
| Eurostat large requests | Refuse with "narrow X", no async polling | The async ticket route could not be reproduced end to end; the leading server reversed its own decision on it twice. |
| Tool budget | At most 8 tools per server, short descriptions | The leading Eurostat server's `tools/list` reached 82 KB, 64 KB of it description text. The ONS server's is 3.6 KB. |

## Lessons taken from existing servers

Each becomes a regression test on recorded responses (`packages/*/test/fixtures`).

**ONS**
- Headline series come from the CDID route (`/v1/search?cdids=` then `/v1/data?uri=`). The dataset catalogue that other servers use is stale for them: 39 of 52 non-census datasets have no release since before 2025.
- Free-text search ranks headline series badly ("unemployment rate" does not return MGSX in its top five), so a curated table answers common questions first. A live test checks every entry is still current.
- ONS titles never say "inflation"; queries are rewritten into title vocabulary ("food inflation" becomes "food cpi annual rate" and finds D7GK).
- L55O is the CPIH annual rate and D7G7 the CPI annual rate. One published server swaps them.
- Sort by period before truncating, so the newest values are never the ones dropped.
- Labour market values cover rolling three-month windows: quote the label ("2026 JUL-SEP"), not the middle month in `date`.
- A CDID can appear in several datasets, some discontinued (ABMI is in five; PGDP stopped in 2018): use the newest release and list the rest.

**Nomis** (to build)
- Anonymous requests stop at 25,000 cells with HTTP 200: compare rows against `RECORD_COUNT` and warn.
- GSS codes work directly as geography ids. `NM_162_1` is the claimant count; `NM_1_1` is Jobseeker's Allowance only.
- A search with no matches returns `keyfamilies: null`, not an empty list.

**Eurostat** (to build)
- Unknown filter values return HTTP 200 with an empty dimension: validate codes first, and map GR to EL and GB to UK.
- Read structure from `dataflow` plus `contentconstraint`, never from a data request with `lastTimePeriod=1` (HTTP 413 on large datasets, and only the latest period).
- Show the status flag (provisional, estimated, confidential) on every value.

## Shared core

- `HttpClient`: identifying User-Agent with no personal details, token-bucket rate limit, timeouts, retries on 429/502-504 that honour `Retry-After` up to 10 s and report longer waits.
- `TtlCache`: in-flight de-duplication; TTL can depend on the value (series data is cached until its next scheduled release, between 10 minutes and a day).
- `guarded()` turns known failures into `isError` results with a hint naming the fix.
- Every result carries the same data as compact text (pipe tables) and as `structuredContent`. The v2 SDK sends empty `content` when a tool omits it, so both are always set.

## Testing

- `npm test`: unit tests plus full MCP round trips through an in-process v2 client, over recorded upstream responses. `fixtureFetch` fails on any URL without a fixture, so tests never reach the network.
- `npm run test:live`: contract tests against the real APIs.
- `scripts/record-fixtures.mjs <package>` re-records fixtures from `test/fixtures/manifest.json`.
- `scripts/smoke.mjs <package> '<call json>'...` spawns a built server over stdio, as a host would, and makes live calls.

## Companion skill

Per-server knowledge lives in tool descriptions and server instructions, which every host reads. Cross-source knowledge does not fit there: which source answers which question, definition traps (CPI vs CPIH, ONS vs Nomis unemployment, seasonal adjustment, revisions), and how to report a figure. That goes in a skill, written after all three servers work, and sized by evals: 15-20 realistic questions run without the skill, then a skill that fixes only the failures seen, then a re-run. No subagent unless evals show multi-source questions flooding the main context.

## Merge flow

- `main` is protected: CI (build and recorded-fixture tests on Node 22 and 24) must pass.
- Each server or major feature goes through its own branch and pull request; small fixes go straight to `main`.
- Live contract tests run weekly and on demand (`.github/workflows/live.yml`).

## Status

- Done: `core`; ONS `ons_find_series`, `ons_get_series`.
- Next: ONS datasets and census (`ons_search_datasets`, `ons_describe_dataset`, `ons_query_dataset`), Nomis (`nomis_search`, `nomis_describe`, `nomis_fetch`), then Eurostat (`eurostat_search_datasets`, `eurostat_describe_dataset`, `eurostat_list_dimension_values`, `eurostat_query_data`), then UKDS (`ukds_search_studies`, `ukds_get_study`, `ukds_search_variables`).
