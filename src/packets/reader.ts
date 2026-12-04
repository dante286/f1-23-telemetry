/**
 * A little-endian cursor over one UDP datagram. Every read advances the cursor.
 * Floats are returned at float32 precision in their shortest decimal form
 * (20.3, not 20.299999237060547), so JSON and CSV output stays readable.
 */
export class Reader {
  readonly buf: Buffer;
  offset: number;

  constructor(buf: Buffer, offset = 0) {
    this.buf = buf;
    this.offset = offset;
  }

  u8(): number { const v = this.buf.readUInt8(this.offset); this.offset += 1; return v; }
  i8(): number { const v = this.buf.readInt8(this.offset); this.offset += 1; return v; }
  u16(): number { const v = this.buf.readUInt16LE(this.offset); this.offset += 2; return v; }
  i16(): number { const v = this.buf.readInt16LE(this.offset); this.offset += 2; return v; }
  u32(): number { const v = this.buf.readUInt32LE(this.offset); this.offset += 4; return v; }
  u64(): bigint { const v = this.buf.readBigUInt64LE(this.offset); this.offset += 8; return v; }
  f32(): number { const v = this.buf.readFloatLE(this.offset); this.offset += 4; return shortestFloat32(v); }
  f64(): number { const v = this.buf.readDoubleLE(this.offset); this.offset += 8; return v; }

  /** A fixed-size, null-terminated UTF-8 string field. */
  str(size: number): string {
    const bytes = this.buf.subarray(this.offset, this.offset + size);
    this.offset += size;
    const end = bytes.indexOf(0);
    return bytes.toString('utf8', 0, end === -1 ? size : end);
  }

  array<T>(count: number, read: (r: Reader) => T): T[] {
    const out = new Array<T>(count);
    for (let i = 0; i < count; i++) out[i] = read(this);
    return out;
  }

  skip(bytes: number): void { this.offset += bytes; }
}

/** The shortest decimal that reads back as the same float32 value. */
export function shortestFloat32(v: number): number {
  if (!Number.isFinite(v) || v === 0) return v;
  for (let p = 1; p < 9; p++) {
    const candidate = Number(v.toPrecision(p));
    if (Math.fround(candidate) === v) return candidate;
  }
  return Number(v.toPrecision(9));
}
