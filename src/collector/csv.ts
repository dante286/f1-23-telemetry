/**
 * Turns packets into flat CSV rows.
 *
 * Packets with a per-car (or per-lap, per-tyre-set) array become one row per
 * entry; every other field repeats on each row. Wheel arrays become four
 * columns suffixed _RL, _RR, _FL, _FR. Other lists and nested objects go in one
 * cell as JSON, so the columns of a packet type never change.
 */
import { PacketId, WHEEL_ORDER } from '../packets/constants.ts';
import type { Packet, PacketHeader } from '../packets/parse.ts';

type Row = Record<string, string | number | null>;

/** For each packet type: the list that becomes rows, and the row index column. */
const ROW_LISTS: Record<number, { key: string; index: string; perCar: boolean }> = {
  [PacketId.Motion]: { key: 'carMotionData', index: 'carIndex', perCar: true },
  [PacketId.LapData]: { key: 'lapData', index: 'carIndex', perCar: true },
  [PacketId.Participants]: { key: 'participants', index: 'carIndex', perCar: true },
  [PacketId.CarSetups]: { key: 'carSetups', index: 'carIndex', perCar: true },
  [PacketId.CarTelemetry]: { key: 'carTelemetryData', index: 'carIndex', perCar: true },
  [PacketId.CarStatus]: { key: 'carStatusData', index: 'carIndex', perCar: true },
  [PacketId.FinalClassification]: { key: 'classificationData', index: 'carIndex', perCar: true },
  [PacketId.CarDamage]: { key: 'carDamageData', index: 'carIndex', perCar: true },
  [PacketId.LobbyInfo]: { key: 'lobbyPlayers', index: 'playerIndex', perCar: false },
  [PacketId.SessionHistory]: { key: 'lapHistoryData', index: 'lapIndex', perCar: false },
  [PacketId.TyreSets]: { key: 'tyreSetData', index: 'setIndex', perCar: false },
};

const HEADER_COLUMNS: (keyof PacketHeader)[] = [
  'sessionUID', 'sessionTime', 'frameIdentifier', 'overallFrameIdentifier', 'playerCarIndex',
];

function flattenInto(row: Row, obj: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(obj)) {
    if (Array.isArray(value)) {
      if (value.length === 4 && value.every((v) => typeof v === 'number') && isWheelField(key)) {
        value.forEach((v, i) => { row[`${key}_${WHEEL_ORDER[i]}`] = v as number; });
      } else {
        row[key] = JSON.stringify(value);
      }
    } else if (value !== null && typeof value === 'object') {
      row[key] = JSON.stringify(value);
    } else {
      row[key] = value as string | number | null;
    }
  }
}

const NOT_WHEELS = new Set(['tyreStintsActual', 'tyreStintsVisual', 'tyreStintsEndLaps']);
const isWheelField = (key: string) => !NOT_WHEELS.has(key);

/**
 * Rows for one packet. With `playerOnly`, per-car packets keep only the
 * player's car, and session history / tyre sets only the player's car's.
 */
export function packetToRows(packet: Packet, receivedAt: number, playerOnly = false): Row[] {
  const { header, ...body } = packet as Packet & Record<string, unknown>;
  const base: Row = { receivedAt };
  for (const c of HEADER_COLUMNS) base[c] = header[c];

  const list = ROW_LISTS[header.packetId];
  if (!list) {
    const row = { ...base };
    flattenInto(row, body);
    return [row];
  }

  const { [list.key]: items, ...rest } = body as Record<string, unknown>;
  if (playerOnly && !list.perCar && 'carIdx' in rest && rest.carIdx !== header.playerCarIndex) return [];
  const shared: Row = { ...base };
  flattenInto(shared, rest);

  const rows: Row[] = [];
  (items as Record<string, unknown>[]).forEach((item, i) => {
    if (playerOnly && list.perCar && i !== header.playerCarIndex) return;
    const row: Row = { ...shared, [list.index]: i };
    if (list.perCar) row.isPlayer = i === header.playerCarIndex ? 1 : 0;
    flattenInto(row, item);
    rows.push(row);
  });
  return rows;
}

export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
