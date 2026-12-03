#!/usr/bin/env node
// Records live API responses as test fixtures, so tests replay real upstream
// behaviour without touching the network.
//   node scripts/record-fixtures.mjs <package>     e.g. ons
// Each package lists what to record in test/fixtures/manifest.json:
//   { "name": "l55o-search", "url": "https://..." }
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const pkg = process.argv[2];
if (!pkg) throw new Error('usage: record-fixtures.mjs <package>');
const dir = fileURLToPath(new URL(`../packages/${pkg}/test/fixtures/`, import.meta.url));
const manifest = JSON.parse(await readFile(`${dir}manifest.json`, 'utf8'));

for (const { name, url } of manifest) {
  const response = await fetch(url, { headers: { 'User-Agent': 'open-stats-mcp-fixture-recorder/0.1', Accept: 'application/json' } });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  await writeFile(`${dir}${name}.json`, JSON.stringify({ url, status: response.status, recorded: new Date().toISOString().slice(0, 10), body }) + '\n');
  console.log(response.status, name, text.length);
  await new Promise((r) => setTimeout(r, 300));
}
