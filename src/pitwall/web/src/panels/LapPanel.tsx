import type { PlayerState } from '../../../protocol.ts';
import { Panel, Readout, SectorTime } from '../ds/components.tsx';
import { delta, lapTime, sectorTime } from '../format.ts';

export function LapPanel({ p, totalLaps, cars }: { p: PlayerState; totalLaps: number; cars: number }) {
  const deltaTone = p.deltaMs == null ? null : p.deltaMs <= 0 ? 'timing-pb' : 'status-danger';
  return (
    <Panel title="Lap" meta={`LAP ${p.lap}${totalLaps ? `/${totalLaps}` : ''}`}>
      <div className="lap-grid">
        <Readout label={p.currentLapInvalid ? 'Lap time · invalid' : 'Lap time'} value={lapTime(p.currentLapMs)} tone={p.currentLapInvalid ? 'status-danger' : null} />
        <Readout label="Delta to best" value={delta(p.deltaMs)} tone={deltaTone} />
        <Readout size="md" label="Position" value={`P${p.position}`} unit={cars ? `of ${cars}` : undefined} />
        <Readout size="md" label="Last" value={lapTime(p.lastLapMs)} />
        <Readout size="md" label="Best" value={lapTime(p.bestLapMs)} />
        <Readout size="md" label="Pens · warnings" value={`${p.penaltiesSec}s · ${p.warnings}`} tone={p.penaltiesSec > 0 ? 'status-warn' : null} />
      </div>
      <div className="sector-rows">
        <span className="f1t-label">This lap</span>
        {p.sectors.map((s, k) => (
          <SectorTime key={k} label={`S${k + 1}`} time={sectorTime(s.ms)} state={k === p.sector && s.ms == null ? 'pending' : s.state} />
        ))}
        <span className="f1t-label">Last lap</span>
        {p.lastSectors.map((s, k) => (
          <SectorTime key={k} label={`S${k + 1}`} time={sectorTime(s.ms)} state={s.state} />
        ))}
      </div>
    </Panel>
  );
}
