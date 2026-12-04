/**
 * Folds the packet stream into what the Pit Wall shows: one snapshot of the
 * session, the player's car and the running order, plus the player's lap
 * trace and a reference lap (their best valid lap this session).
 */
import { PacketId, SESSION_TYPES, TRACKS } from '../packets/constants.ts';
import type {
  Packet, PacketCarDamageData, PacketCarStatusData, PacketCarTelemetryData, PacketLapData,
  PacketParticipantsData, PacketSessionData, PacketSessionHistoryData,
} from '../packets/parse.ts';
import type {
  CollectorStatus, LiveSnapshot, PlayerState, ReferenceMessage, SectorTime, TimingState, TowerRow, TraceMessage, TracePoint,
} from './protocol.ts';

/** Keep a trace point every this many metres. */
const TRACE_STEP = 5;
const ERS_MAX = 4e6;

interface CarHistory {
  bestLapMs: number | null;
  bestSectors: (number | null)[];
  last: { lapMs: number; sectors: number[] } | null;
}

const ms = (millis: number, minutes: number) => minutes * 60000 + millis;

export function driverCode(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const word = words.length > 1 ? words[words.length - 1] : words[0] ?? '';
  return word.normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || '???';
}

export class LiveModel {
  sessionUID: string | null = null;
  #session: PacketSessionData | null = null;
  #lap: PacketLapData | null = null;
  #participants: PacketParticipantsData | null = null;
  #telemetry: PacketCarTelemetryData | null = null;
  #status: PacketCarStatusData | null = null;
  #damage: PacketCarDamageData | null = null;
  #history = new Map<number, CarHistory>();
  #seenBest = new Map<number, number>();

  #trace: { lap: number; points: TracePoint[]; rev: number } = { lap: 0, points: [], rev: 0 };
  #reference: (ReferenceMessage & { rev: number }) | null = null;
  #referenceRev = 0;
  #lastInvalid = false;

