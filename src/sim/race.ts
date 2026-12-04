/**
 * A deterministic fake race that produces F1 23 datagrams, for developing and
 * testing the Pit Wall without the game. Not a physics model: each car follows
 * one speed profile (corner speeds plus acceleration and braking limits),
 * scaled by its own pace, and everything else (gears, RPM, pedals, tyre and
 * brake temperatures, fuel, ERS, gaps, sector times) is derived from that.
 */
import {
  encodeCarDamage, encodeCarStatus, encodeCarTelemetry, encodeEvent, encodeLapData, encodeParticipants,
  encodeSession, encodeSessionHistory, type HeaderInput,
} from './encode.ts';

export interface RaceOptions {
  /** Race distance in laps. Default 5. */
  laps?: number;
  /** Cars on track, 2–22. Default 20. */
  cars?: number;
  /** Frames per second for the high-rate packets. Default 60. */
  rate?: number;
  /** Random seed, so a run is repeatable. */
  seed?: number;
  sessionUID?: bigint;
  /** Player's car index. Default 0. */
  player?: number;
  /** Player's grid slot (1-based). Default 3. */
  playerGrid?: number;
}

const TRACK_LENGTH = 5891; // Silverstone
const TRACK_ID = 7;
const VMAX = 330 / 3.6;
const S1_END = 1865;
const S2_END = 3980;
/** Apex distance (m), apex speed (km/h), steer direction. */
const CORNERS: [number, number, number][] = [
  [260, 245, 1], [560, 140, -1], [760, 95, 1], [1010, 165, -1], [1880, 105, 1], [2090, 95, 1],
  [2440, 230, -1], [3020, 280, 1], [3260, 175, -1], [3440, 205, 1], [4560, 120, -1], [5000, 150, 1], [5320, 90, 1],
];
const DRS_ZONES: [number, number][] = [[1150, 1800], [4060, 4520]];
const GEAR_TOPS = [0, 95, 135, 170, 205, 240, 270, 300, 400]; // km/h at the top of each gear
const MAX_RPM = 13000;
const IDLE_RPM = 4000;

const NAMES = [
  'Player', 'Aiko Tanaka', 'Mateo Rossi', 'Lena Vogel', 'Oscar Lindqvist', 'Nadia Haddad', 'Felix Moreau',
  'Ines Carvalho', 'Theo Novak', 'Priya Raman', 'Jonas Becker', 'Sofia Marin', 'Luca Bianchi', 'Emma Clarke',
  'Kenji Mori', 'Ana Petrova', 'Diego Alvarez', 'Hugo Laurent', 'Maya Okafor', 'Sven Holm', 'Leo Fontaine', 'Zoe Martin',
];

/** Seeded PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Speed (m/s) and acceleration (m/s²) at every metre of the lap. */
function buildProfile() {
  const n = TRACK_LENGTH;
  const limit = new Float64Array(n).fill(VMAX);
  for (const [apex, kmh] of CORNERS) {
    for (let d = apex - 20; d <= apex + 20; d++) limit[(d + n) % n] = Math.min(limit[(d + n) % n], kmh / 3.6);
  }
  const v = Float64Array.from(limit);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) { // acceleration, weaker at speed
      const prev = v[(i - 1 + n) % n];
      const a = Math.max(1.5, 14 * (1 - prev / (VMAX * 1.05)));
      v[i] = Math.min(limit[i], Math.sqrt(prev * prev + 2 * a));
    }
    for (let i = n - 1; i >= 0; i--) { // braking, stronger at speed (aero)
      const next = v[(i + 1) % n];
      const b = 28 + 22 * (next / VMAX);
      v[i] = Math.min(v[i], Math.sqrt(next * next + 2 * b));
    }
  }
  const accel = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const next = v[(i + 1) % n];
    accel[i] = (next * next - v[i] * v[i]) / 2;
  }
  return { v, accel };
}

