import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { parsePacket, PacketError, type Packet } from '../packets/parse.ts';

export interface ListenerOptions {
  /** Default 20777, the game's default UDP port. */
  port?: number;
  /** Default 0.0.0.0 (every interface), so a console or another PC can send. */
  host?: string;
}

type Events = {
  /** Every datagram, before parsing. `receivedAt` is epoch milliseconds. */
  datagram: [raw: Buffer, receivedAt: number];
  /** A datagram that parsed as an F1 23 packet. */
  packet: [packet: Packet, raw: Buffer, receivedAt: number];
  /** A datagram that didn't parse (wrong UDP format, unknown id, truncated). */
  invalid: [error: PacketError, raw: Buffer];
  error: [error: Error];
};

/** Binds a UDP socket and emits parsed F1 23 packets. */
export class TelemetryListener extends EventEmitter<Events> {
  readonly port: number;
  readonly host: string;
  #socket: dgram.Socket | null = null;

  constructor(options: ListenerOptions = {}) {
    super();
    this.port = options.port ?? 20777;
    this.host = options.host ?? '0.0.0.0';
  }

  /** The bound port (useful when constructed with port 0). */
  get boundPort(): number {
    return this.#socket?.address().port ?? this.port;
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: false });
      this.#socket = socket;
      const onBindError = (err: Error) => {
        this.#socket = null;
        reject(err);
      };
      socket.once('error', onBindError);
      socket.on('message', (raw) => this.#onMessage(raw));
      socket.bind(this.port, this.host, () => {
        socket.off('error', onBindError);
        socket.on('error', (err) => this.emit('error', err));
        try {
          // Packets arrive in bursts each frame; a bigger buffer avoids drops.
          socket.setRecvBufferSize(4 * 1024 * 1024);
        } catch {
          // Not fatal: the OS may cap it.
        }
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    const socket = this.#socket;
    this.#socket = null;
    if (!socket) return Promise.resolve();
    return new Promise((resolve) => socket.close(() => resolve()));
  }

  #onMessage(raw: Buffer): void {
    const receivedAt = Date.now();
    this.emit('datagram', raw, receivedAt);
    let packet: Packet;
    try {
      packet = parsePacket(raw);
    } catch (err) {
      if (err instanceof PacketError) {
        this.emit('invalid', err, raw);
        return;
      }
      throw err;
    }
    this.emit('packet', packet, raw, receivedAt);
  }
}
