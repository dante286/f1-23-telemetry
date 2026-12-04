/** Packet ids from the F1 23 UDP spec. */
export const PacketId = {
  Motion: 0,
  Session: 1,
  LapData: 2,
  Event: 3,
  Participants: 4,
  CarSetups: 5,
  CarTelemetry: 6,
  CarStatus: 7,
  FinalClassification: 8,
  LobbyInfo: 9,
  CarDamage: 10,
  SessionHistory: 11,
  TyreSets: 12,
  MotionEx: 13,
} as const;
export type PacketId = (typeof PacketId)[keyof typeof PacketId];

/** Datagram sizes in bytes, header included, from the spec. */
export const PACKET_SIZES: Record<number, number> = {
  0: 1349,
  1: 644,
  2: 1131,
  3: 45,
  4: 1306,
  5: 1107,
  6: 1352,
  7: 1239,
  8: 1020,
  9: 1218,
  10: 953,
  11: 1460,
  12: 231,
  13: 217,
};

/** Short names, used for output file names. */
export const PACKET_NAMES: Record<number, string> = {
  0: 'motion',
  1: 'session',
  2: 'lap_data',
  3: 'event',
  4: 'participants',
  5: 'car_setups',
  6: 'car_telemetry',
  7: 'car_status',
  8: 'final_classification',
  9: 'lobby_info',
  10: 'car_damage',
  11: 'session_history',
  12: 'tyre_sets',
  13: 'motion_ex',
};

export const PACKET_IDS_BY_NAME: Record<string, number> = Object.fromEntries(
  Object.entries(PACKET_NAMES).map(([id, name]) => [name, Number(id)]),
);

export const EVENT_CODES: Record<string, string> = {
  SSTA: 'Session started',
  SEND: 'Session ended',
  FTLP: 'Fastest lap',
  RTMT: 'Retirement',
  DRSE: 'DRS enabled',
  DRSD: 'DRS disabled',
  TMPT: 'Team mate in pits',
  CHQF: 'Chequered flag',
  RCWN: 'Race winner',
  PENA: 'Penalty issued',
  SPTP: 'Speed trap triggered',
  STLG: 'Start lights',
  LGOT: 'Lights out',
  DTSV: 'Drive through served',
  SGSV: 'Stop go served',
  FLBK: 'Flashback',
  BUTN: 'Button status',
  RDFL: 'Red flag',
  OVTK: 'Overtake',
};

export const TRACKS: Record<number, string> = {
  0: 'Melbourne', 1: 'Paul Ricard', 2: 'Shanghai', 3: 'Sakhir', 4: 'Catalunya', 5: 'Monaco',
  6: 'Montreal', 7: 'Silverstone', 8: 'Hockenheim', 9: 'Hungaroring', 10: 'Spa', 11: 'Monza',
  12: 'Singapore', 13: 'Suzuka', 14: 'Abu Dhabi', 15: 'Texas', 16: 'Brazil', 17: 'Austria',
  18: 'Sochi', 19: 'Mexico', 20: 'Baku', 21: 'Sakhir Short', 22: 'Silverstone Short',
  23: 'Texas Short', 24: 'Suzuka Short', 25: 'Hanoi', 26: 'Zandvoort', 27: 'Imola',
  28: 'Portimao', 29: 'Jeddah', 30: 'Miami', 31: 'Las Vegas', 32: 'Losail',
};

export const SESSION_TYPES: Record<number, string> = {
  0: 'Unknown', 1: 'P1', 2: 'P2', 3: 'P3', 4: 'Short P', 5: 'Q1', 6: 'Q2', 7: 'Q3',
  8: 'Short Q', 9: 'OSQ', 10: 'Race', 11: 'Race 2', 12: 'Race 3', 13: 'Time Trial',
};

/** Visual tyre compounds (what the HUD shows). */
export const VISUAL_COMPOUNDS: Record<number, string> = {
  16: 'soft', 17: 'medium', 18: 'hard', 7: 'inter', 8: 'wet',
};

/** Order of every four-wheel array in the packets. */
export const WHEEL_ORDER = ['RL', 'RR', 'FL', 'FR'] as const;
