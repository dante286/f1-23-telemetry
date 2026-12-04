#!/usr/bin/env node
/**
 * f1t-simulate: send a fake race over UDP, for working on the Pit Wall
 * without the game. Run `npm run simulate -- --help` for options.
 */
import dgram from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { RaceSimulator } from '../sim/race.ts';

const HELP = `Usage: npm run simulate -- [options]

Sends a made-up race at Silverstone to a UDP port, as F1 23 would.

Options
      --host <addr>   Where to send (default 127.0.0.1)
  -p, --port <n>      UDP port (default 20777)
  -l, --laps <n>      Race length (default 5)
  -c, --cars <n>      Cars on track, 2–22 (default 20)
  -r, --rate <hz>     Send rate for the high-rate packets (default 60)
  -s, --speed <x>     Time multiplier: 1 is real time (default 1)
      --seed <n>      Random seed (default 23)
      --loop          Start a new race when one ends
  -h, --help          Show this help`;

const { values: args } = parseArgs({
  options: {
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', short: 'p', default: '20777' },
    laps: { type: 'string', short: 'l', default: '5' },
    cars: { type: 'string', short: 'c', default: '20' },
    rate: { type: 'string', short: 'r', default: '60' },
    speed: { type: 'string', short: 's', default: '1' },
    seed: { type: 'string', default: '23' },
    loop: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const port = Number(args.port);
const speed = Number(args.speed);
const socket = dgram.createSocket('udp4');
let stop = false;
process.on('SIGINT', () => { stop = true; });

let seed = Number(args.seed);
do {
  // A fresh session UID for every race, as the game does, so a restart is a new session.
  const sessionUID = randomBytes(8).readBigUInt64LE() >> 1n;
  const race = new RaceSimulator({ laps: Number(args.laps), cars: Number(args.cars), rate: Number(args.rate), seed: seed++, sessionUID });
  console.log(`Race ${race.sessionUID}: ${race.laps} laps at Silverstone → ${args.host}:${port} at ${speed}x. Ctrl+C to stop.`);
  const t0 = performance.now();
  while (!race.finished && !stop) {
    for (const buf of race.next()) socket.send(buf, port, args.host);
    const due = (race.time * 1000) / speed - (performance.now() - t0);
    if (due > 1) await sleep(due);
    if (race.frame % (race.rate * 10) === 0) console.log(`  ${Math.round(race.time)} s`);
  }
  for (const buf of race.next()) socket.send(buf, port, args.host);
  console.log(stop ? 'Stopped.' : 'Chequered flag.');
} while (args.loop && !stop);

await sleep(50);
socket.close();
