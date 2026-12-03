# open-stats-mcp

MCP servers that let an AI assistant answer questions with UK and European official statistics: the Office for National Statistics (ONS) and Nomis, Eurostat, and the UK Data Service catalogue.

> Unofficial. Not endorsed by or affiliated with ONS, Nomis, Eurostat or the UK Data Service.

**Work in progress.** The ONS headline-series tools work today; the rest are being built in the order below.

| Server | Tools | Status |
|---|---|---|
| ONS and Nomis | `ons_find_series`, `ons_get_series` | Working |
| | `ons_search_datasets`, `ons_describe_dataset`, `ons_query_dataset` (including the 2021 Census), `nomis_search`, `nomis_describe`, `nomis_fetch` | Next |
| Eurostat | `eurostat_search_datasets`, `eurostat_describe_dataset`, `eurostat_list_dimension_values`, `eurostat_query_data` | Planned |
| UK Data Service | `ukds_search_studies`, `ukds_get_study`, `ukds_search_variables` | Planned |

## What it does differently

Each source already has community MCP servers. These were built after reading their code, open issues and the upstream APIs; the full research is in [`docs/research/`](docs/research/) and the decisions in [`DESIGN.md`](DESIGN.md).

- **Current headline figures.** Existing ONS servers read the ONS dataset catalogue, where 39 of 52 non-census datasets have had no release since before 2025. This server reads headline series (CPIH, unemployment, GDP, earnings) by their series ID, the route that carries the latest release.
- **Finds what people ask for.** ONS search does not put the unemployment rate in its top five results for "unemployment rate", and its titles never say "inflation". A curated table of 26 headline series, checked weekly against the live API, answers common questions first, and queries are rewritten into ONS title wording.
- **Says when an answer is weak.** Partial search matches, discontinued series and rolling three-month periods are labelled in the result, so the assistant does not present them as exact.
- **Small enough to keep loaded.** The ONS server's full tool list is 3.6 KB. One existing Eurostat server's reached 82 KB.
- **Errors that name the fix.** An unknown series ID returns a message pointing at `ons_find_series`; an ONS outage says to try later rather than retry in a loop.

## Example

Asked "what is UK inflation?", the assistant calls `ons_find_series` with `"inflation"`, then `ons_get_series` with `L55O`:

```
CPIH ANNUAL RATE 00: ALL ITEMS 2015=100 (L55O, dataset MM23), unit: %, Change over 12 months
Released 2026-11-18; next release 16 December 2026. Source: https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/l55o/mm23
Showing the last 3 of 454 monthly values (also available: quarterly, yearly).

period | value
2026 AUG | 3.3
2026 SEP | 3.6
2026 OCT | 3.7
```

The same data is returned as `structuredContent` for clients that read it.

## Install

Requires Node.js 22.18 or later. Packages are not yet on npm, so build from source:

```sh
git clone https://github.com/sirk-code87/open-stats-mcp.git
cd open-stats-mcp
npm ci
npm run build
```

Add the ONS server to Claude Code:

```sh
claude mcp add open-stats-ons -- node /absolute/path/to/open-stats-mcp/packages/ons/dist/index.js
```

Other MCP hosts take the same command in their configuration:

```json
{
  "mcpServers": {
    "open-stats-ons": {
      "command": "node",
      "args": ["/absolute/path/to/open-stats-mcp/packages/ons/dist/index.js"]
    }
  }
}
```

No API key is needed for ONS or Eurostat. The UK Data Service server, when built, will read a key from `UKDS_API_KEY`.

## Development

| Command | What it does |
|---|---|
| `npm test` | Unit tests and full MCP round trips through an in-process client, over recorded upstream responses. No network. |
| `npm run test:live` | Contract tests against the real APIs; also runs weekly in CI. |
| `npm run build` | Compiles every package to `dist/`. |
| `node scripts/record-fixtures.mjs ons` | Re-records the fixtures listed in `packages/ons/test/fixtures/manifest.json`. |
| `node scripts/smoke.mjs ons '{"name":"ons_get_series","arguments":{"cdid":"L55O"}}'` | Starts the built server over stdio, as a host would, and makes live calls. |

Built on the [MCP TypeScript SDK](https://ts.sdk.modelcontextprotocol.io/v2/) v2.

## Licences

Code: MIT, see [LICENSE](LICENSE).

Data returned by the servers keeps its source's licence. ONS data is published under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/); Eurostat data under its [reuse policy](https://ec.europa.eu/eurostat/about-us/policies/copyright); UK Data Service studies under the terms of each study. Cite the source when you reuse a figure: every result includes its source URL.
