import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { setTimeout as sleep } from 'node:timers/promises';
import { parsePacket } from '../src/packets/parse.ts';
import { encodeCarTelemetry, encodeLapData } from '../src/sim/encode.ts';
import { RaceSimulator } from '../src/sim/race.ts';
import { LiveModel, driverCode } from '../src/pitwall/live-model.ts';
import { PitWallServer } from '../src/pitwall/server.ts';
import { Collector } from '../src/collector/index.ts';
import type { CollectorStatus, HelloMessage, LiveSnapshot } from '../src/pitwall/protocol.ts';

const STATUS: CollectorStatus = { state: 'live', udpPort: 20777, packetsPerSecond: 0, recording: null, ignored: 0, ignoredReason: null };

function runRace(model: LiveModel, race: RaceSimulator, until: (r: RaceSimulator) => boolean) {
  while (!race.finished && !until(race)) for (const b of race.next()) model.ingest(parsePacket(b));
}

test('live model follows a race: player, tower, sectors, trace and reference lap', () => {
  const model = new LiveModel();
  const race = new RaceSimulator({ laps: 3, cars: 12, rate: 20, seed: 4 });

  // Mid lap 1: a player, a full running order, a trace, no reference yet.
  runRace(model, race, (r) => r.time > 50);
  let snap = model.snapshot(STATUS);
  assert.ok(snap.session && snap.player);
  assert.equal(snap.session.track, 'Silverstone');
  assert.equal(snap.session.sessionType, 'Race');
  assert.equal(snap.player.name, 'Player');
  assert.equal(snap.player.lap, 1);
  assert.equal(snap.tower.length, 12);
  assert.deepEqual(snap.tower.map((r) => r.position), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(snap.tower.filter((r) => r.isPlayer).length, 1);
  assert.equal(snap.tower[0].gapMs, null);
  assert.ok(model.tracePointCount() > 300);
  assert.equal(model.reference(), null);
  assert.equal(snap.player.deltaMs, null);
  assert.notEqual(snap.player.sectors[0].state, 'pending'); // past sector 1 at 50 s

  // Mid lap 2: lap 1 is the reference, and the delta against it is small.
  runRace(model, race, (r) => r.time > 150);
  snap = model.snapshot(STATUS);
  assert.equal(snap.player!.lap, 2);
  const ref = model.reference();
  assert.ok(ref);
  assert.equal(ref.lap, 1);
  assert.ok(ref.lapMs > 80_000 && ref.lapMs < 120_000);
  assert.ok(ref.points.length > 600); // ~4 m per frame at 20 Hz and top speed
  assert.ok(snap.player!.deltaMs !== null && Math.abs(snap.player!.deltaMs) < 3000, `delta ${snap.player!.deltaMs}`);
  assert.ok(snap.player!.lastLapMs! > 80_000);
  assert.ok(snap.bestLapMs! > 80_000);
  assert.ok(snap.player!.lastSectors.every((s) => s.ms !== null && s.state !== 'pending'));
  assert.ok(snap.tower.some((r) => r.lastState === 'best'));
});

test('a flashback trims the trace; a new session resets everything', () => {
  const model = new LiveModel();
  const h = { sessionUID: '1', playerCarIndex: 0, sessionTime: 0, frameIdentifier: 0 };
  const lap = (d: number, t: number) => parsePacket(encodeLapData(h, [{ currentLapNum: 2, lapDistance: d, currentLapTimeInMS: t, carPosition: 1, resultStatus: 2 }]));
  const tel = parsePacket(encodeCarTelemetry(h, [{ speed: 200, throttle: 1, gear: 6, engineRPM: 11000 }]));
  for (let d = 0; d <= 1000; d += 10) {
    model.ingest(lap(d, d * 20));
    model.ingest(tel);
  }
  const count = model.tracePointCount();
  const rev = model.traceRev;
  assert.ok(count >= 100);
  model.ingest(lap(400, 8000)); // flashback to 400 m
  model.ingest(tel);
  assert.ok(model.traceRev > rev);
  assert.ok(model.trace().points.every((p) => p[0] <= 400));
  assert.ok(model.tracePointCount() < count);

  model.ingest(parsePacket(encodeLapData({ ...h, sessionUID: '2' }, [{ currentLapNum: 1, carPosition: 1, resultStatus: 2 }])));
  assert.equal(model.sessionUID, '2');
  assert.equal(model.tracePointCount(), 0);
  assert.equal(model.snapshot(STATUS).session, null);
});

test('driver codes', () => {
  assert.equal(driverCode('Max Verstappen'), 'VER');
  assert.equal(driverCode('Player'), 'PLA');
  assert.equal(driverCode('Nico Hülkenberg'), 'HUL');
  assert.equal(driverCode(''), '???');
});

/** Reads Server-Sent Events from a fetch response body. */
async function* events(res: Response): AsyncGenerator<{ event: string; data: string }> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let i;
    while ((i = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (event && data) yield { event, data };
    }
  }
}

test('server streams hello, snapshots and the trace over SSE', async () => {
  const collector = new Collector({ port: 0, host: '127.0.0.1' });
  await collector.start();
  const server = new PitWallServer({ collector, httpPort: 0, serveApp: false, rate: 30 });
  await server.start();
  const controller = new AbortController();
  try {
    const res = await fetch(`${server.url}/api/live`, { signal: controller.signal });
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    const stream = events(res);

    const first = await stream.next();
    assert.equal(first.value!.event, 'hello');
    const hello: HelloMessage = JSON.parse(first.value!.data);
    assert.equal(hello.snapshot.player, null);
    assert.equal(hello.snapshot.status.state, 'waiting');

    // Drive 30 s of a race into the collector over UDP.
    const race = new RaceSimulator({ cars: 6, rate: 20, seed: 9 });
    const socket = dgram.createSocket('udp4');
    for (let f = 0; f < 600; f++) {
      for (const b of race.next()) socket.send(b, collector.listener.boundPort, '127.0.0.1');
      if (f % 50 === 0) await sleep(5);
    }

    let snapshot: LiveSnapshot | null = null;
    let tracePoints = 0;
    const deadline = Date.now() + 5000;
    for await (const e of stream) {
      if (e.event === 'snapshot') snapshot = JSON.parse(e.data);
      if (e.event === 'trace') tracePoints += JSON.parse(e.data).points.length;
      if (snapshot?.player && snapshot.tower.length === 6 && tracePoints > 50) break;
      if (Date.now() > deadline) break;
    }
    socket.close();
    assert.ok(snapshot?.player, 'snapshot with a player');
    assert.equal(snapshot.status.state, 'live');
    assert.equal(snapshot.tower.length, 6);
    assert.ok(tracePoints > 50, `trace points ${tracePoints}`);

    const status = (await (await fetch(`${server.url}/api/status`)).json()) as { stats: { packets: number } };
    assert.ok(status.stats.packets > 0);
    assert.equal((await fetch(`${server.url}/`)).status, 404);
  } finally {
    controller.abort();
    await server.stop();
    await collector.stop();
  }
});
