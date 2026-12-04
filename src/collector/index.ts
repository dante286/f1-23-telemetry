/**
 * The collector as a library: a UDP listener wired to a session recorder.
 * The pit wall will run this in its own process and subscribe to `listener`
 * for live packets.
 */
import { TelemetryListener, type ListenerOptions } from './listener.ts';
import { SessionRecorder, type RecorderOptions } from './recorder.ts';
import { PACKET_NAMES } from '../packets/constants.ts';

export { TelemetryListener } from './listener.ts';
export { SessionRecorder } from './recorder.ts';
export { readCapture, CaptureWriter } from './capture.ts';

export interface CollectorOptions extends ListenerOptions {
  /** Omit to listen without writing anything. */
  record?: RecorderOptions;
}

export interface CollectorStats {
  datagrams: number;
  packets: number;
  invalid: number;
  byType: Record<string, number>;
  lastPacketAt: number | null;
  lastInvalidReason: string | null;
}

export class Collector {
  readonly listener: TelemetryListener;
  readonly recorder: SessionRecorder | null;
  readonly stats: CollectorStats = {
    datagrams: 0, packets: 0, invalid: 0, byType: {}, lastPacketAt: null, lastInvalidReason: null,
  };

  constructor(options: CollectorOptions = {}) {
    this.listener = new TelemetryListener(options);
    this.recorder = options.record ? new SessionRecorder(options.record) : null;

    this.listener.on('datagram', (raw, at) => {
      this.stats.datagrams++;
      this.recorder?.datagram(raw, at);
    });
    this.listener.on('packet', (packet, _raw, at) => {
      this.stats.packets++;
      this.stats.lastPacketAt = at;
      const name = PACKET_NAMES[packet.header.packetId];
      this.stats.byType[name] = (this.stats.byType[name] ?? 0) + 1;
      this.recorder?.packet(packet, at);
    });
    this.listener.on('invalid', (err) => {
      this.stats.invalid++;
      this.stats.lastInvalidReason = err.message;
    });
  }

  start(): Promise<void> {
    return this.listener.start();
  }

  /** Stop listening, then flush and close every file. */
  async stop(): Promise<void> {
    await this.listener.stop();
    await this.recorder?.close();
  }
}
