import { useState } from 'react';
import type { TowerRow } from '../../../protocol.ts';
import { Panel, SegmentedControl, TimingTower } from '../ds/components.tsx';
import { gap, lapTime } from '../format.ts';

export function TimingPanel({ rows, bestLapMs }: { rows: TowerRow[]; bestLapMs: number | null }) {
  const [mode, setMode] = useState<'gap' | 'int'>('gap');
  return (
    <Panel
      title="Timing"
      meta={<SegmentedControl label="Gap mode" value={mode} onChange={setMode} options={[{ value: 'gap', label: 'Gap' }, { value: 'int', label: 'Int' }]} />}
      className="timing-panel"
    >
      <TimingTower
        gapLabel={mode === 'gap' ? 'GAP' : 'INT'}
        rows={rows.map((r) => ({
          key: r.index,
          pos: r.position,
          name: r.code,
          gap: r.inPit ? <span className="f1t-tower-gap-pit">PIT</span> : r.finished && r.position === 1 ? 'FINISH' : gap(mode === 'gap' ? r.gapMs : r.intervalMs, mode === 'gap' ? r.lapsDown : 0),
          lastLap: r.lastLapMs ? lapTime(r.lastLapMs) : null,
          lastState: r.lastState === 'pending' ? 'none' : r.lastState,
          tyre: r.compound,
          tyreAge: r.tyreAge,
          isPlayer: r.isPlayer,
        }))}
      />
      <p className="timing-foot">Fastest lap {lapTime(bestLapMs)}</p>
    </Panel>
  );
}
