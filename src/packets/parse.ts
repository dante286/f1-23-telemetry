/**
 * F1 23 UDP packet parser (packet format 2023, spec v29x3).
 *
 * Field names follow the official spec with the `m_` prefix dropped and the
 * first letter lower-cased (m_engineRPM -> engineRPM). Arrays of four wheel
 * values keep the game's order: RL, RR, FL, FR.
 *
 * Per-car arrays always have 22 entries so they line up with car indices.
 * Variable-length lists (marshal zones, forecast samples, lap history, tyre
 * stints, lobby players) are trimmed to the count the packet gives.
 */
import { Reader } from './reader.ts';
import { PACKET_SIZES, PacketId } from './constants.ts';

const CARS = 22;

// ---------------------------------------------------------------- header

function header(r: Reader) {
  return {
    packetFormat: r.u16(),
    gameYear: r.u8(),
    gameMajorVersion: r.u8(),
    gameMinorVersion: r.u8(),
    packetVersion: r.u8(),
    packetId: r.u8(),
    /** 64-bit id as a decimal string (JSON has no 64-bit integers). */
    sessionUID: r.u64().toString(),
    sessionTime: r.f32(),
    frameIdentifier: r.u32(),
    overallFrameIdentifier: r.u32(),
    playerCarIndex: r.u8(),
    secondaryPlayerCarIndex: r.u8(),
  };
}
export type PacketHeader = ReturnType<typeof header>;
export const HEADER_SIZE = 29;

/** Read only the header, e.g. to route a datagram before parsing it. */
export function parseHeader(buf: Buffer): PacketHeader {
  if (buf.length < HEADER_SIZE) throw new PacketError(`datagram is ${buf.length} bytes, shorter than a header`);
  return header(new Reader(buf));
}

const wheels = (r: Reader, read: (r: Reader) => number) => r.array(4, read) as [number, number, number, number];
const f32 = (r: Reader) => r.f32();
const u8 = (r: Reader) => r.u8();
const u16 = (r: Reader) => r.u16();

// ---------------------------------------------------------------- 0 motion

function carMotion(r: Reader) {
  return {
    worldPositionX: r.f32(), worldPositionY: r.f32(), worldPositionZ: r.f32(),
    worldVelocityX: r.f32(), worldVelocityY: r.f32(), worldVelocityZ: r.f32(),
    worldForwardDirX: r.i16(), worldForwardDirY: r.i16(), worldForwardDirZ: r.i16(),
    worldRightDirX: r.i16(), worldRightDirY: r.i16(), worldRightDirZ: r.i16(),
    gForceLateral: r.f32(), gForceLongitudinal: r.f32(), gForceVertical: r.f32(),
    yaw: r.f32(), pitch: r.f32(), roll: r.f32(),
  };
}
export type CarMotionData = ReturnType<typeof carMotion>;
const motion = (r: Reader) => ({ carMotionData: r.array(CARS, carMotion) });

// ---------------------------------------------------------------- 1 session

function marshalZone(r: Reader) {
  return { zoneStart: r.f32(), zoneFlag: r.i8() };
}
function weatherForecastSample(r: Reader) {
  return {
    sessionType: r.u8(), timeOffset: r.u8(), weather: r.u8(),
    trackTemperature: r.i8(), trackTemperatureChange: r.i8(),
    airTemperature: r.i8(), airTemperatureChange: r.i8(),
    rainPercentage: r.u8(),
  };
}
function session(r: Reader) {
  const a = {
    weather: r.u8(),
    trackTemperature: r.i8(),
    airTemperature: r.i8(),
    totalLaps: r.u8(),
    trackLength: r.u16(),
    sessionType: r.u8(),
    trackId: r.i8(),
    formula: r.u8(),
    sessionTimeLeft: r.u16(),
    sessionDuration: r.u16(),
    pitSpeedLimit: r.u8(),
    gamePaused: r.u8(),
    isSpectating: r.u8(),
    spectatorCarIndex: r.u8(),
    sliProNativeSupport: r.u8(),
    numMarshalZones: r.u8(),
  };
  const marshalZones = r.array(21, marshalZone).slice(0, a.numMarshalZones);
  const b = { safetyCarStatus: r.u8(), networkGame: r.u8(), numWeatherForecastSamples: r.u8() };
  const weatherForecastSamples = r.array(56, weatherForecastSample).slice(0, b.numWeatherForecastSamples);
  return {
    ...a,
    marshalZones,
    ...b,
    weatherForecastSamples,
    forecastAccuracy: r.u8(),
    aiDifficulty: r.u8(),
    seasonLinkIdentifier: r.u32(),
    weekendLinkIdentifier: r.u32(),
    sessionLinkIdentifier: r.u32(),
    pitStopWindowIdealLap: r.u8(),
    pitStopWindowLatestLap: r.u8(),
    pitStopRejoinPosition: r.u8(),
    steeringAssist: r.u8(),
    brakingAssist: r.u8(),
    gearboxAssist: r.u8(),
    pitAssist: r.u8(),
    pitReleaseAssist: r.u8(),
    ersAssist: r.u8(),
    drsAssist: r.u8(),
    dynamicRacingLine: r.u8(),
    dynamicRacingLineType: r.u8(),
    gameMode: r.u8(),
    ruleSet: r.u8(),
    timeOfDay: r.u32(),
    sessionLength: r.u8(),
    speedUnitsLeadPlayer: r.u8(),
    temperatureUnitsLeadPlayer: r.u8(),
    speedUnitsSecondaryPlayer: r.u8(),
    temperatureUnitsSecondaryPlayer: r.u8(),
    numSafetyCarPeriods: r.u8(),
    numVirtualSafetyCarPeriods: r.u8(),
    numRedFlagPeriods: r.u8(),
  };
}
export type MarshalZone = ReturnType<typeof marshalZone>;
export type WeatherForecastSample = ReturnType<typeof weatherForecastSample>;

