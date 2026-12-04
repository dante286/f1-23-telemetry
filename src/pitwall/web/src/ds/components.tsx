/**
 * The F1 23 Telemetry Design System components (window.F1T in the design
 * system), as typed React modules. Same markup and class names, so ds.css
 * styles them; see the design system for guidelines.
 */
import { memo, useMemo, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v || 0);

// ---------------------------------------------------------------- Panel

export function Panel(props: { title?: ReactNode; meta?: ReactNode; className?: string; children?: ReactNode }) {
  return (
    <section className={cx('f1t-panel', props.className)}>
      {(props.title || props.meta) && (
        <header className="f1t-panel-head">
          <h3 className="f1t-panel-title">{props.title}</h3>
          {props.meta && <div className="f1t-panel-meta">{props.meta}</div>}
        </header>
      )}
      <div className="f1t-panel-body">{props.children}</div>
    </section>
  );
}

// ---------------------------------------------------------------- Readout

export function Readout(props: { value: ReactNode; label?: string; unit?: string; size?: 'xl' | 'lg' | 'md'; tone?: string | null; className?: string }) {
  return (
    <div className={cx('f1t-readout', `f1t-readout-${props.size ?? 'lg'}`, props.className)}>
      {props.label && <div className="f1t-label">{props.label}</div>}
      <div className="f1t-readout-row">
        <span className="f1t-readout-value" style={props.tone ? { color: `var(--${props.tone})` } : undefined}>{props.value}</span>
        {props.unit && <span className="f1t-readout-unit">{props.unit}</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- PedalBars

function Bar({ name, label, value }: { name: string; label: string; value: number }) {
  const v = clamp01(value);
  return (
    <div className="f1t-pedal">
      <div className="f1t-pedal-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
        <div className="f1t-pedal-fill" style={{ height: `${v * 100}%`, background: `var(--ch-${name})` }} />
      </div>
      <div className="f1t-pedal-num">{Math.round(v * 100)}%</div>
      <div className="f1t-label">{label}</div>
    </div>
  );
}

export function PedalBars(props: { throttle: number; brake: number; clutch?: number; height?: number; className?: string }) {
  return (
    <div className={cx('f1t-pedals', props.className)} style={props.height ? ({ '--f1t-pedal-h': `${props.height}px` } as CSSProperties) : undefined}>
      <Bar name="throttle" label="THR" value={props.throttle} />
      <Bar name="brake" label="BRK" value={props.brake} />
      {props.clutch != null && <Bar name="compare" label="CLU" value={props.clutch / 100} />}
    </div>
  );
}

// ---------------------------------------------------------------- RevLights

export function RevLights(props: { bits?: number; percent?: number; className?: string }) {
  const lit = (i: number) =>
    props.bits != null ? ((props.bits >> i) & 1) === 1 : i < Math.round(clamp01((props.percent ?? 0) / 100) * 15);
  let count = 0;
  const leds = Array.from({ length: 15 }, (_, i) => {
    const on = lit(i);
    if (on) count++;
    const tone = i < 5 ? 'rev-green' : i < 10 ? 'rev-red' : 'rev-blue';
    return <span key={i} className="f1t-led" style={{ background: on ? `var(--${tone})` : 'var(--rev-off)' }} />;
  });
  return (
    <div className={cx('f1t-rev', props.className)} role="meter" aria-label="Rev lights" aria-valuemin={0} aria-valuemax={15} aria-valuenow={count}>
      {leds}
    </div>
  );
}

// ---------------------------------------------------------------- ChannelTrace

export type TraceData = Array<[number, number]>;

function toPath(data: TraceData, lapLength: number, min: number, max: number): string {
  let d = '';
  const span = max - min || 1;
  for (let i = 0; i < data.length; i++) {
    const x = (data[i][0] / lapLength) * 1000;
    const y = 100 - ((data[i][1] - min) / span) * 100;
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(2)}`;
  }
  return d;
}

const ComparePath = memo(function ComparePath({ data, lapLength, min, max }: { data: TraceData; lapLength: number; min: number; max: number }) {
  const d = useMemo(() => toPath(data, lapLength, min, max), [data, lapLength, min, max]);
  return <path d={d} className="f1t-trace-compare" vectorEffect="non-scaling-stroke" />;
});

export interface ChannelTraceProps {
  channel: 'speed' | 'throttle' | 'brake' | 'rpm' | 'gear' | 'steer';
  data: TraceData;
  compare?: TraceData | null;
  lapLength: number;
  min: number;
  max: number;
  height?: number;
  label?: string;
  unit?: string;
  format?: (v: number) => ReactNode;
  /** Current lap distance, drawn as a vertical line (app addition). */
  marker?: number | null;
  /** Hide the distance axis (when traces are stacked). */
  hideAxis?: boolean;
  className?: string;
}

export function ChannelTrace(props: ChannelTraceProps) {
  const { data, lapLength, min, max, channel } = props;
  const fmt = props.format ?? ((v: number) => Math.round(v));
  const last = data.length ? data[data.length - 1][1] : null;
  const live = toPath(data, lapLength, min, max);
  return (
    <figure className={cx('f1t-trace', props.className)}>
      <figcaption className="f1t-trace-head">
        <span className="f1t-label">
          <span className="f1t-swatch" style={{ background: `var(--ch-${channel})` }} />
          {props.label ?? channel.toUpperCase()}
        </span>
        {last != null && (
          <span className="f1t-trace-now">
            {fmt(last)}
            {props.unit && <span className="f1t-readout-unit"> {props.unit}</span>}
          </span>
        )}
      </figcaption>
      <div className="f1t-trace-plot" style={{ height: props.height ?? 96 }}>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label={`${props.label ?? channel} by lap distance`}>
          {[0, 25, 50, 75, 100].map((y) => (
            <line key={y} x1={0} x2={1000} y1={y} y2={y} className="f1t-trace-grid" vectorEffect="non-scaling-stroke" />
          ))}
          {props.compare && props.compare.length > 1 && <ComparePath data={props.compare} lapLength={lapLength} min={min} max={max} />}
          <path d={live} className="f1t-trace-line" style={{ stroke: `var(--ch-${channel})` }} vectorEffect="non-scaling-stroke" />
          {props.marker != null && props.marker >= 0 && (
            <line x1={(props.marker / lapLength) * 1000} x2={(props.marker / lapLength) * 1000} y1={0} y2={100} className="f1t-trace-marker" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        <span className="f1t-trace-y f1t-trace-ymax">{fmt(max)}</span>
        <span className="f1t-trace-y f1t-trace-ymin">{fmt(min)}</span>
      </div>
      {!props.hideAxis && (
        <div className="f1t-trace-x">
          <span>0 m</span>
          <span>{Math.round(lapLength / 2)} m</span>
          <span>{Math.round(lapLength)} m</span>
        </div>
      )}
    </figure>
  );
}

// ---------------------------------------------------------------- TyreGrid

/** Corner label and index into a packet wheel array (RL, RR, FL, FR). */
const CORNERS: [string, number][] = [['FL', 2], ['FR', 3], ['RL', 0], ['RR', 1]];

function tempTone(t: number, win: [number, number, number]) {
  if (t < win[0]) return 'temp-cold';
  if (t <= win[1]) return 'temp-optimal';
  if (t <= win[2]) return 'temp-hot';
  return 'temp-over';
}

export function TyreGrid(props: { temps: number[]; wear?: number[] | null; window?: [number, number, number]; unit?: string; className?: string }) {
  const win = props.window ?? [80, 105, 115];
  return (
    <div className={cx('f1t-tyres', props.className)}>
      {CORNERS.map(([label, i]) => {
        const t = props.temps[i] ?? 0;
        return (
          <div key={label} className="f1t-tyre" style={{ borderColor: `var(--${tempTone(t, win)})` }}>
            <span className="f1t-label">{label}</span>
            <span className="f1t-tyre-temp">
              {Math.round(t)}
              <span className="f1t-readout-unit"> {props.unit ?? '°C'}</span>
            </span>
            {props.wear && <span className="f1t-tyre-wear">{Math.round(props.wear[i])}% wear</span>}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- TyreBadge

const COMPOUNDS: Record<number, string> = { 16: 'soft', 17: 'medium', 18: 'hard', 7: 'inter', 8: 'wet' };
const LETTERS: Record<string, string> = { soft: 'S', medium: 'M', hard: 'H', inter: 'I', wet: 'W' };

export function TyreBadge(props: { compound: number | string; age?: number; className?: string }) {
  const name = typeof props.compound === 'number' ? COMPOUNDS[props.compound] : props.compound;
  if (!name) return <span className={cx('f1t-tyrebadge', props.className)}>—</span>;
  return (
    <span className={cx('f1t-tyrebadge', props.className)} title={`${name} compound`}>
      <span className="f1t-tyrebadge-ring" style={{ borderColor: `var(--tyre-${name})` }}>{LETTERS[name]}</span>
      {props.age != null && <span className="f1t-tyrebadge-age">{props.age}L</span>}
    </span>
  );
}

// ---------------------------------------------------------------- SectorTime

export type TimingState = 'best' | 'pb' | 'none' | 'pending';
const STATE_LABEL: Record<TimingState, string> = { best: 'Overall best', pb: 'Personal best', none: 'No improvement', pending: 'In progress' };

export function SectorTime(props: { time?: string | null; state?: TimingState; label?: string; className?: string }) {
  const state = props.state ?? 'pending';
  const tone = state === 'pending' ? 'ink-faint' : `timing-${state}`;
  return (
    <span className={cx('f1t-sector', props.className)} title={STATE_LABEL[state]}>
      {props.label && <span className="f1t-label">{props.label}</span>}
      <span className="f1t-sector-mark" style={{ background: `var(--${tone})` }} />
      <span className="f1t-sector-time" style={{ color: `var(--${tone})` }}>{props.time || '—'}</span>
    </span>
  );
}

// ---------------------------------------------------------------- TimingTower

export interface TimingRow {
  key: string | number;
  pos: number;
  name: string;
  gap: ReactNode;
  lastLap?: string | null;
  lastState?: TimingState;
  tyre: number;
  tyreAge?: number;
  isPlayer?: boolean;
}

export function TimingTower(props: { rows: TimingRow[]; gapLabel?: string; className?: string }) {
  return (
    <table className={cx('f1t-tower', props.className)}>
      <thead>
        <tr>
          <th scope="col">POS</th>
          <th scope="col">DRIVER</th>
          <th scope="col" className="num">{props.gapLabel ?? 'GAP'}</th>
          <th scope="col" className="num">LAST</th>
          <th scope="col">TYRE</th>
        </tr>
      </thead>
      <tbody>
        {props.rows.map((r) => (
          <tr key={r.key} className={r.isPlayer ? 'is-player' : undefined} aria-current={r.isPlayer ? 'true' : undefined}>
            <td className="f1t-tower-pos">P{r.pos}</td>
            <td className="f1t-tower-name">{r.name}</td>
            <td className="num">{r.gap}</td>
            <td className="num"><SectorTime time={r.lastLap} state={r.lastState ?? 'none'} /></td>
            <td><TyreBadge compound={r.tyre} age={r.tyreAge} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------- StatusPill

const STATUS = {
  live: ['status-ok', 'Live'], recording: ['status-danger', 'Recording'], waiting: ['status-warn', 'Waiting'],
  error: ['status-danger', 'Error'], idle: ['ink-faint', 'Idle'],
} as const;

export function StatusPill(props: { state: keyof typeof STATUS; children?: ReactNode; className?: string }) {
  const [tone, word] = STATUS[props.state] ?? STATUS.idle;
  return (
    <span className={cx('f1t-pill', props.className)} role="status">
      <span className="f1t-pill-dot" style={{ background: `var(--${tone})` }} />
      <span className="f1t-pill-word">{word}</span>
      {props.children && <span className="f1t-pill-detail">{props.children}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- Button

export function Button({ variant = 'quiet', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'quiet' }) {
  return <button type="button" {...rest} className={cx('f1t-btn', `f1t-btn-${variant}`, className)} />;
}

// ---------------------------------------------------------------- SegmentedControl

export function SegmentedControl<T extends string>(props: {
  options: (T | { value: T; label: string })[];
  value: T;
  onChange?: (v: T) => void;
  label?: string;
  className?: string;
}) {
  return (
    <div className={cx('f1t-seg', props.className)} role="group" aria-label={props.label}>
      {props.options.map((o) => {
        const opt = typeof o === 'string' ? { value: o, label: o } : o;
        return (
          <button key={opt.value} type="button" className="f1t-seg-opt" aria-pressed={opt.value === props.value}
            onClick={() => props.onChange?.(opt.value)}>
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
