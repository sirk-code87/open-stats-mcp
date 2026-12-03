// Live contract test: every curated headline series still exists in its
// dataset and is still being updated. Run with `npm run test:live`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HttpClient } from '@open-stats-mcp/core';

import { SERIES_ALIASES } from '../src/aliases.ts';
import { OnsClient } from '../src/ons-client.ts';

// Runs under `npm run test:live` (or LIVE=1); skipped in the default `npm test`.
const live = process.env.npm_lifecycle_event === 'test:live' || process.env.LIVE === '1';
const client = new OnsClient(new HttpClient({ userAgent: 'open-stats-mcp-live-test/0.1', ratePerSecond: 2 }));

describe('curated ONS series (live)', { skip: !live && 'run with npm run test:live' }, () => {
  for (const alias of SERIES_ALIASES) {
    it(`${alias.cdid} is current in ${alias.dataset}`, async () => {
      const items = await client.seriesByCdid(alias.cdid);
      const hit = items.find((i) => i.dataset_id?.toUpperCase() === alias.dataset);
      assert.ok(hit, `${alias.cdid} not found in ${alias.dataset}; found in ${items.map((i) => i.dataset_id).join(', ') || 'nothing'}`);
      const ageDays = (Date.now() - Date.parse(hit.release_date)) / 86_400_000;
      assert.ok(ageDays < 120, `${alias.cdid}/${alias.dataset} last released ${hit.release_date.slice(0, 10)}`);
    });
  }
});