// ---------------------------------------------------------------- 2 lap data

function lapData(r: Reader) {
  return {
    lastLapTimeInMS: r.u32(),
    currentLapTimeInMS: r.u32(),
    sector1TimeInMS: r.u16(),
    sector1TimeMinutes: r.u8(),
    sector2TimeInMS: r.u16(),
    sector2TimeMinutes: r.u8(),
    deltaToCarInFrontInMS: r.u16(),
    deltaToRaceLeaderInMS: r.u16(),
    lapDistance: r.f32(),
    totalDistance: r.f32(),
    safetyCarDelta: r.f32(),
    carPosition: r.u8(),
    currentLapNum: r.u8(),
    pitStatus: r.u8(),
    numPitStops: r.u8(),
    sector: r.u8(),
    currentLapInvalid: r.u8(),
    penalties: r.u8(),
    totalWarnings: r.u8(),
    cornerCuttingWarnings: r.u8(),
    numUnservedDriveThroughPens: r.u8(),
    numUnservedStopGoPens: r.u8(),
    gridPosition: r.u8(),
    driverStatus: r.u8(),
    resultStatus: r.u8(),
    pitLaneTimerActive: r.u8(),
    pitLaneTimeInLaneInMS: r.u16(),
    pitStopTimerInMS: r.u16(),
    pitStopShouldServePen: r.u8(),
  };
}
export type LapData = ReturnType<typeof lapData>;
const laps = (r: Reader) => ({
  lapData: r.array(CARS, lapData),
  timeTrialPBCarIdx: r.u8(),
  timeTrialRivalCarIdx: r.u8(),
});

// ---------------------------------------------------------------- 3 event

const vehicle = (r: Reader) => ({ vehicleIdx: r.u8() });
const EVENT_DETAILS: Record<string, (r: Reader) => object> = {
  FTLP: (r) => ({ vehicleIdx: r.u8(), lapTime: r.f32() }),
  RTMT: vehicle,
  TMPT: vehicle,
  RCWN: vehicle,
  PENA: (r) => ({
    penaltyType: r.u8(), infringementType: r.u8(), vehicleIdx: r.u8(), otherVehicleIdx: r.u8(),
    time: r.u8(), lapNum: r.u8(), placesGained: r.u8(),
  }),
  SPTP: (r) => ({
    vehicleIdx: r.u8(), speed: r.f32(), isOverallFastestInSession: r.u8(), isDriverFastestInSession: r.u8(),
    fastestVehicleIdxInSession: r.u8(), fastestSpeedInSession: r.f32(),
  }),
  STLG: (r) => ({ numLights: r.u8() }),
  DTSV: vehicle,
  SGSV: vehicle,
  FLBK: (r) => ({ flashbackFrameIdentifier: r.u32(), flashbackSessionTime: r.f32() }),
  BUTN: (r) => ({ buttonStatus: r.u32() }),
  OVTK: (r) => ({ overtakingVehicleIdx: r.u8(), beingOvertakenVehicleIdx: r.u8() }),
};
function event(r: Reader) {
  const eventStringCode = r.str(4);
  const read = EVENT_DETAILS[eventStringCode];
  // SSTA, SEND, DRSE, DRSD, CHQF, LGOT, RDFL carry no details.
  return { eventStringCode, eventDetails: read ? read(r) : null };
}

