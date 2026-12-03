#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { createOnsServerFactory, VERSION } from './server.ts';

const handle = serveStdio(createOnsServerFactory());
console.error(`open-stats-ons ${VERSION} listening on stdio`);
process.on('SIGINT', () => void handle.close());
