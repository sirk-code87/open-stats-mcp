#!/usr/bin/env node
// Spawns a built server over stdio, as an MCP host would, and makes live calls.
//   node scripts/smoke.mjs ons '{"name":"ons_get_series","arguments":{"cdid":"L55O","last_n":3}}' ...
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';

const [pkg, ...calls] = process.argv.slice(2);
const entry = fileURLToPath(new URL(`../packages/${pkg}/dist/index.js`, import.meta.url));
const client = new Client({ name: 'smoke', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], stderr: 'inherit' }));
const { tools } = await client.listTools();
console.log(`tools: ${tools.map((t) => t.name).join(', ')}`);
console.log(`tools/list size: ${JSON.stringify(tools).length} bytes`);
for (const raw of calls) {
  const call = JSON.parse(raw);
  const started = Date.now();
  const result = await client.callTool(call);
  console.log(`\n=== ${call.name} ${JSON.stringify(call.arguments)} (${Date.now() - started} ms)${result.isError ? ' ERROR' : ''}`);
  for (const block of result.content) if (block.type === 'text') console.log(block.text);
}
await client.close();
