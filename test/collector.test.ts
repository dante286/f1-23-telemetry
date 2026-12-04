import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Collector, readCapture } from '../src/collector/index.ts';
import { parsePacket } from '../src/packets/parse.ts';
import { PACKET_NAMES } from '../src/packets/constants.ts';

const run = promisify(execFile);
const SESSION_UID = 7537381302989729253n;
const PLAYER = 3;

interface Fixture { packetId: number; hex: string }
const fixtures: Fixture[] = JSON.parse(readFileSync(new URL('./fixtures/packets.json', import.meta.url), 'utf8'));

/** The fixture datagrams, all moved into one session with the player in car 3. */
function datagrams(): Buffer[] {
  return fixtures.map((f) => {
    const buf = Buffer.from(f.hex, 'hex');
    buf.writeBigUInt64LE(SESSION_UID, 7);
    buf.writeUInt8(PLAYER, 27);
    return buf;
  });
}

async function sendAll(port: number, bufs: Buffer[]): Promise<void> {
  const socket = dgram.createSocket('udp4');
  for (const b of bufs) await new Promise<void>((res, rej) => socket.send(b, port, '127.0.0.1', (e) => (e ? rej(e) : res())));
  socket.close();
}

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out');
    await sleep(10);
  }
}

test('collector writes JSONL, CSV and a raw capture per session', async () => {
  const out = mkdtempSync(join(tmpdir(), 'f1t-'));
  const collector = new Collector({ port: 0, host: '127.0.0.1', record: { out, formats: ['jsonl', 'csv'] } });
  await collector.start();
  const bufs = datagrams();
  const wrongFormat = Buffer.from(bufs[0]);
  wrongFormat.writeUInt16LE(2022, 0);
  await sendAll(collector.listener.boundPort, [...bufs, wrongFormat]);
  await waitFor(() => collector.stats.datagrams === bufs.length + 1);
  await collector.stop();

  assert.equal(collector.stats.packets, bufs.length);
  assert.equal(collector.stats.invalid, 1);

  const [folder] = readdirSync(out);
  assert.match(folder, new RegExp(`_${SESSION_UID}$`));
  const dir = join(out, folder);

  // One JSONL line per packet, equal to the parsed packet plus receivedAt.
  for (const [id, name] of Object.entries(PACKET_NAMES)) {
    const expected = bufs.filter((b) => b.readUInt8(6) === Number(id));
    const lines = readFileSync(join(dir, `${name}.jsonl`), 'utf8').trim().split('\n');
    assert.equal(lines.length, expected.length, name);
    const { receivedAt, ...packet } = JSON.parse(lines[0]);
    assert.equal(typeof receivedAt, 'number');
    assert.deepEqual(packet, JSON.parse(JSON.stringify(parsePacket(expected[0]))), name);
  }

  // CSV: one row per car, wheel arrays split into four columns.
  const csv = readFileSync(join(dir, 'car_telemetry.csv'), 'utf8').trim().split('\n');
  assert.equal(csv.length, 1 + 22);
  const columns = csv[0].split(',');
  for (const c of ['sessionUID', 'carIndex', 'isPlayer', 'speed', 'brakesTemperature_RL', 'tyresPressure_FR']) {
    assert.ok(columns.includes(c), `missing column ${c}`);
  }
  const playerRow = csv[1 + PLAYER].split(',');
  assert.equal(playerRow[columns.indexOf('isPlayer')], '1');
  assert.equal(playerRow[columns.indexOf('sessionUID')], String(SESSION_UID));

  // Events: one row per event, details as JSON.
  const events = readFileSync(join(dir, 'event.csv'), 'utf8').trim().split('\n');
  assert.equal(events.length, 1 + bufs.filter((b) => b.readUInt8(6) === 3).length);

  // Session info names the player.
  const info = JSON.parse(readFileSync(join(dir, 'session-info.json'), 'utf8'));
  assert.equal(info.sessionUID, String(SESSION_UID));
  assert.equal(info.playerCarIndex, PLAYER);
  assert.equal(info.packets.car_telemetry, 1);

  // The raw capture keeps every datagram byte for byte, the ignored one included.
  const raw = [];
  for await (const r of readCapture(join(dir, 'raw.f1cap'))) raw.push(r.raw);
  assert.equal(raw.length, bufs.length + 1);
  assert.ok(raw[0].equals(bufs[0]));
});

test('CSV --player-only keeps only the player car', async () => {
  const out = mkdtempSync(join(tmpdir(), 'f1t-'));
  const collector = new Collector({ port: 0, host: '127.0.0.1', record: { out, formats: ['csv'], playerOnly: true, raw: false } });
  await collector.start();
  const bufs = datagrams();
  await sendAll(collector.listener.boundPort, bufs);
  await waitFor(() => collector.stats.packets === bufs.length);
  await collector.stop();
  const dir = join(out, readdirSync(out)[0]);
  const csv = readFileSync(join(dir, 'car_telemetry.csv'), 'utf8').trim().split('\n');
  assert.equal(csv.length, 2);
  assert.ok(!readdirSync(dir).includes('raw.f1cap'));
});

test('options passed as undefined keep their defaults, and --packets filters files', async () => {
  const out = mkdtempSync(join(tmpdir(), 'f1t-'));
  const collector = new Collector({
    port: 0, host: '127.0.0.1',
    record: { out, formats: undefined, packetIds: undefined, playerOnly: undefined, raw: undefined },
  });
  await collector.start();
  const bufs = datagrams();
  await sendAll(collector.listener.boundPort, bufs);
  await waitFor(() => collector.stats.packets === bufs.length);
  await collector.stop();
  const files = readdirSync(join(out, readdirSync(out)[0]));
  assert.ok(files.includes('car_telemetry.jsonl') && files.includes('raw.f1cap'));

  const out2 = mkdtempSync(join(tmpdir(), 'f1t-'));
  const only = new Collector({ port: 0, host: '127.0.0.1', record: { out: out2, packetIds: new Set([6]), raw: false } });
  await only.start();
  await sendAll(only.listener.boundPort, bufs);
  await waitFor(() => only.stats.packets === bufs.length);
  await only.stop();
  assert.deepEqual(readdirSync(join(out2, readdirSync(out2)[0])).sort(), ['car_telemetry.jsonl', 'session-info.json']);
});

test('replay sends a capture back to a collector', async () => {
  // Record once…
  const first = mkdtempSync(join(tmpdir(), 'f1t-'));
  const a = new Collector({ port: 0, host: '127.0.0.1', record: { out: first, formats: [] } });
  await a.start();
  const bufs = datagrams();
  await sendAll(a.listener.boundPort, bufs);
  await waitFor(() => a.stats.packets === bufs.length);
  await a.stop();
  const capture = join(first, readdirSync(first)[0], 'raw.f1cap');

  // …then replay it into a second collector.
  const b = new Collector({ port: 0, host: '127.0.0.1' });
  await b.start();
  const script = new URL('../src/cli/replay.ts', import.meta.url).pathname;
  const { stdout } = await run(process.execPath, [script, capture, '--port', String(b.listener.boundPort), '--speed', '0']);
  await waitFor(() => b.stats.packets === bufs.length);
  await b.stop();
  assert.match(stdout, new RegExp(`Sent ${bufs.length} datagrams`));
  assert.deepEqual(b.stats.byType, a.stats.byType);
});