// ---------------------------------------------------------------- 4 participants

function participant(r: Reader) {
  return {
    aiControlled: r.u8(),
    driverId: r.u8(),
    networkId: r.u8(),
    teamId: r.u8(),
    myTeam: r.u8(),
    raceNumber: r.u8(),
    nationality: r.u8(),
    name: r.str(48),
    yourTelemetry: r.u8(),
    showOnlineNames: r.u8(),
    platform: r.u8(),
  };
}
export type ParticipantData = ReturnType<typeof participant>;
const participants = (r: Reader) => ({ numActiveCars: r.u8(), participants: r.array(CARS, participant) });

// ---------------------------------------------------------------- 5 car setups

function carSetup(r: Reader) {
  return {
    frontWing: r.u8(), rearWing: r.u8(), onThrottle: r.u8(), offThrottle: r.u8(),
    frontCamber: r.f32(), rearCamber: r.f32(), frontToe: r.f32(), rearToe: r.f32(),
    frontSuspension: r.u8(), rearSuspension: r.u8(),
    frontAntiRollBar: r.u8(), rearAntiRollBar: r.u8(),
    frontSuspensionHeight: r.u8(), rearSuspensionHeight: r.u8(),
    brakePressure: r.u8(), brakeBias: r.u8(),
    rearLeftTyrePressure: r.f32(), rearRightTyrePressure: r.f32(),
    frontLeftTyrePressure: r.f32(), frontRightTyrePressure: r.f32(),
    ballast: r.u8(), fuelLoad: r.f32(),
  };
}
export type CarSetupData = ReturnType<typeof carSetup>;
const carSetups = (r: Reader) => ({ carSetups: r.array(CARS, carSetup) });

// ---------------------------------------------------------------- 6 car telemetry

function carTelemetry(r: Reader) {
  return {
    speed: r.u16(),
    throttle: r.f32(),
    steer: r.f32(),
    brake: r.f32(),
    clutch: r.u8(),
    gear: r.i8(),
    engineRPM: r.u16(),
    drs: r.u8(),
    revLightsPercent: r.u8(),
    revLightsBitValue: r.u16(),
    brakesTemperature: wheels(r, u16),
    tyresSurfaceTemperature: wheels(r, u8),
    tyresInnerTemperature: wheels(r, u8),
    engineTemperature: r.u16(),
    tyresPressure: wheels(r, f32),
    surfaceType: wheels(r, u8),
  };
}
export type CarTelemetryData = ReturnType<typeof carTelemetry>;
const carTelemetryPacket = (r: Reader) => ({
  carTelemetryData: r.array(CARS, carTelemetry),
  mfdPanelIndex: r.u8(),
  mfdPanelIndexSecondaryPlayer: r.u8(),
  suggestedGear: r.i8(),
});

// ---------------------------------------------------------------- 7 car status

function carStatus(r: Reader) {
  return {
    tractionControl: r.u8(),
    antiLockBrakes: r.u8(),
    fuelMix: r.u8(),
    frontBrakeBias: r.u8(),
    pitLimiterStatus: r.u8(),
    fuelInTank: r.f32(),
    fuelCapacity: r.f32(),
    fuelRemainingLaps: r.f32(),
    maxRPM: r.u16(),
    idleRPM: r.u16(),
    maxGears: r.u8(),
    drsAllowed: r.u8(),
    drsActivationDistance: r.u16(),
    actualTyreCompound: r.u8(),
    visualTyreCompound: r.u8(),
    tyresAgeLaps: r.u8(),
    vehicleFiaFlags: r.i8(),
    enginePowerICE: r.f32(),
    enginePowerMGUK: r.f32(),
    ersStoreEnergy: r.f32(),
    ersDeployMode: r.u8(),
    ersHarvestedThisLapMGUK: r.f32(),
    ersHarvestedThisLapMGUH: r.f32(),
    ersDeployedThisLap: r.f32(),
    networkPaused: r.u8(),
  };
}
export type CarStatusData = ReturnType<typeof carStatus>;
const carStatusPacket = (r: Reader) => ({ carStatusData: r.array(CARS, carStatus) });

// ---------------------------------------------------------------- 8 final classification

