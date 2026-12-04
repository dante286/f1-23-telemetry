/**
 * Encoders for the packet types the simulator sends: the parser in reverse.
 * Each takes the parsed shape (any field may be left out and is written as 0)
 * and returns a datagram of the spec's size. Round-trip tests keep the two in step.
 */
import { PACKET_SIZES, PacketId } from '../packets/constants.ts';
import type {
  CarDamageData, CarStatusData, CarTelemetryData, LapData, LapHistoryData, ParticipantData,
  PacketHeader, TyreStintHistoryData, WeatherForecastSample, MarshalZone,
} from '../packets/parse.ts';

type Partialish<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? Partialish<U>[] | U[] : T[K] extends object ? Partialish<T[K]> : T[K] };

class Writer {
  readonly buf: Buffer;
  offset = 0;
  constructor(size: number) { this.buf = Buffer.alloc(size); }
  u8(v = 0) { this.buf.writeUInt8(v & 0xff, this.offset); this.offset += 1; }
  i8(v = 0) { this.buf.writeInt8(v, this.offset); this.offset += 1; }
  u16(v = 0) { this.buf.writeUInt16LE(v, this.offset); this.offset += 2; }
  i16(v = 0) { this.buf.writeInt16LE(v, this.offset); this.offset += 2; }
  u32(v = 0) { this.buf.writeUInt32LE(v >>> 0, this.offset); this.offset += 4; }
  u64(v: string | bigint = 0n) { this.buf.writeBigUInt64LE(BigInt(v), this.offset); this.offset += 8; }
  f32(v = 0) { this.buf.writeFloatLE(v, this.offset); this.offset += 4; }
  f64(v = 0) { this.buf.writeDoubleLE(v, this.offset); this.offset += 8; }
  str(v = '', size: number) { Buffer.from(v, 'utf8').subarray(0, size - 1).copy(this.buf, this.offset); this.offset += size; }
  /** Write up to `count` items, then skip the rest of the fixed-size array (left as zeros). */
  array<T>(items: T[] | undefined, count: number, itemSize: number, write: (item: T) => void) {
    const list = (items ?? []).slice(0, count);
    for (const item of list) write(item);
    this.offset += (count - list.length) * itemSize;
  }
}

export type HeaderInput = Partialish<PacketHeader>;

function header(w: Writer, h: HeaderInput, packetId: number) {
  w.u16(2023); w.u8(23); w.u8(h.gameMajorVersion ?? 1); w.u8(h.gameMinorVersion ?? 0); w.u8(1); w.u8(packetId);
  w.u64(h.sessionUID ?? '0'); w.f32(h.sessionTime); w.u32(h.frameIdentifier); w.u32(h.overallFrameIdentifier ?? h.frameIdentifier);
  w.u8(h.playerCarIndex); w.u8(h.secondaryPlayerCarIndex ?? 255);
}

function start(id: number, h: HeaderInput) {
  const w = new Writer(PACKET_SIZES[id]);
  header(w, h, id);
  return w;
}

const wheels = (w: Writer, v: number[] | undefined, write: (n: number) => void) => {
  for (let i = 0; i < 4; i++) write.call(w, v?.[i] ?? 0);
};

// ---------------------------------------------------------------- 1 session

export interface SessionInput {
  weather?: number; trackTemperature?: number; airTemperature?: number; totalLaps?: number; trackLength?: number;
  sessionType?: number; trackId?: number; formula?: number; sessionTimeLeft?: number; sessionDuration?: number;
  pitSpeedLimit?: number; gamePaused?: number; safetyCarStatus?: number; networkGame?: number;
  marshalZones?: Partialish<MarshalZone>[]; weatherForecastSamples?: Partialish<WeatherForecastSample>[];
  aiDifficulty?: number; pitStopWindowIdealLap?: number; pitStopWindowLatestLap?: number; pitStopRejoinPosition?: number;
  gameMode?: number; ruleSet?: number; timeOfDay?: number; sessionLength?: number;
  speedUnitsLeadPlayer?: number; temperatureUnitsLeadPlayer?: number;
}

