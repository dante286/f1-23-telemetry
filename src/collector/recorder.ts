/**
 * Writes packets to disk, one folder per game session:
 *
 *   <out>/<yyyy-mm-dd_hh-mm-ss>_<sessionUID>/
 *     session-info.json     track, session type, player, packet counts
 *     <packet>.jsonl        one JSON object per packet (format jsonl)
 *     <packet>.csv          flat rows (format csv)
 *     raw.f1cap             every datagram as received (unless raw is off)
 */
import { createWriteStream, mkdirSync, writeFileSync, type WriteStream } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { PACKET_NAMES, PacketId, SESSION_TYPES, TRACKS } from '../packets/constants.ts';
import { parseHeader, type Packet } from '../packets/parse.ts';
import { CaptureWriter } from './capture.ts';
import { csvCell, packetToRows } from './csv.ts';

export type OutputFormat = 'jsonl' | 'csv';

export interface RecorderOptions {
  /** Root output folder. */
  out: string;
  /** Default ['jsonl']. */
  formats?: OutputFormat[];
  /** Packet ids to write as JSONL/CSV. Default: all. The raw capture always keeps every datagram. */
  packetIds?: Set<number>;
  /** CSV only: keep just the player's car rows. */
  playerOnly?: boolean;
  /** Keep a raw .f1cap capture. Default true. */
  raw?: boolean;
}

export interface SessionInfo {
  sessionUID: string;
  folder: string;
  startedAt: string;
  track: string | null;
  trackId: number | null;
  sessionType: string | null;
  trackLength: number | null;
  totalLaps: number | null;
  playerCarIndex: number;
  playerName: string | null;
  packets: Record<string, number>;
}

class LineFile {
  #stream: WriteStream;
  columns: string[] | null = null;
  constructor(path: string) {
    this.#stream = createWriteStream(path);
    this.#stream.on('error', (err) => console.error(`Can't write ${path}: ${err.message}`));
  }
  write(line: string): void { this.#stream.write(line + '\n'); }
  async close(): Promise<void> {
    this.#stream.end();
    await once(this.#stream, 'finish');
  }
}

class SessionFolder {
  readonly info: SessionInfo;
  readonly dir: string;
  #files = new Map<string, LineFile>();
  #capture: CaptureWriter | null;
  #infoDirty = true;

  constructor(root: string, sessionUID: string, raw: boolean) {
    const started = new Date();
    const stamp = started.toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
    const folder = `${stamp}_${sessionUID}`;
    this.dir = join(root, folder);
    mkdirSync(this.dir, { recursive: true });
    this.info = {
      sessionUID, folder, startedAt: started.toISOString(),
      track: null, trackId: null, sessionType: null, trackLength: null, totalLaps: null,
      playerCarIndex: 0, playerName: null, packets: {},
    };
    this.#capture = raw ? new CaptureWriter(join(this.dir, 'raw.f1cap')) : null;
  }

  capture(raw: Buffer, receivedAt: number): void {
    this.#capture?.write(raw, receivedAt);
  }

  file(name: string): LineFile {
    let f = this.#files.get(name);
    if (!f) {
      f = new LineFile(join(this.dir, name));
      this.#files.set(name, f);
    }
    return f;
  }

  note(packet: Packet): void {
    const name = PACKET_NAMES[packet.header.packetId];
    this.info.packets[name] = (this.info.packets[name] ?? 0) + 1;
    this.info.playerCarIndex = packet.header.playerCarIndex;
    if (packet.header.packetId === PacketId.Session) {
      const s = packet as Extract<Packet, { trackId: number; trackLength: number }>;
      if (this.info.trackId !== s.trackId) this.#infoDirty = true;
      this.info.trackId = s.trackId;
      this.info.track = TRACKS[s.trackId] ?? `Track ${s.trackId}`;
      this.info.sessionType = SESSION_TYPES[s.sessionType] ?? `Type ${s.sessionType}`;
      this.info.trackLength = s.trackLength;
      this.info.totalLaps = s.totalLaps;
    } else if (packet.header.packetId === PacketId.Participants) {
      const p = packet as Extract<Packet, { participants: unknown }>;
      const name = p.participants[packet.header.playerCarIndex]?.name || null;
      if (this.info.playerName !== name) this.#infoDirty = true;
      this.info.playerName = name;
    }
    if (this.#infoDirty) this.writeInfo();
  }

  writeInfo(): void {
    writeFileSync(join(this.dir, 'session-info.json'), JSON.stringify(this.info, null, 2) + '\n');
    this.#infoDirty = false;
  }

  async close(): Promise<void> {
    this.writeInfo();
    await Promise.all([...this.#files.values()].map((f) => f.close()));
    await this.#capture?.close();
  }
}

/** Routes packets to per-session folders and files. */
export class SessionRecorder {
  readonly options: Required<RecorderOptions>;
  #sessions = new Map<string, SessionFolder>();

  constructor(options: RecorderOptions) {
    // `??` rather than a spread, so an option passed as undefined keeps its default.
    this.options = {
      out: options.out,
      formats: options.formats ?? ['jsonl'],
      packetIds: options.packetIds ?? new Set(Object.keys(PACKET_NAMES).map(Number)),
      playerOnly: options.playerOnly ?? false,
      raw: options.raw ?? true,
    };
    mkdirSync(this.options.out, { recursive: true });
  }

  get sessions(): SessionInfo[] {
    return [...this.#sessions.values()].map((s) => s.info);
  }

  folderFor(sessionUID: string): string | undefined {
    return this.#sessions.get(sessionUID)?.dir;
  }

  #session(sessionUID: string): SessionFolder {
    let s = this.#sessions.get(sessionUID);
    if (!s) {
      s = new SessionFolder(this.options.out, sessionUID, this.options.raw);
      this.#sessions.set(sessionUID, s);
    }
    return s;
  }

  /** Keep a datagram in the raw capture, parsed or not (needs at least a header). */
  datagram(raw: Buffer, receivedAt: number): void {
    if (!this.options.raw) return;
    let uid: string;
    try {
      uid = parseHeader(raw).sessionUID;
    } catch {
      return;
    }
    this.#session(uid).capture(raw, receivedAt);
  }

  packet(packet: Packet, receivedAt: number): void {
    const s = this.#session(packet.header.sessionUID);
    s.note(packet);
    const id = packet.header.packetId;
    if (!this.options.packetIds.has(id)) return;
    const name = PACKET_NAMES[id];

    if (this.options.formats.includes('jsonl')) {
      s.file(`${name}.jsonl`).write(JSON.stringify({ receivedAt, ...packet }));
    }
    if (this.options.formats.includes('csv')) {
      const rows = packetToRows(packet, receivedAt, this.options.playerOnly);
      if (rows.length === 0) return;
      const f = s.file(`${name}.csv`);
      if (!f.columns) {
        f.columns = Object.keys(rows[0]);
        f.write(f.columns.map(csvCell).join(','));
      }
      for (const row of rows) f.write(f.columns.map((c) => csvCell(row[c])).join(','));
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.#sessions.values()].map((s) => s.close()));
  }
}