function finalClassification(r: Reader) {
  const a = {
    position: r.u8(),
    numLaps: r.u8(),
    gridPosition: r.u8(),
    points: r.u8(),
    numPitStops: r.u8(),
    resultStatus: r.u8(),
    bestLapTimeInMS: r.u32(),
    totalRaceTime: r.f64(),
    penaltiesTime: r.u8(),
    numPenalties: r.u8(),
    numTyreStints: r.u8(),
  };
  const n = Math.min(a.numTyreStints, 8);
  return {
    ...a,
    tyreStintsActual: r.array(8, u8).slice(0, n),
    tyreStintsVisual: r.array(8, u8).slice(0, n),
    tyreStintsEndLaps: r.array(8, u8).slice(0, n),
  };
}
export type FinalClassificationData = ReturnType<typeof finalClassification>;
const finalClassificationPacket = (r: Reader) => ({ numCars: r.u8(), classificationData: r.array(CARS, finalClassification) });

// ---------------------------------------------------------------- 9 lobby info

function lobbyPlayer(r: Reader) {
  return {
    aiControlled: r.u8(), teamId: r.u8(), nationality: r.u8(), platform: r.u8(),
    name: r.str(48), carNumber: r.u8(), readyStatus: r.u8(),
  };
}
export type LobbyInfoData = ReturnType<typeof lobbyPlayer>;
function lobbyInfo(r: Reader) {
  const numPlayers = r.u8();
  return { numPlayers, lobbyPlayers: r.array(CARS, lobbyPlayer).slice(0, numPlayers) };
}

// ---------------------------------------------------------------- 10 car damage

function carDamage(r: Reader) {
  return {
    tyresWear: wheels(r, f32),
    tyresDamage: wheels(r, u8),
    brakesDamage: wheels(r, u8),
    frontLeftWingDamage: r.u8(),
    frontRightWingDamage: r.u8(),
    rearWingDamage: r.u8(),
    floorDamage: r.u8(),
    diffuserDamage: r.u8(),
    sidepodDamage: r.u8(),
    drsFault: r.u8(),
    ersFault: r.u8(),
    gearBoxDamage: r.u8(),
    engineDamage: r.u8(),
    engineMGUHWear: r.u8(),
    engineESWear: r.u8(),
    engineCEWear: r.u8(),
    engineICEWear: r.u8(),
    engineMGUKWear: r.u8(),
    engineTCWear: r.u8(),
    engineBlown: r.u8(),
    engineSeized: r.u8(),
  };
}
export type CarDamageData = ReturnType<typeof carDamage>;
const carDamagePacket = (r: Reader) => ({ carDamageData: r.array(CARS, carDamage) });

// ---------------------------------------------------------------- 11 session history

function lapHistory(r: Reader) {
  return {
    lapTimeInMS: r.u32(),
    sector1TimeInMS: r.u16(),
    sector1TimeMinutes: r.u8(),
    sector2TimeInMS: r.u16(),
    sector2TimeMinutes: r.u8(),
    sector3TimeInMS: r.u16(),
    sector3TimeMinutes: r.u8(),
    /** 0x01 lap valid, 0x02 sector 1 valid, 0x04 sector 2 valid, 0x08 sector 3 valid */
    lapValidBitFlags: r.u8(),
  };
}
function tyreStintHistory(r: Reader) {
  return { endLap: r.u8(), tyreActualCompound: r.u8(), tyreVisualCompound: r.u8() };
}
export type LapHistoryData = ReturnType<typeof lapHistory>;
export type TyreStintHistoryData = ReturnType<typeof tyreStintHistory>;
function sessionHistory(r: Reader) {
  const a = {
    carIdx: r.u8(),
    numLaps: r.u8(),
    numTyreStints: r.u8(),
    bestLapTimeLapNum: r.u8(),
    bestSector1LapNum: r.u8(),
    bestSector2LapNum: r.u8(),
    bestSector3LapNum: r.u8(),
  };
  return {
    ...a,
    lapHistoryData: r.array(100, lapHistory).slice(0, a.numLaps),
    tyreStintsHistoryData: r.array(8, tyreStintHistory).slice(0, a.numTyreStints),
  };
}

// ---------------------------------------------------------------- 12 tyre sets

function tyreSet(r: Reader) {
  return {
    actualTyreCompound: r.u8(),
    visualTyreCompound: r.u8(),
    wear: r.u8(),
    available: r.u8(),
    recommendedSession: r.u8(),
    lifeSpan: r.u8(),
    usableLife: r.u8(),
    lapDeltaTime: r.i16(),
    fitted: r.u8(),
  };
}
export type TyreSetData = ReturnType<typeof tyreSet>;
const tyreSets = (r: Reader) => ({ carIdx: r.u8(), tyreSetData: r.array(20, tyreSet), fittedIdx: r.u8() });