interface Lap { time: number; s1: number; s2: number; s3: number }

interface Car {
  index: number;
  name: string;
  teamId: number;
  pace: number;
  grid: number;
  dist: number; // total distance, negative behind the line at the start
  lapStart: number;
  s1: number;
  s2: number;
  laps: Lap[];
  finished: boolean;
  compound: number;
  wear: number[];
  brakeTemp: number[];
  fuel: number;
  ers: number;
  speed: number;
  accel: number;
  pos: number;
}

const COMPOUNDS = { soft: [19, 16], medium: [18, 17], hard: [17, 18] } as const;

export class RaceSimulator {
  readonly laps: number;
  readonly rate: number;
  readonly player: number;
  readonly sessionUID: bigint;
  time = 0;
  frame = 0;
  finished = false;
  #cars: Car[];
  #profile = buildProfile();
  #random: () => number;
  #fastest = Infinity;
  #historyCursor = 0;
  #pending: Buffer[] = [];

  constructor(options: RaceOptions = {}) {
    this.laps = options.laps ?? 5;
    this.rate = options.rate ?? 60;
    this.player = options.player ?? 0;
    const count = Math.min(22, Math.max(2, options.cars ?? 20));
    this.#random = rng(options.seed ?? 23);
    this.sessionUID = options.sessionUID ?? BigInt(Math.floor(this.#random() * 2 ** 52)) * 1000n + 23n;
    const playerGrid = Math.min(count, options.playerGrid ?? 3);
    const order = Array.from({ length: count }, (_, i) => i).filter((i) => i !== this.player);
    order.splice(playerGrid - 1, 0, this.player);
    this.#cars = Array.from({ length: count }, (_, index) => {
      const grid = order.indexOf(index) + 1;
      const compound = grid <= 6 ? COMPOUNDS.medium : grid % 3 === 0 ? COMPOUNDS.hard : COMPOUNDS.soft;
      return {
        index, name: NAMES[index] ?? `Driver ${index + 1}`, teamId: Math.floor(index / 2) % 10,
        pace: index === this.player ? 0.993 : 1 - grid * 0.0016 - this.#random() * 0.004,
        grid, dist: -grid * 8, lapStart: 0, s1: 0, s2: 0, laps: [], finished: false,
        compound: compound[1], wear: [0, 0, 0, 0], brakeTemp: [400, 400, 420, 420], fuel: 6 + this.laps * 1.6,
        ers: 4e6, speed: 0, accel: 0, pos: 0,
      };
    });
    this.#pending.push(this.#event('SSTA'), this.#event('LGOT'));
  }

