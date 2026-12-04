#!/usr/bin/env node
/**
 * f1t-collect: listen for F1 23 UDP telemetry and write it to disk.
 * Run `npm run collect -- --help` for options.
 */
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { Collector } from '../collector/index.ts';
import type { OutputFormat } from '../collector/recorder.ts';
import { PACKET_IDS_BY_NAME, PACKET_NAMES, TRACKS } from '../packets/constants.ts';

const HELP = `Usage: npm run collect -- [options]

Listens for F1 23 UDP telemetry and writes each game session to its own folder.

Options
  -p, --port <n>         UDP port to listen on (default 20777)
      --host <addr>      Interface to bind (default 0.0.0.0, every interface)
  -o, --out <dir>        Output folder (default ./data)
  -f, --format <list>    jsonl, csv, or jsonl,csv (default jsonl)
      --packets <list>   Only write these packet types as JSONL/CSV, e.g.
                         car_telemetry,lap_data,session (default: all)
      --player-only      CSV: only the player's car rows
      --no-raw           Don't keep the raw .f1cap capture
      --no-files         Listen and show stats without writing anything
  -q, --quiet            Only print errors and the final summary
  -h, --help             Show this help

Packet types
  ${Object.values(PACKET_NAMES).join(', ')}

In F1 23: Settings > Telemetry Settings > UDP Telemetry On, UDP Format 2023,
UDP Port matching --port, and UDP IP Address set to this computer's address
(127.0.0.1 if the game runs on this computer).`;

function fail(message: string): never {
  console.error(`${message}\nRun with --help for options.`);
  process.exit(2);
}

const { values: args } = parseArgs({
  allowNegative: true,
  options: {
    port: { type: 'string', short: 'p', default: '20777' },
    host: { type: 'string', default: '0.0.0.0' },
    out: { type: 'string', short: 'o', default: './data' },
    format: { type: 'string', short: 'f', default: 'jsonl' },
    packets: { type: 'string' },
    'player-only': { type: 'boolean', default: false },
    raw: { type: 'boolean', default: true },
    files: { type: 'boolean', default: true },
    quiet: { type: 'boolean', short: 'q', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const port = Number(args.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`--port must be 0–65535, got ${args.port}`);

const formats = args.format.split(',').map((f) => f.trim()) as OutputFormat[];
for (const f of formats) if (f !== 'jsonl' && f !== 'csv') fail(`--format must be jsonl, csv or both, got ${f}`);

let packetIds: Set<number> | undefined;
if (args.packets) {
  packetIds = new Set();
  for (const name of args.packets.split(',').map((s) => s.trim())) {
    const id = PACKET_IDS_BY_NAME[name];
    if (id === undefined) fail(`Unknown packet type "${name}"`);
    packetIds.add(id);
  }
}

const out = resolve(args.out);
const collector = new Collector({
  port,
  host: args.host,
  record: args.files ? { out, formats, packetIds, playerOnly: args['player-only'], raw: args.raw } : undefined,
});

// ---------------------------------------------------------------- status line

const tty = process.stdout.isTTY && !args.quiet;
let current: { uid: string; lap?: number } | null = null;
let warnedFormat = false;

collector.listener.on('packet', (p) => {
  if (current?.uid !== p.header.sessionUID) {
    current = { uid: p.header.sessionUID };
    if (!args.quiet) {
      const folder = collector.recorder?.folderFor(p.header.sessionUID);
      log(`New session ${p.header.sessionUID}${folder ? ` → ${folder}` : ''}`);
    }
  }
  if ('lapData' in p) current.lap = p.lapData[p.header.playerCarIndex]?.currentLapNum;
});

collector.listener.on('invalid', (err) => {
  if (!warnedFormat && /UDP Format/.test(err.message)) {
    warnedFormat = true;
    log(`Ignoring packets: ${err.message}`);
  }
});

collector.listener.on('error', (err) => log(`Socket error: ${err.message}`));

function log(line: string): void {
  if (tty) process.stdout.write('\r\x1b[2K');
  console.log(line);
}

let lastCount = 0;
let lastTick = Date.now();
function status(): string {
  const now = Date.now();
  const rate = Math.round(((collector.stats.packets - lastCount) * 1000) / Math.max(1, now - lastTick));
  lastCount = collector.stats.packets;
  lastTick = now;
  const since = collector.stats.lastPacketAt ? now - collector.stats.lastPacketAt : Infinity;
  const state = since < 2000 ? (collector.recorder ? '● Recording' : '● Live') : '○ Waiting';
  const parts = [state, `UDP ${collector.listener.host}:${collector.listener.boundPort}`, `${rate} pkt/s`];
  const info = current && collector.recorder?.sessions.find((s) => s.sessionUID === current!.uid);
  if (info?.track) parts.push(`${info.track} · ${info.sessionType}`);
  if (current?.lap) parts.push(`lap ${current.lap}`);
  parts.push(`${collector.stats.packets} packets`);
  if (collector.stats.invalid) parts.push(`${collector.stats.invalid} ignored`);
  return parts.join('  ');
}

// ---------------------------------------------------------------- run

try {
  await collector.start();
} catch (err) {
  const e = err as NodeJS.ErrnoException;
  if (e.code === 'EADDRINUSE') fail(`UDP port ${port} is already in use. Is another collector or telemetry app running?`);
  throw err;
}

if (!args.quiet) {
  console.log(`Listening on UDP ${collector.listener.host}:${collector.listener.boundPort}`);
  console.log(collector.recorder ? `Writing ${formats.join(' + ')}${args.raw ? ' + raw capture' : ''} to ${out}` : 'Not writing files (--no-files)');
  console.log('Start a session in F1 23 to begin. Ctrl+C to stop.');
}

const timer = setInterval(() => {
  if (tty) process.stdout.write('\r\x1b[2K' + status());
  else if (!args.quiet && collector.stats.packets !== lastCount) console.log(status());
}, tty ? 500 : 10_000);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  if (tty) process.stdout.write('\r\x1b[2K');
  console.log('Box, box. Closing files…');
  await collector.stop();
  const sessions = collector.recorder?.sessions ?? [];
  if (sessions.length === 0) {
    console.log(`No sessions recorded. ${collector.stats.datagrams} datagrams received.`);
  } else {
    for (const s of sessions) {
      const total = Object.values(s.packets).reduce((a, b) => a + b, 0);
      const where = [s.track ?? (s.trackId != null ? TRACKS[s.trackId] : null), s.sessionType ?? null].filter(Boolean).join(' · ');
      console.log(`  ${s.sessionUID}  ${where || 'session'}  ${total} packets  ${resolve(out, s.folder)}`);
    }
  }
  if (collector.stats.lastInvalidReason) console.log(`Ignored ${collector.stats.invalid} datagrams: ${collector.stats.lastInvalidReason}`);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