export function encodeSession(h: HeaderInput, s: SessionInput): Buffer {
  const w = start(PacketId.Session, h);
  w.u8(s.weather); w.i8(s.trackTemperature); w.i8(s.airTemperature); w.u8(s.totalLaps); w.u16(s.trackLength);
  w.u8(s.sessionType); w.i8(s.trackId); w.u8(s.formula); w.u16(s.sessionTimeLeft); w.u16(s.sessionDuration);
  w.u8(s.pitSpeedLimit); w.u8(s.gamePaused); w.u8(0); w.u8(255); w.u8(0);
  const zones = s.marshalZones ?? [];
  w.u8(Math.min(zones.length, 21));
  w.array(zones, 21, 5, (z) => { w.f32(z.zoneStart); w.i8(z.zoneFlag); });
  w.u8(s.safetyCarStatus); w.u8(s.networkGame);
  const samples = s.weatherForecastSamples ?? [];
  w.u8(Math.min(samples.length, 56));
  w.array(samples, 56, 8, (f) => {
    w.u8(f.sessionType); w.u8(f.timeOffset); w.u8(f.weather); w.i8(f.trackTemperature); w.i8(f.trackTemperatureChange);
    w.i8(f.airTemperature); w.i8(f.airTemperatureChange); w.u8(f.rainPercentage);
  });
  w.u8(0); w.u8(s.aiDifficulty); w.u32(0); w.u32(0); w.u32(0);
  w.u8(s.pitStopWindowIdealLap); w.u8(s.pitStopWindowLatestLap); w.u8(s.pitStopRejoinPosition);
  for (let i = 0; i < 9; i++) w.u8(0); // assists, racing line
  w.u8(s.gameMode); w.u8(s.ruleSet); w.u32(s.timeOfDay); w.u8(s.sessionLength);
  w.u8(s.speedUnitsLeadPlayer ?? 1); w.u8(s.temperatureUnitsLeadPlayer); w.u8(1); w.u8(0); w.u8(0); w.u8(0); w.u8(0);
  return w.buf;
}

// ---------------------------------------------------------------- 2 lap data

export function encodeLapData(h: HeaderInput, cars: Partialish<LapData>[]): Buffer {
  const w = start(PacketId.LapData, h);
  w.array(cars, 22, 50, (c) => {
    w.u32(c.lastLapTimeInMS); w.u32(c.currentLapTimeInMS);
    w.u16(c.sector1TimeInMS); w.u8(c.sector1TimeMinutes); w.u16(c.sector2TimeInMS); w.u8(c.sector2TimeMinutes);
    w.u16(c.deltaToCarInFrontInMS); w.u16(c.deltaToRaceLeaderInMS);
    w.f32(c.lapDistance); w.f32(c.totalDistance); w.f32(c.safetyCarDelta);
    w.u8(c.carPosition); w.u8(c.currentLapNum); w.u8(c.pitStatus); w.u8(c.numPitStops); w.u8(c.sector);
    w.u8(c.currentLapInvalid); w.u8(c.penalties); w.u8(c.totalWarnings); w.u8(c.cornerCuttingWarnings);
    w.u8(c.numUnservedDriveThroughPens); w.u8(c.numUnservedStopGoPens); w.u8(c.gridPosition);
    w.u8(c.driverStatus); w.u8(c.resultStatus); w.u8(c.pitLaneTimerActive);
    w.u16(c.pitLaneTimeInLaneInMS); w.u16(c.pitStopTimerInMS); w.u8(c.pitStopShouldServePen);
  });
  w.u8(255); w.u8(255);
  return w.buf;
}

// ---------------------------------------------------------------- 3 event

export function encodeEvent(h: HeaderInput, code: string, details?: Record<string, number>): Buffer {
  const w = start(PacketId.Event, h);
  w.str(code, 5); w.offset = 33; // four bytes, no terminator
  const d = details ?? {};
  switch (code) {
    case 'FTLP': w.u8(d.vehicleIdx); w.f32(d.lapTime); break;
    case 'RTMT': case 'TMPT': case 'RCWN': case 'DTSV': case 'SGSV': w.u8(d.vehicleIdx); break;
    case 'PENA':
      w.u8(d.penaltyType); w.u8(d.infringementType); w.u8(d.vehicleIdx); w.u8(d.otherVehicleIdx);
      w.u8(d.time); w.u8(d.lapNum); w.u8(d.placesGained); break;
    case 'SPTP':
      w.u8(d.vehicleIdx); w.f32(d.speed); w.u8(d.isOverallFastestInSession); w.u8(d.isDriverFastestInSession);
      w.u8(d.fastestVehicleIdxInSession); w.f32(d.fastestSpeedInSession); break;
    case 'STLG': w.u8(d.numLights); break;
    case 'FLBK': w.u32(d.flashbackFrameIdentifier); w.f32(d.flashbackSessionTime); break;
    case 'BUTN': w.u32(d.buttonStatus); break;
    case 'OVTK': w.u8(d.overtakingVehicleIdx); w.u8(d.beingOvertakenVehicleIdx); break;
  }
  return w.buf;
}

// ---------------------------------------------------------------- 4 participants

export function encodeParticipants(h: HeaderInput, cars: Partialish<ParticipantData>[], numActiveCars = cars.length): Buffer {
  const w = start(PacketId.Participants, h);
  w.u8(numActiveCars);
  w.array(cars, 22, 58, (p) => {
    w.u8(p.aiControlled); w.u8(p.driverId); w.u8(p.networkId); w.u8(p.teamId); w.u8(p.myTeam);
    w.u8(p.raceNumber); w.u8(p.nationality); w.str(p.name, 48); w.u8(p.yourTelemetry ?? 1); w.u8(p.showOnlineNames); w.u8(p.platform);
  });
  return w.buf;
}

// ---------------------------------------------------------------- 6 car telemetry

