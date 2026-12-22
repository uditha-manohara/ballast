// Start the Ballast Load Lab demo.
// Usage: npm run demo

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');
const resultsFile = path.join(root, 'results', 'results.json');

if (!fs.existsSync(resultsFile)) {
  console.error('Missing results/results.json. Run "npm run experiments" first.');
  process.exit(1);
}

// Use DEMO_PORT (default 4350) so a host-level PORT variable does not move the demo.
const port = Number(process.env.DEMO_PORT || 4350);
const server = startServer({ port });
process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
