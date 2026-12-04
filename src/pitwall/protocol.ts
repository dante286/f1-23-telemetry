/**
 * What the Pit Wall server streams to the browser over Server-Sent Events
 * (GET /api/live). Shared by the server and the web app, so it imports nothing.
 *
 *   event: hello      HelloMessage, once on connect
 *   event: snapshot   LiveSnapshot, about 15 times a second
 *   event: trace      TraceMessage, new points of the player's current lap
 *   event: reference  ReferenceMessage, when the reference (best) lap changes
 */

export type TimingState = 'best' | 'pb' | 'none' | 'pending';
export type CollectorState = 'live' | 'waiting' | 'idle';

/** [lapDistance m, lap time ms, speed km/h, throttle 0–1, brake 0–1, gear, rpm, steer -1–1] */
export type TracePoint = [number, number, number, number, number, number, number, number];
export const TP = { d: 0, t: 1, speed: 2, throttle: 3, brake: 4, gear: 5, rpm: 6, steer: 7 } as const;

export interface CollectorStatus {
  state: CollectorState;
  udpPort: number;
  packetsPerSecond: number;
  /** Folder the session is being recorded to, if recording. */
  recording: string | null;
  ignored: number;
  ignoredReason: string | null;
}

export interface SessionSummary {
  uid: string;
  track: string;
  trackId: number;
  sessionType: string;
  trackLength: number;
  totalLaps: number;
  weather: number;
  trackTemperature: number;
  airTemperature: number;
  /** 0 none, 1 full, 2 virtual, 3 formation lap */
  safetyCarStatus: number;
  paused: boolean;
}

export interface SectorTime {
  ms: number | null;
  state: TimingState;
}

export interface PlayerState {
  index: number;
  name: string;
  position: number;
  lap: number;
  lapDistance: number;
  /** 0, 1, 2 */
  sector: number;
  currentLapMs: number;
  currentLapInvalid: boolean;
  lastLapMs: number | null;
  bestLapMs: number | null;
  /** Current lap time minus the reference lap's time at the same distance. */
  deltaMs: number | null;
  sectors: SectorTime[];
  lastSectors: SectorTime[];
  speed: number;
  gear: number;
  rpm: number;
  maxRpm: number;
  throttle: number;
  brake: number;
  clutch: number;
  steer: number;
  drs: boolean;
  drsAllowed: boolean;
  revLightsBitValue: number;
  /** Wheel arrays in packet order: RL, RR, FL, FR. */
  tyres: {
    compound: number;
    age: number;
    surface: number[];
    inner: number[];
    pressure: number[];
    wear: number[] | null;
  };
  brakesTemperature: number[];
  engineTemperature: number;
  fuelKg: number;
  fuelLaps: number;
  ersPercent: number;
  ersMode: number;
  pitStatus: number;
  penaltiesSec: number;
  warnings: number;
}

export interface TowerRow {
  index: number;
  position: number;
  code: string;
  name: string;
  teamId: number;
  /** ms behind the leader; null for the leader. */
  gapMs: number | null;
  intervalMs: number | null;
  lapsDown: number;
  lastLapMs: number | null;
  lastState: TimingState;
  bestLapMs: number | null;
  compound: number;
  tyreAge: number;
  inPit: boolean;
  finished: boolean;
  isPlayer: boolean;
}

export interface LiveSnapshot {
  serverTime: number;
  status: CollectorStatus;
  session: SessionSummary | null;
  player: PlayerState | null;
  tower: TowerRow[];
  bestLapMs: number | null;
}

export interface TraceMessage {
  lap: number;
  /** True when `points` replace the lap so far (new lap, flashback, reconnect). */
  reset: boolean;
  points: TracePoint[];
}

export interface ReferenceMessage {
  lap: number;
  lapMs: number;
  points: TracePoint[];
}

export interface HelloMessage {
  snapshot: LiveSnapshot;
  trace: TraceMessage;
  reference: ReferenceMessage | null;
}