export function encodeCarTelemetry(h: HeaderInput, cars: Partialish<CarTelemetryData>[], suggestedGear = 0): Buffer {
  const w = start(PacketId.CarTelemetry, h);
  w.array(cars, 22, 60, (c) => {
    w.u16(c.speed); w.f32(c.throttle); w.f32(c.steer); w.f32(c.brake); w.u8(c.clutch); w.i8(c.gear);
    w.u16(c.engineRPM); w.u8(c.drs); w.u8(c.revLightsPercent); w.u16(c.revLightsBitValue);
    wheels(w, c.brakesTemperature as number[], w.u16); wheels(w, c.tyresSurfaceTemperature as number[], w.u8);
    wheels(w, c.tyresInnerTemperature as number[], w.u8); w.u16(c.engineTemperature);
    wheels(w, c.tyresPressure as number[], w.f32); wheels(w, c.surfaceType as number[], w.u8);
  });
  w.u8(255); w.u8(255); w.i8(suggestedGear);
  return w.buf;
}

// ---------------------------------------------------------------- 7 car status

export function encodeCarStatus(h: HeaderInput, cars: Partialish<CarStatusData>[]): Buffer {
  const w = start(PacketId.CarStatus, h);
  w.array(cars, 22, 55, (c) => {
    w.u8(c.tractionControl); w.u8(c.antiLockBrakes); w.u8(c.fuelMix); w.u8(c.frontBrakeBias); w.u8(c.pitLimiterStatus);
    w.f32(c.fuelInTank); w.f32(c.fuelCapacity); w.f32(c.fuelRemainingLaps); w.u16(c.maxRPM); w.u16(c.idleRPM);
    w.u8(c.maxGears); w.u8(c.drsAllowed); w.u16(c.drsActivationDistance); w.u8(c.actualTyreCompound);
    w.u8(c.visualTyreCompound); w.u8(c.tyresAgeLaps); w.i8(c.vehicleFiaFlags); w.f32(c.enginePowerICE);
    w.f32(c.enginePowerMGUK); w.f32(c.ersStoreEnergy); w.u8(c.ersDeployMode); w.f32(c.ersHarvestedThisLapMGUK);
    w.f32(c.ersHarvestedThisLapMGUH); w.f32(c.ersDeployedThisLap); w.u8(c.networkPaused);
  });
  return w.buf;
}

// ---------------------------------------------------------------- 10 car damage

export function encodeCarDamage(h: HeaderInput, cars: Partialish<CarDamageData>[]): Buffer {
  const w = start(PacketId.CarDamage, h);
  w.array(cars, 22, 42, (c) => {
    wheels(w, c.tyresWear as number[], w.f32); wheels(w, c.tyresDamage as number[], w.u8); wheels(w, c.brakesDamage as number[], w.u8);
    w.u8(c.frontLeftWingDamage); w.u8(c.frontRightWingDamage); w.u8(c.rearWingDamage); w.u8(c.floorDamage);
    w.u8(c.diffuserDamage); w.u8(c.sidepodDamage); w.u8(c.drsFault); w.u8(c.ersFault); w.u8(c.gearBoxDamage);
    w.u8(c.engineDamage); w.u8(c.engineMGUHWear); w.u8(c.engineESWear); w.u8(c.engineCEWear); w.u8(c.engineICEWear);
    w.u8(c.engineMGUKWear); w.u8(c.engineTCWear); w.u8(c.engineBlown); w.u8(c.engineSeized);
  });
  return w.buf;
}

// ---------------------------------------------------------------- 11 session history

export interface SessionHistoryInput {
  carIdx: number;
  bestLapTimeLapNum?: number; bestSector1LapNum?: number; bestSector2LapNum?: number; bestSector3LapNum?: number;
  lapHistoryData: Partialish<LapHistoryData>[];
  tyreStintsHistoryData?: Partialish<TyreStintHistoryData>[];
}

export function encodeSessionHistory(h: HeaderInput, s: SessionHistoryInput): Buffer {
  const w = start(PacketId.SessionHistory, h);
  const laps = s.lapHistoryData.slice(0, 100);
  const stints = (s.tyreStintsHistoryData ?? []).slice(0, 8);
  w.u8(s.carIdx); w.u8(laps.length); w.u8(stints.length);
  w.u8(s.bestLapTimeLapNum); w.u8(s.bestSector1LapNum); w.u8(s.bestSector2LapNum); w.u8(s.bestSector3LapNum);
  w.array(laps, 100, 14, (l) => {
    w.u32(l.lapTimeInMS); w.u16(l.sector1TimeInMS); w.u8(l.sector1TimeMinutes); w.u16(l.sector2TimeInMS);
    w.u8(l.sector2TimeMinutes); w.u16(l.sector3TimeInMS); w.u8(l.sector3TimeMinutes); w.u8(l.lapValidBitFlags);
  });
  w.array(stints, 8, 3, (t) => { w.u8(t.endLap); w.u8(t.tyreActualCompound); w.u8(t.tyreVisualCompound); });
  return w.buf;
}
