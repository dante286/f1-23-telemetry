/**
 * Raw capture files (.f1cap): every datagram exactly as the game sent it, with
 * the time it arrived, so a session can be replayed or re-parsed later.
 *
 *   magic   8 bytes  "F1CAP001"
 *   record  u32 LE   payload length
 *           f64 LE   received at, epoch milliseconds
 *           bytes    payload
 */
import { createWriteStream, type WriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { once } from 'node:events';

export const CAPTURE_MAGIC = Buffer.from('F1CAP001', 'ascii');

export class CaptureWriter {
  readonly path: string;
  #stream: WriteStream;

  constructor(path: string) {
    this.path = path;
    this.#stream = createWriteStream(path);
    this.#stream.write(CAPTURE_MAGIC);
  }

  write(raw: Buffer, receivedAt: number): void {
    const head = Buffer.allocUnsafe(12);
    head.writeUInt32LE(raw.length, 0);
    head.writeDoubleLE(receivedAt, 4);
    this.#stream.write(head);
    this.#stream.write(raw);
  }

  async close(): Promise<void> {
    this.#stream.end();
    await once(this.#stream, 'finish');
  }
}

export interface CaptureRecord {
  raw: Buffer;
  receivedAt: number;
}

/** Reads a capture file record by record. */
export async function* readCapture(path: string): AsyncGenerator<CaptureRecord> {
  const file = await open(path, 'r');
  try {
    const magic = Buffer.alloc(8);
    await file.read(magic, 0, 8, 0);
    if (!magic.equals(CAPTURE_MAGIC)) throw new Error(`${path} is not an F1 23 capture file`);
    let pos = 8;
    const head = Buffer.alloc(12);
    while (true) {
      const { bytesRead } = await file.read(head, 0, 12, pos);
      if (bytesRead === 0) return;
      if (bytesRead < 12) throw new Error(`${path} ends mid-record at byte ${pos}`);
      const length = head.readUInt32LE(0);
      const receivedAt = head.readDoubleLE(4);
      const raw = Buffer.alloc(length);
      const body = await file.read(raw, 0, length, pos + 12);
      if (body.bytesRead < length) throw new Error(`${path} ends mid-record at byte ${pos}`);
      yield { raw, receivedAt };
      pos += 12 + length;
    }
  } finally {
    await file.close();
  }
}