  /** Increments whenever the trace is replaced rather than extended. */
  get traceRev(): number { return this.#trace.rev; }
  get referenceRev(): number { return this.#referenceRev; }

  ingest(packet: Packet): void {
    if (packet.header.sessionUID !== this.sessionUID) this.#reset(packet.header.sessionUID);
    switch (packet.header.packetId) {
      case PacketId.Session: this.#session = packet as PacketSessionData; break;
      case PacketId.LapData: this.#onLapData(packet as PacketLapData); break;
      case PacketId.Participants: this.#participants = packet as PacketParticipantsData; break;
      case PacketId.CarTelemetry: this.#onTelemetry(packet as PacketCarTelemetryData); break;
      case PacketId.CarStatus: this.#status = packet as PacketCarStatusData; break;
      case PacketId.CarDamage: this.#damage = packet as PacketCarDamageData; break;
      case PacketId.SessionHistory: this.#onHistory(packet as PacketSessionHistoryData); break;
    }
  }

  #reset(uid: string): void {
    this.sessionUID = uid;
    this.#session = this.#lap = this.#participants = this.#telemetry = this.#status = this.#damage = null;
    this.#history.clear();
    this.#seenBest.clear();
    this.#trace = { lap: 0, points: [], rev: this.#trace.rev + 1 };
    if (this.#reference) this.#referenceRev++;
    this.#reference = null;
    this.#lastInvalid = false;
  }

  // ---------------------------------------------------------------- packets

  #onLapData(p: PacketLapData): void {
    this.#lap = p;
    p.lapData.forEach((c, i) => {
      if (c.lastLapTimeInMS > 0) {
        const prev = this.#seenBest.get(i);
        if (prev === undefined || c.lastLapTimeInMS < prev) this.#seenBest.set(i, c.lastLapTimeInMS);
      }
    });

    const me = p.lapData[p.header.playerCarIndex];
    if (!me) return;
    const lap = me.currentLapNum;
    if (this.#trace.lap === 0) {
      this.#trace = { lap, points: [], rev: this.#trace.rev + 1 };
    } else if (lap === this.#trace.lap + 1) {
      this.#finishLap(me.lastLapTimeInMS);
      this.#trace = { lap, points: [], rev: this.#trace.rev + 1 };
    } else if (lap !== this.#trace.lap) {
      // Flashback across the line, or a restart: start over without keeping the lap.
      this.#trace = { lap, points: [], rev: this.#trace.rev + 1 };
    }
    this.#lastInvalid = me.currentLapInvalid === 1;
  }

  #finishLap(lapMs: number): void {
    const pts = this.#trace.points;
    const length = this.#session?.trackLength ?? 0;
    const complete = pts.length > 10 && pts[0][0] < 200 && (!length || pts[pts.length - 1][0] > length * 0.9);
    if (!complete || this.#lastInvalid || lapMs <= 0) return;
    if (!this.#reference || lapMs < this.#reference.lapMs) {
      this.#referenceRev++;
      this.#reference = { lap: this.#trace.lap, lapMs, points: pts, rev: this.#referenceRev };
    }
  }

  #onTelemetry(p: PacketCarTelemetryData): void {
    this.#telemetry = p;
    const lap = this.#lap?.lapData[p.header.playerCarIndex];
    const car = p.carTelemetryData[p.header.playerCarIndex];
    if (!lap || !car || lap.lapDistance < 0 || this.#trace.lap === 0) return;
    const d = lap.lapDistance;
    const pts = this.#trace.points;
    const last = pts[pts.length - 1];
    if (last && d < last[0] - 50) {
      // Flashback within the lap: drop what comes after the new position.
      this.#trace = { lap: this.#trace.lap, points: pts.filter((pt) => pt[0] < d), rev: this.#trace.rev + 1 };
    } else if (last && d - last[0] < TRACE_STEP) {
      return;
    }
    this.#trace.points.push([
      Math.round(d * 10) / 10, lap.currentLapTimeInMS, car.speed,
      Math.round(car.throttle * 1000) / 1000, Math.round(car.brake * 1000) / 1000,
      car.gear, car.engineRPM, Math.round(car.steer * 1000) / 1000,
    ]);
  }

  #onHistory(p: PacketSessionHistoryData): void {
    const laps = p.lapHistoryData;
    const lapAt = (n: number) => (n > 0 ? laps[n - 1] : undefined);
    const best = lapAt(p.bestLapTimeLapNum);
    const sector = (n: number, k: 1 | 2 | 3) => {
      const l = lapAt(n);
      if (!l) return null;
      const v = k === 1 ? ms(l.sector1TimeInMS, l.sector1TimeMinutes)
        : k === 2 ? ms(l.sector2TimeInMS, l.sector2TimeMinutes) : ms(l.sector3TimeInMS, l.sector3TimeMinutes);
      return v > 0 ? v : null;
    };
    const done = laps.filter((l) => l.lapTimeInMS > 0);
    const last = done[done.length - 1];
    this.#history.set(p.carIdx, {
      bestLapMs: best && best.lapTimeInMS > 0 ? best.lapTimeInMS : null,
      bestSectors: [sector(p.bestSector1LapNum, 1), sector(p.bestSector2LapNum, 2), sector(p.bestSector3LapNum, 3)],
      last: last ? {
        lapMs: last.lapTimeInMS,
        sectors: [
          ms(last.sector1TimeInMS, last.sector1TimeMinutes), ms(last.sector2TimeInMS, last.sector2TimeMinutes),
          ms(last.sector3TimeInMS, last.sector3TimeMinutes),
        ],
      } : null,
    });
  }

  // ---------------------------------------------------------------- outputs

  #carBest(i: number): number | null {
    return this.#history.get(i)?.bestLapMs ?? this.#seenBest.get(i) ?? null;
  }

  #overallBestLap(): number | null {
    let best: number | null = null;
    const n = this.#lap?.lapData.length ?? 0;
    for (let i = 0; i < n; i++) {
      const b = this.#carBest(i);
      if (b !== null && (best === null || b < best)) best = b;
    }
    return best;
  }

  #overallBestSector(k: number): number | null {
    let best: number | null = null;
    for (const h of this.#history.values()) {
      const v = h.bestSectors[k];
      if (v !== null && (best === null || v < best)) best = v;
    }
    return best;
  }

  #sectorState(value: number | null, k: number, pb: number | null): SectorTime {
    if (value === null) return { ms: null, state: 'pending' };
    const overall = this.#overallBestSector(k);
    let state: TimingState = 'none';
    if (overall === null || value <= overall) state = 'best';
    else if (pb === null || value <= pb) state = 'pb';
    return { ms: value, state };
  }

  /** Reference lap time at a lap distance, by linear interpolation. */
  referenceTimeAt(d: number): number | null {
    const pts = this.#reference?.points;
    if (!pts || pts.length < 2 || d < pts[0][0] || d > pts[pts.length - 1][0]) return null;
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid][0] <= d) lo = mid; else hi = mid;
    }
    const a = pts[lo];
    const b = pts[hi];
    const f = b[0] === a[0] ? 0 : (d - a[0]) / (b[0] - a[0]);
    return a[1] + f * (b[1] - a[1]);
  }

  #player(): PlayerState | null {
    const lapP = this.#lap;
    const tel = this.#telemetry;
    if (!lapP || !tel) return null;
    const i = lapP.header.playerCarIndex;
    const lap = lapP.lapData[i];
    const car = tel.carTelemetryData[i];
    const status = this.#status?.carStatusData[i];
    const damage = this.#damage?.carDamageData[i];
    const hist = this.#history.get(i);
    const pb = hist?.bestSectors ?? [null, null, null];

    const s1 = lap.sector >= 1 ? ms(lap.sector1TimeInMS, lap.sector1TimeMinutes) : null;
    const s2 = lap.sector >= 2 ? ms(lap.sector2TimeInMS, lap.sector2TimeMinutes) : null;
    const refT = this.referenceTimeAt(lap.lapDistance);

    return {
      index: i,
      name: this.#participants?.participants[i]?.name || 'Player',
      position: lap.carPosition,
      lap: lap.currentLapNum,
      lapDistance: lap.lapDistance,
      sector: lap.sector,
      currentLapMs: lap.currentLapTimeInMS,
      currentLapInvalid: lap.currentLapInvalid === 1,
      lastLapMs: lap.lastLapTimeInMS || null,
      bestLapMs: this.#carBest(i),
      deltaMs: refT === null ? null : Math.round(lap.currentLapTimeInMS - refT),
      sectors: [this.#sectorState(s1, 0, pb[0]), this.#sectorState(s2, 1, pb[1]), { ms: null, state: 'pending' }],
      lastSectors: hist?.last
        ? hist.last.sectors.map((v, k) => this.#sectorState(v > 0 ? v : null, k, pb[k]))
        : [0, 1, 2].map(() => ({ ms: null, state: 'pending' as const })),
      speed: car.speed,
      gear: car.gear,
      rpm: car.engineRPM,
      maxRpm: status?.maxRPM || 13000,
      throttle: car.throttle,
      brake: car.brake,
      clutch: car.clutch,
      steer: car.steer,
      drs: car.drs === 1,
      drsAllowed: status?.drsAllowed === 1,
      revLightsBitValue: car.revLightsBitValue,
      tyres: {
        compound: status?.visualTyreCompound ?? 0,
        age: status?.tyresAgeLaps ?? 0,
        surface: car.tyresSurfaceTemperature,
        inner: car.tyresInnerTemperature,
        pressure: car.tyresPressure,
        wear: damage ? damage.tyresWear : null,
      },
      brakesTemperature: car.brakesTemperature,
      engineTemperature: car.engineTemperature,
      fuelKg: status?.fuelInTank ?? 0,
      fuelLaps: status?.fuelRemainingLaps ?? 0,
      ersPercent: status ? Math.round((status.ersStoreEnergy / ERS_MAX) * 100) : 0,
      ersMode: status?.ersDeployMode ?? 0,
      pitStatus: lap.pitStatus,
      penaltiesSec: lap.penalties,
      warnings: lap.totalWarnings,
    };
  }

  #tower(bestLap: number | null): TowerRow[] {
    const lapP = this.#lap;
    if (!lapP) return [];
    const length = this.#session?.trackLength ?? 0;
    const player = lapP.header.playerCarIndex;
    // resultStatus: 2 active, 3 finished, 4+ DNF/DSQ/retired; 0–1 are empty slots.
    const rows = lapP.lapData
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => c.resultStatus >= 2 && c.carPosition > 0);
    const leader = rows.find((r) => r.c.carPosition === 1)?.c;
    return rows
      .sort((a, b) => a.c.carPosition - b.c.carPosition)
      .map(({ c, index }) => {
        const name = this.#participants?.participants[index]?.name || `Car ${index + 1}`;
        const status = this.#status?.carStatusData[index];
        const carBest = this.#carBest(index);
        const last = c.lastLapTimeInMS || null;
        let lastState: TimingState = 'pending';
        if (last !== null) lastState = bestLap !== null && last <= bestLap ? 'best' : carBest !== null && last <= carBest ? 'pb' : 'none';
        const lapsDown = leader && length ? Math.max(0, Math.floor((leader.totalDistance - c.totalDistance) / length)) : 0;
        return {
          index,
          position: c.carPosition,
          code: driverCode(name),
          name,
          teamId: this.#participants?.participants[index]?.teamId ?? 255,
          gapMs: c.carPosition === 1 ? null : c.deltaToRaceLeaderInMS,
          intervalMs: c.carPosition === 1 ? null : c.deltaToCarInFrontInMS,
          lapsDown,
          lastLapMs: last,
          lastState,
          bestLapMs: carBest,
          compound: status?.visualTyreCompound ?? 0,
          tyreAge: status?.tyresAgeLaps ?? 0,
          inPit: c.pitStatus > 0,
          finished: c.resultStatus === 3,
          isPlayer: index === player,
        };
      });
  }

  snapshot(status: CollectorStatus, now = Date.now()): LiveSnapshot {
    const s = this.#session;
    const bestLapMs = this.#overallBestLap();
    return {
      serverTime: now,
      status,
      session: s && this.sessionUID ? {
        uid: this.sessionUID,
        track: TRACKS[s.trackId] ?? `Track ${s.trackId}`,
        trackId: s.trackId,
        sessionType: SESSION_TYPES[s.sessionType] ?? `Session ${s.sessionType}`,
        trackLength: s.trackLength,
        totalLaps: s.totalLaps,
        weather: s.weather,
        trackTemperature: s.trackTemperature,
        airTemperature: s.airTemperature,
        safetyCarStatus: s.safetyCarStatus,
        paused: s.gamePaused === 1,
      } : null,
      player: this.#player(),
      tower: this.#tower(bestLapMs),
      bestLapMs,
    };
  }

  /** The whole current lap so far. */
  trace(): TraceMessage {
    return { lap: this.#trace.lap, reset: true, points: this.#trace.points };
  }

  tracePointCount(): number {
    return this.#trace.points.length;
  }

  reference(): ReferenceMessage | null {
    if (!this.#reference) return null;
    const { rev: _rev, ...ref } = this.#reference;
    return ref;
  }
}