// ---------------------------------------------------------------- 13 motion ex (player car only)

function motionEx(r: Reader) {
  return {
    suspensionPosition: wheels(r, f32),
    suspensionVelocity: wheels(r, f32),
    suspensionAcceleration: wheels(r, f32),
    wheelSpeed: wheels(r, f32),
    wheelSlipRatio: wheels(r, f32),
    wheelSlipAngle: wheels(r, f32),
    wheelLatForce: wheels(r, f32),
    wheelLongForce: wheels(r, f32),
    heightOfCOGAboveGround: r.f32(),
    localVelocityX: r.f32(), localVelocityY: r.f32(), localVelocityZ: r.f32(),
    angularVelocityX: r.f32(), angularVelocityY: r.f32(), angularVelocityZ: r.f32(),
    angularAccelerationX: r.f32(), angularAccelerationY: r.f32(), angularAccelerationZ: r.f32(),
    frontWheelsAngle: r.f32(),
    wheelVertForce: wheels(r, f32),
  };
}

// ---------------------------------------------------------------- dispatch

const BODIES = {
  [PacketId.Motion]: motion,
  [PacketId.Session]: session,
  [PacketId.LapData]: laps,
  [PacketId.Event]: event,
  [PacketId.Participants]: participants,
  [PacketId.CarSetups]: carSetups,
  [PacketId.CarTelemetry]: carTelemetryPacket,
  [PacketId.CarStatus]: carStatusPacket,
  [PacketId.FinalClassification]: finalClassificationPacket,
  [PacketId.LobbyInfo]: lobbyInfo,
  [PacketId.CarDamage]: carDamagePacket,
  [PacketId.SessionHistory]: sessionHistory,
  [PacketId.TyreSets]: tyreSets,
  [PacketId.MotionEx]: motionEx,
} as const;

type Bodies = typeof BODIES;
type WithHeader<Id extends keyof Bodies> = { header: PacketHeader & { packetId: Id } } & ReturnType<Bodies[Id]>;

export type PacketMotionData = WithHeader<typeof PacketId.Motion>;
export type PacketSessionData = WithHeader<typeof PacketId.Session>;
export type PacketLapData = WithHeader<typeof PacketId.LapData>;
export type PacketEventData = WithHeader<typeof PacketId.Event>;
export type PacketParticipantsData = WithHeader<typeof PacketId.Participants>;
export type PacketCarSetupData = WithHeader<typeof PacketId.CarSetups>;
export type PacketCarTelemetryData = WithHeader<typeof PacketId.CarTelemetry>;
export type PacketCarStatusData = WithHeader<typeof PacketId.CarStatus>;
export type PacketFinalClassificationData = WithHeader<typeof PacketId.FinalClassification>;
export type PacketLobbyInfoData = WithHeader<typeof PacketId.LobbyInfo>;
export type PacketCarDamageData = WithHeader<typeof PacketId.CarDamage>;
export type PacketSessionHistoryData = WithHeader<typeof PacketId.SessionHistory>;
export type PacketTyreSetsData = WithHeader<typeof PacketId.TyreSets>;
export type PacketMotionExData = WithHeader<typeof PacketId.MotionEx>;

export type Packet =
  | PacketMotionData | PacketSessionData | PacketLapData | PacketEventData | PacketParticipantsData
  | PacketCarSetupData | PacketCarTelemetryData | PacketCarStatusData | PacketFinalClassificationData
  | PacketLobbyInfoData | PacketCarDamageData | PacketSessionHistoryData | PacketTyreSetsData | PacketMotionExData;

export class PacketError extends Error {
  override name = 'PacketError';
}

/**
 * Parse one UDP datagram from F1 23. Throws PacketError when the datagram is
 * not a 2023-format packet or is shorter than its type requires.
 */
export function parsePacket(buf: Buffer): Packet {
  const h = parseHeader(buf);
  if (h.packetFormat !== 2023) {
    throw new PacketError(`packet format ${h.packetFormat} is not supported; set the game's UDP Format to 2023`);
  }
  const read = BODIES[h.packetId as keyof Bodies];
  if (!read) throw new PacketError(`unknown packet id ${h.packetId}`);
  const expected = PACKET_SIZES[h.packetId];
  if (buf.length < expected) {
    throw new PacketError(`packet id ${h.packetId} is ${buf.length} bytes, expected ${expected}`);
  }
  const r = new Reader(buf, HEADER_SIZE);
  return { header: h, ...read(r) } as Packet;
}
