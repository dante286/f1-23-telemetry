#!/usr/bin/env node
/**
 * f1t-pitwall: collector + live web view in one process.
 * Run `npm run pitwall -- --help` for options.
 */
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { Collector } from '../collector/index.ts';
import type { OutputFormat } from '../collector/recorder.ts';
import { PitWallServer } from '../pitwall/server.ts';

const HELP = `Usage: npm run pitwall -- [options]

Listens for F1 23 telemetry and shows it live in the browser. Every session is
also recorded (a raw .f1cap capture by default) so it can be replayed later.

Options
  -p, --port <n>         UDP port the game sends to (default 20777)
      --udp-host <addr>  Interface for UDP (default 0.0.0.0)
      --http-port <n>    Web port (default 8023)
      --host <addr>      Web interface (default 127.0.0.1; 0.0.0.0 to view
                         from a tablet or another computer on your network)
  -o, --out <dir>        Recording folder (default ./data)
  -f, --format <list>    Also write jsonl and/or csv while recording
      --no-raw           Don't keep the raw capture
      --no-files         Don't record anything
      --dev              Serve the app with Vite's hot reload (for development)
  -h, --help             Show this help`;

const { values: args } = parseArgs({
  allowNegative: true,
  options: {
    port: { type: 'string', short: 'p', default: '20777' },
    'udp-host': { type: 'string', default: '0.0.0.0' },
    'http-port': { type: 'string', default: '8023' },
    host: { type: 'string', default: '127.0.0.1' },
    out: { type: 'string', short: 'o', default: './data' },
    format: { type: 'string', short: 'f', default: '' },
    raw: { type: 'boolean', default: true },
    files: { type: 'boolean', default: true },
    dev: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const formats = args.format ? (args.format.split(',').map((f) => f.trim()) as OutputFormat[]) : [];
for (const f of formats) if (f !== 'jsonl' && f !== 'csv') fail(`--format must be jsonl, csv or both, got ${f}`);
const recording = args.files && (args.raw || formats.length > 0);

const collector = new Collector({
  port: Number(args.port),
  host: args['udp-host'],
  record: recording ? { out: resolve(args.out), formats, raw: args.raw } : undefined,
});
const server = new PitWallServer({ collector, httpPort: Number(args['http-port']), httpHost: args.host, dev: args.dev });

try {
  await collector.start();
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') fail(`UDP port ${args.port} is already in use. Is the collector already running?`);
  throw err;
}
try {
  await server.start();
} catch (err) {
  await collector.stop();
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') fail(`Web port ${args['http-port']} is already in use. Try --http-port.`);
  fail((err as Error).message);
}

console.log(`Pit Wall: ${server.url}`);
console.log(`Listening for F1 23 on UDP ${collector.listener.host}:${collector.listener.boundPort}`);
console.log(recording ? `Recording ${[args.raw ? 'raw capture' : '', ...formats].filter(Boolean).join(' + ')} to ${resolve(args.out)}` : 'Not recording.');
console.log('Ctrl+C to stop.');

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log('Box, box. Closing…');
  await server.stop();
  await collector.stop();
  for (const s of collector.recorder?.sessions ?? []) {
    const total = Object.values(s.packets).reduce((a, b) => a + b, 0);
    console.log(`  ${[s.track, s.sessionType].filter(Boolean).join(' · ') || s.sessionUID}  ${total} packets  ${resolve(args.out, s.folder)}`);
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
