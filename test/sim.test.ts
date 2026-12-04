import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePacket, type Packet } from '../src/packets/parse.ts';
import {
  encodeCarDamage, encodeCarStatus, encodeCarTelemetry, encodeEvent, encodeLapData, encodeParticipants,
  encodeSession, encodeSessionHistory,
} from '../src/sim/encode.ts';
import { RaceSimulator } from '../src/sim/race.ts';

interface Fixture { packetId: number; hex: string; name: string }
const fixtures: Fixture[] = JSON.parse(readFileSync(new URL('./fixtures/packets.json', import.meta.url), 'utf8'));
const parsed = (id: number) => fixtures.filter((f) => f.packetId === id).map((f) => parsePacket(Buffer.from(f.hex, 'hex')) as any);
const json = (v: unknown) => JSON.parse(JSON.stringify(v));

test('encoders round-trip through the parser', () => {
  for (const p of parsed(2)) assert.deepEqual(json((parsePacket(encodeLapData(p.header, p.lapData)) as any).lapData), json(p.lapData));
  for (const p of parsed(4)) {
    const back = parsePacket(encodeParticipants(p.header, p.participants, p.numActiveCars)) as any;
    assert.deepEqual(json(back.participants), json(p.participants));
    assert.equal(back.numActiveCars, p.numActiveCars);
  }
  for (const p of parsed(6)) assert.deepEqual(json((parsePacket(encodeCarTelemetry(p.header, p.carTelemetryData)) as any).carTelemetryData), json(p.carTelemetryData));
  for (const p of parsed(7)) assert.deepEqual(json((parsePacket(encodeCarStatus(p.header, p.carStatusData)) as any).carStatusData), json(p.carStatusData));
  for (const p of parsed(10)) assert.deepEqual(json((parsePacket(encodeCarDamage(p.header, p.carDamageData)) as any).carDamageData), json(p.carDamageData));
  for (const p of parsed(11)) {
    const back = parsePacket(encodeSessionHistory(p.header, p)) as any;
    const { header: _a, ...want } = json(p);
    const { header: _b, ...got } = json(back);
    assert.deepEqual(got, want);
  }
  for (const p of parsed(3)) {
    const back = parsePacket(encodeEvent(p.header, p.eventStringCode, p.eventDetails ?? undefined)) as any;
    assert.deepEqual(json(back.eventDetails), json(p.eventDetails), p.eventStringCode);
  }
  for (const p of parsed(1)) {
    const back = parsePacket(encodeSession(p.header, p)) as any;
    for (const k of ['weather', 'trackTemperature', 'airTemperature', 'totalLaps', 'trackLength', 'sessionType', 'trackId',
      'sessionTimeLeft', 'pitSpeedLimit', 'safetyCarStatus', 'aiDifficulty', 'gameMode', 'ruleSet', 'timeOfDay', 'sessionLength']) {
      assert.deepEqual(back[k], p[k], k);
    }
    assert.deepEqual(json(back.marshalZones), json(p.marshalZones));
    assert.deepEqual(json(back.weatherForecastSamples), json(p.weatherForecastSamples));
  }
  // Header fields survive too.
  const h = parsed(6)[0].header;
  const back = parsePacket(encodeCarTelemetry(h, [])).header;
  for (const k of ['sessionUID', 'sessionTime', 'frameIdentifier', 'playerCarIndex'] as const) assert.equal(back[k], h[k]);
});

test('the simulated race is valid F1 23 traffic and runs to the flag', () => {
  const race = new RaceSimulator({ laps: 2, cars: 10, rate: 20, seed: 1 });
  const seen = new Map<number, number>();
  const events: string[] = [];
  let player: Packet | null = null;
  const lapTimes: number[] = [];
  while (!race.finished) {
    for (const buf of race.next()) {
      const p = parsePacket(buf);
      seen.set(p.header.packetId, (seen.get(p.header.packetId) ?? 0) + 1);
      assert.equal(p.header.sessionUID, String(race.sessionUID));
      if (p.header.packetId === 3) events.push((p as any).eventStringCode);
      if (p.header.packetId === 2) {
        player = p;
        const last = (p as any).lapData[0].lastLapTimeInMS;
        if (last && lapTimes.at(-1) !== last) lapTimes.push(last);
      }
    }
    assert.ok(race.time < 600, 'race should finish');
  }
  for (const id of [1, 2, 3, 4, 6, 7, 10, 11]) assert.ok(seen.get(id), `packet ${id} sent`);
  assert.deepEqual([events[0], events[1]], ['SSTA', 'LGOT']);
  assert.ok(events.includes('FTLP') && events.at(-1) === 'SEND');
  // Plausible Silverstone laps: 80–110 s.
  assert.ok(lapTimes.length >= 1);
  for (const t of lapTimes) assert.ok(t > 80_000 && t < 110_000, `lap ${t} ms`);
  assert.ok(player);
});

test('simulator is deterministic for a seed', () => {
  const a = new RaceSimulator({ seed: 7, rate: 20 });
  const b = new RaceSimulator({ seed: 7, rate: 20 });
  for (let i = 0; i < 200; i++) {
    const x = a.next();
    const y = b.next();
    assert.equal(x.length, y.length);
    x.forEach((buf, k) => assert.ok(buf.equals(y[k])));
  }
});