  /** Advance one frame and return the datagrams the game would send for it. */
  next(): Buffer[] {
    const out = this.#pending;
    this.#pending = [];
    if (this.finished) return out;
    const dt = 1 / this.rate;
    this.time += dt;
    this.frame++;
    for (const car of this.#cars) this.#move(car, dt);
    const order = [...this.#cars].sort((a, b) => (b.finished ? 1e9 : 0) + b.dist - ((a.finished ? 1e9 : 0) + a.dist) || a.grid - b.grid);
    order.forEach((c, i) => { c.pos = i + 1; });

    const h = this.#header();
    out.push(encodeLapData(h, this.#cars.map((c) => this.#lapData(c, order))));
    out.push(encodeCarTelemetry(h, this.#cars.map((c) => this.#telemetry(c)), 0));
    out.push(encodeCarStatus(h, this.#cars.map((c) => this.#status(c))));
    if (this.frame % Math.round(this.rate / 10) === 0) out.push(encodeCarDamage(h, this.#cars.map((c) => this.#damage(c))));
    if (this.frame % Math.round(this.rate / 20) === 0) out.push(this.#history(this.#cars[this.#historyCursor++ % this.#cars.length]));
    if (this.frame % Math.round(this.rate / 2) === 1) out.push(this.#session());
    if (this.frame % (this.rate * 5) === 1) out.push(this.#participants());

    const leader = order[0];
    if (leader.laps.length >= this.laps && !this.finished) {
      out.push(this.#event('CHQF'), this.#event('SEND'));
      this.finished = true;
    }
    return out;
  }

  // ---------------------------------------------------------------- model

  #move(car: Car, dt: number) {
    if (car.finished) { car.speed = 0; car.accel = 0; return; }
    const lapDist = this.#lapDistance(car);
    const i = Math.floor(((lapDist % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH);
    const wobble = 1 + 0.004 * Math.sin(this.time * 0.37 + car.index * 1.7);
    // Grid start: everyone launches from 0 over the first few seconds.
    const launch = Math.min(1, this.time / 4);
    const v = this.#profile.v[i] * car.pace * wobble * (0.25 + 0.75 * launch);
    car.speed = v;
    car.accel = this.#profile.accel[i];
    const before = lapDist;
    car.dist += v * dt;
    const after = this.#lapDistance(car);
    const lapTime = (this.time - car.lapStart) * 1000;

    if (before < S1_END && after >= S1_END) car.s1 = lapTime;
    if (before < S2_END && after >= S2_END) car.s2 = lapTime - car.s1;
    if (after < before) { // crossed the line
      if (car.dist > TRACK_LENGTH * 0.5) {
        const time = Math.round(lapTime);
        const lap = { time, s1: Math.round(car.s1), s2: Math.round(car.s2), s3: time - Math.round(car.s1) - Math.round(car.s2) };
        car.laps.push(lap);
        if (time < this.#fastest) {
          this.#fastest = time;
          this.#pending.push(this.#event('FTLP', { vehicleIdx: car.index, lapTime: time / 1000 }));
        }
        car.wear = car.wear.map((w, k) => w + 1.1 + (k >= 2 ? 0.3 : 0) + this.#random() * 0.2);
        if (car.laps.length >= this.laps) car.finished = true;
      }
      car.lapStart = this.time;
      car.s1 = 0;
      car.s2 = 0;
    }

    const braking = car.accel < -5;
    // First-order lag: heat towards ~1000 °C under braking, cool towards ~380 °C off the brakes.
    // Fronts (FL, FR: k >= 2) run hotter.
    car.brakeTemp = car.brakeTemp.map((t, k) =>
      braking ? t + (1000 + (k >= 2 ? 50 : 0) - t) * 1.2 * dt : t + (380 - t) * 0.25 * dt);
    car.fuel = Math.max(0, car.fuel - (1.6 / 90) * dt * (v / 60));
    const inDrs = DRS_ZONES.some(([a, b]) => after >= a && after <= b);
    // ERS (J): the MGU-K harvests under braking, the MGU-H trickles in on the straights,
    // and deployment out of corners (not in DRS zones) scales with charge, so the store
    // settles into a cycle instead of draining flat or pinning at full.
    const ersRate = braking ? 200_000 : car.accel > 2 && !inDrs ? -120_000 * (car.ers / 4e6) : 40_000;
    car.ers = Math.min(4e6, Math.max(0, car.ers + ersRate * dt));
  }

  #lapDistance(car: Car): number {
    return car.dist < 0 ? car.dist : car.dist % TRACK_LENGTH;
  }

  #gapMs(ahead: Car, car: Car): number {
    const avg = TRACK_LENGTH / ((ahead.laps.at(-1)?.time ?? 92_000) / 1000);
    return Math.max(0, Math.round(((ahead.dist - car.dist) / avg) * 1000));
  }

  // ---------------------------------------------------------------- packets

  #header(): HeaderInput {
    return {
      sessionUID: String(this.sessionUID), sessionTime: this.time, frameIdentifier: this.frame,
      overallFrameIdentifier: this.frame, playerCarIndex: this.player, gameMajorVersion: 1, gameMinorVersion: 18,
    };
  }

  #lapData(c: Car, order: Car[]) {
    const ahead = order[c.pos - 2];
    const lapDistance = this.#lapDistance(c);
    const current = Math.max(0, Math.round((this.time - c.lapStart) * 1000));
    const sector = lapDistance >= S2_END ? 2 : lapDistance >= S1_END ? 1 : 0;
    return {
      lastLapTimeInMS: c.laps.at(-1)?.time ?? 0,
      currentLapTimeInMS: c.finished ? 0 : current,
      sector1TimeInMS: sector >= 1 ? Math.round(c.s1) % 60000 : 0,
      sector1TimeMinutes: sector >= 1 ? Math.floor(c.s1 / 60000) : 0,
      sector2TimeInMS: sector >= 2 ? Math.round(c.s2) % 60000 : 0,
      sector2TimeMinutes: sector >= 2 ? Math.floor(c.s2 / 60000) : 0,
      deltaToCarInFrontInMS: ahead ? this.#gapMs(ahead, c) : 0,
      deltaToRaceLeaderInMS: c.pos > 1 ? this.#gapMs(order[0], c) : 0,
      lapDistance,
      totalDistance: c.dist,
      carPosition: c.pos,
      currentLapNum: Math.min(this.laps, c.laps.length + 1),
      sector,
      gridPosition: c.grid,
      driverStatus: c.finished ? 0 : 4,
      resultStatus: c.finished ? 3 : 2,
    };
  }

  #telemetry(c: Car) {
    const kmh = c.speed * 3.6;
    let gear = GEAR_TOPS.findIndex((top) => kmh <= top);
    if (gear < 1) gear = kmh <= 0.5 ? 0 : 8;
    const lo = GEAR_TOPS[gear - 1] ?? 0;
    const hi = GEAR_TOPS[gear];
    const rpm = c.finished ? IDLE_RPM : Math.round(IDLE_RPM + 2500 + ((kmh - lo) / (hi - lo)) * (MAX_RPM - IDLE_RPM - 3000));
    const revPct = Math.max(0, Math.min(100, Math.round(((rpm - 9000) / (MAX_RPM - 500 - 9000)) * 100)));
    const lit = Math.round((revPct / 100) * 15);
    const brake = c.accel < -2 ? Math.min(1, -c.accel / 40) : 0;
    const throttle = c.finished ? 0 : brake > 0 ? 0 : c.accel > 0.5 ? 1 : 0.55 + 0.45 * (kmh / 330);
    const lapDistance = this.#lapDistance(c);
    let steer = 0;
    for (const [apex, ckmh, dir] of CORNERS) {
      const off = Math.abs(lapDistance - apex);
      if (off < 90) steer += dir * (1 - ckmh / 330) * (1 - off / 90) * 0.9;
    }
    const heat = c.accel < -5 ? 8 : c.accel > 2 ? 3 : 0;
    const wearHeat = c.wear[0] * 0.6;
    return {
      speed: Math.round(kmh), throttle, steer: Math.max(-1, Math.min(1, steer)), brake, clutch: 0, gear,
      engineRPM: rpm, drs: DRS_ZONES.some(([a, b]) => lapDistance >= a && lapDistance <= b) && c.laps.length >= 1 ? 1 : 0,
      revLightsPercent: revPct, revLightsBitValue: (1 << lit) - 1,
      brakesTemperature: c.brakeTemp.map(Math.round),
      tyresSurfaceTemperature: [88, 90, 93, 95].map((t, k) => Math.round(t + heat + wearHeat + 2 * Math.sin(this.time + k))),
      tyresInnerTemperature: [98, 99, 101, 102].map((t) => Math.round(t + wearHeat * 0.5)),
      engineTemperature: 108,
      tyresPressure: [22.4, 22.4, 24.1, 24.1].map((p) => p + heat * 0.02),
      surfaceType: [0, 0, 0, 0],
    };
  }

  #status(c: Car) {
    const actual = c.compound === 16 ? 19 : c.compound === 17 ? 18 : 17;
    return {
      tractionControl: 0, antiLockBrakes: 0, fuelMix: 1, frontBrakeBias: 56, pitLimiterStatus: 0,
      fuelInTank: c.fuel, fuelCapacity: 110, fuelRemainingLaps: c.fuel / 1.6 - (this.laps - c.laps.length),
      maxRPM: MAX_RPM, idleRPM: IDLE_RPM, maxGears: 8, drsAllowed: c.laps.length >= 1 ? 1 : 0,
      actualTyreCompound: actual, visualTyreCompound: c.compound, tyresAgeLaps: c.laps.length,
      vehicleFiaFlags: 0, enginePowerICE: 560_000, enginePowerMGUK: 120_000, ersStoreEnergy: c.ers, ersDeployMode: 1,
    };
  }

  #damage(c: Car) {
    return { tyresWear: c.wear, tyresDamage: c.wear.map(Math.round), brakesDamage: [0, 0, 0, 0] };
  }

  #history(c: Car): Buffer {
    const best = (pick: (l: Lap) => number) =>
      c.laps.length ? c.laps.reduce((bi, l, i) => (pick(l) < pick(c.laps[bi]) ? i : bi), 0) + 1 : 0;
    const laps = c.laps.map((l) => ({
      lapTimeInMS: l.time,
      sector1TimeInMS: l.s1 % 60000, sector1TimeMinutes: Math.floor(l.s1 / 60000),
      sector2TimeInMS: l.s2 % 60000, sector2TimeMinutes: Math.floor(l.s2 / 60000),
      sector3TimeInMS: l.s3 % 60000, sector3TimeMinutes: Math.floor(l.s3 / 60000),
      lapValidBitFlags: 0x0f,
    }));
    if (!c.finished) laps.push({ lapTimeInMS: 0, sector1TimeInMS: 0, sector1TimeMinutes: 0, sector2TimeInMS: 0, sector2TimeMinutes: 0, sector3TimeInMS: 0, sector3TimeMinutes: 0, lapValidBitFlags: 0x0f });
    return encodeSessionHistory(this.#header(), {
      carIdx: c.index,
      bestLapTimeLapNum: best((l) => l.time), bestSector1LapNum: best((l) => l.s1),
      bestSector2LapNum: best((l) => l.s2), bestSector3LapNum: best((l) => l.s3),
      lapHistoryData: laps,
      tyreStintsHistoryData: [{ endLap: 255, tyreActualCompound: 18, tyreVisualCompound: c.compound }],
    });
  }

  #session(): Buffer {
    return encodeSession(this.#header(), {
      weather: 1, trackTemperature: 34, airTemperature: 23, totalLaps: this.laps, trackLength: TRACK_LENGTH,
      sessionType: 10, trackId: TRACK_ID, sessionTimeLeft: 7200, sessionDuration: 7200, pitSpeedLimit: 80,
      marshalZones: [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((zoneStart) => ({ zoneStart, zoneFlag: 0 })),
      weatherForecastSamples: [{ sessionType: 10, timeOffset: 0, weather: 1, trackTemperature: 34, airTemperature: 23, rainPercentage: 4 }],
      aiDifficulty: 90, gameMode: 4, ruleSet: 1, timeOfDay: 14 * 60, sessionLength: 3,
    });
  }

  #participants(): Buffer {
    return encodeParticipants(this.#header(), this.#cars.map((c) => ({
      aiControlled: c.index === this.player ? 0 : 1, driverId: c.index === this.player ? 255 : 100 + c.index,
      teamId: c.teamId, raceNumber: c.index + 2, nationality: 1, name: c.name, platform: 1,
    })), this.#cars.length);
  }

  #event(code: string, details?: Record<string, number>): Buffer {
    return encodeEvent(this.#header(), code, details);
  }
}
