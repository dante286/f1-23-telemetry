import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePacket, parseHeader, PacketError } from '../src/packets/parse.ts';
import { shortestFloat32 } from '../src/packets/reader.ts';

/**
 * Fixtures come from scripts/gen-fixtures.py: random datagrams packed with the
 * original Python client's ctypes structs, plus the values those structs read.
 */
interface Fixture { name: string; packetId: number; size: number; hex: string; expected: Record<string, unknown> }
const fixtures: Fixture[] = JSON.parse(readFileSync(new URL('./fixtures/packets.json', import.meta.url), 'utf8'));

/** Python snake_case (and the odd typo) to the spec's camelCase, compared loosely. */
const ALIASES: Record<string, string> = {
  fastestvehicleidxinssession: 'fastestvehicleidxinsession',
  overallfastestinsession: 'isoverallfastestinsession',
  isdriverfastestinsession: 'isdriverfastestinsession',
  engineddamage: 'enginedamage',
  engineenergystorewear: 'engineeswear',
  enginecontrolelectronicswear: 'enginecewear',
  engineinternalcombustionenginewear: 'engineicewear',
  engineturbochargerwear: 'enginetcwear',
};
const norm = (k: string) => {
  const n = k.replace(/^m_/, '').replace(/_/g, '').toLowerCase();
  return ALIASES[n] ?? n;
};

function compare(actual: unknown, expected: unknown, path: string): void {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path}: expected an array`);
    // Lists the parser trims to their count are compared as a prefix.
    assert.ok(actual.length <= expected.length, `${path}: ${actual.length} > ${expected.length} items`);
    actual.forEach((v, i) => compare(v, expected[i], `${path}[${i}]`));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', `${path}: expected an object`);
    const byNorm = new Map(Object.entries(actual).map(([k, v]) => [norm(k), [k, v] as const]));
    for (const [k, v] of Object.entries(expected)) {
      const hit = byNorm.get(norm(k));
      assert.ok(hit, `${path}.${k}: missing from the parsed packet`);
      compare(hit[1], v, `${path}.${hit[0]}`);
      byNorm.delete(norm(k));
    }
    assert.deepEqual([...byNorm.keys()], [], `${path}: fields the fixture doesn't have`);
    return;
  }
  if (typeof expected === 'number' && typeof actual === 'number') {
    // Floats come back in their shortest float32 form; they must be the same float32.
    assert.ok(actual === expected || Math.fround(actual) === expected, `${path}: ${actual} != ${expected}`);
    return;
  }
  assert.equal(actual, expected, path);
}

for (const f of fixtures) {
  test(`${f.name} matches the ctypes layout`, () => {
    const buf = Buffer.from(f.hex, 'hex');
    const packet = parsePacket(buf);
    assert.equal(packet.header.packetId, f.packetId);
    compare(packet, f.expected, f.name);
  });
}

test('variable-length lists are trimmed to their counts', () => {
  const byId = (id: number) => parsePacket(Buffer.from(fixtures.find((f) => f.packetId === id)!.hex, 'hex')) as any;
  const session = byId(1);
  assert.equal(session.marshalZones.length, 7);
  assert.equal(session.weatherForecastSamples.length, 12);
  const history = byId(11);
  assert.equal(history.lapHistoryData.length, 9);
  assert.equal(history.tyreStintsHistoryData.length, 3);
  assert.equal(byId(9).lobbyPlayers.length, 5);
  assert.equal(byId(8).classificationData[0].tyreStintsVisual.length, 3);
  // Per-car arrays always keep all 22 slots so indices line up.
  assert.equal(byId(6).carTelemetryData.length, 22);
  assert.equal(byId(4).participants.length, 22);
});

test('wrong packet format is rejected with a hint', () => {
  const buf = Buffer.from(fixtures[0].hex, 'hex');
  buf.writeUInt16LE(2022, 0);
  assert.throws(() => parsePacket(buf), (e: unknown) => e instanceof PacketError && /UDP Format to 2023/.test(e.message));
});

test('short datagrams are rejected', () => {
  const buf = Buffer.from(fixtures.find((f) => f.packetId === 6)!.hex, 'hex').subarray(0, 600);
  assert.throws(() => parsePacket(buf), PacketError);
  assert.throws(() => parseHeader(Buffer.alloc(10)), PacketError);
});

test('floats print in their shortest float32 form', () => {
  assert.equal(shortestFloat32(Math.fround(20.3)), 20.3);
  assert.equal(shortestFloat32(Math.fround(-0.087)), -0.087);
  assert.equal(shortestFloat32(0), 0);
});
