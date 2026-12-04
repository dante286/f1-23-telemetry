import { useMemo } from 'react';
import { TP, type ReferenceMessage, type TracePoint } from '../../../protocol.ts';
import { ChannelTrace, Panel, type TraceData } from '../ds/components.tsx';
import { lapTime } from '../format.ts';

type Channel = 'speed' | 'throttle' | 'brake' | 'gear' | 'steer';

const CHANNELS: { channel: Channel; label: string; key: number; min: number; max: number; height: number; unit?: string; format?: (v: number) => string }[] = [
  { channel: 'speed', label: 'Speed', key: TP.speed, min: 0, max: 340, height: 132, unit: 'km/h' },
  { channel: 'throttle', label: 'Throttle', key: TP.throttle, min: 0, max: 1, height: 44, format: (v) => `${Math.round(v * 100)}%` },
  { channel: 'brake', label: 'Brake', key: TP.brake, min: 0, max: 1, height: 44, format: (v) => `${Math.round(v * 100)}%` },
  { channel: 'gear', label: 'Gear', key: TP.gear, min: 0, max: 8, height: 56 },
  { channel: 'steer', label: 'Steer', key: TP.steer, min: -1, max: 1, height: 44, format: (v) => v.toFixed(2) },
];

const pick = (points: TracePoint[] | undefined, key: number): TraceData => (points ?? []).map((p) => [p[TP.d], p[key]]);

export function TracePanel(props: { trace: TracePoint[]; lap: number; reference: ReferenceMessage | null; lapLength: number; position: number }) {
  const { trace, reference } = props;
  const live = useMemo(() => CHANNELS.map((c) => pick(trace, c.key)), [trace]);
  const ref = useMemo(() => CHANNELS.map((c) => pick(reference?.points, c.key)), [reference]);
  const meta = reference ? `REFERENCE L${reference.lap} · ${lapTime(reference.lapMs)}` : 'REFERENCE: FIRST VALID LAP';
  return (
    <Panel title={`Lap ${props.lap} traces`} meta={meta} className="trace-panel">
      <div className="traces">
        {CHANNELS.map((c, i) => (
          <ChannelTrace
            key={c.channel}
            channel={c.channel}
            label={c.label}
            unit={c.unit}
            data={live[i]}
            compare={reference ? ref[i] : null}
            lapLength={props.lapLength}
            min={c.min}
            max={c.max}
            height={c.height}
            format={c.format}
            marker={props.position}
            hideAxis={i < CHANNELS.length - 1}
          />
        ))}
      </div>
    </Panel>
  );
}
