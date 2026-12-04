#!/usr/bin/env node
/**
 * f1t-replay: send a recorded raw.f1cap back over UDP with its original
 * timing, so the collector and pit wall can be developed without the game.
 */
import dgram from 'node:dgram';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { readCapture } from '../collector/capture.ts';

const HELP = `Usage: npm run replay -- <capture.f1cap> [options]

Sends a recorded capture to a UDP port as if the game were running.

Options
      --host <addr>   Where to send (default 127.0.0.1)
  -p, --port <n>      UDP port (default 20777)
  -s, --speed <x>     Playback speed: 1 is real time, 4 is four times faster,
                      0 sends as fast as possible (default 1)
      --loop          Start again at the end
  -h, --help          Show this help`;

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', short: 'p', default: '20777' },
    speed: { type: 'string', short: 's', default: '1' },
    loop: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (args.help || positionals.length !== 1) {
  console.log(HELP);
  process.exit(args.help ? 0 : 2);
}

const file = positionals[0];
const port = Number(args.port);
const speed = Number(args.speed);
if (!Number.isFinite(speed) || speed < 0) {
  console.error(`--speed must be 0 or more, got ${args.speed}`);
  process.exit(2);
}

const socket = dgram.createSocket('udp4');
const send = (raw: Buffer) => new Promise<void>((res, rej) => socket.send(raw, port, args.host, (e) => (e ? rej(e) : res())));

let stop = false;
process.on('SIGINT', () => { stop = true; });

console.log(`Replaying ${file} to ${args.host}:${port}${speed === 0 ? ' as fast as possible' : ` at ${speed}x`}. Ctrl+C to stop.`);
do {
  let sent = 0;
  let first: number | null = null;
  const t0 = performance.now();
  for await (const { raw, receivedAt } of readCapture(file)) {
    if (stop) break;
    first ??= receivedAt;
    if (speed > 0) {
      const due = (receivedAt - first) / speed - (performance.now() - t0);
      if (due > 1) await sleep(due);
    } else if (sent % 200 === 0) {
      await sleep(0); // let the receiver keep up
    }
    await send(raw);
    sent++;
  }
  console.log(`Sent ${sent} datagrams.`);
} while (args.loop && !stop);

socket.close();
