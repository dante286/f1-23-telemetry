import type { PlayerState } from '../../../protocol.ts';
import { Panel, TyreBadge, TyreGrid } from '../ds/components.tsx';

const FL = 2, FR = 3, RL = 0, RR = 1;

export function TyresPanel({ p }: { p: PlayerState }) {
  const psi = p.tyres.pressure;
  return (
    <Panel title="Tyres & brakes" meta={<TyreBadge compound={p.tyres.compound} age={p.tyres.age} />}>
      <div className="tyres-body">
        <div className="tyres-col">
          <span className="f1t-label">Tyre surface</span>
          <TyreGrid temps={p.tyres.surface} wear={p.tyres.wear} window={[80, 105, 115]} />
        </div>
        <div className="tyres-col">
          <span className="f1t-label">Brakes</span>
          <TyreGrid temps={p.brakesTemperature} window={[300, 900, 1050]} />
        </div>
      </div>
      <p className="tyres-foot">
        Inner {p.tyres.inner[FL]}/{p.tyres.inner[FR]} · {p.tyres.inner[RL]}/{p.tyres.inner[RR]} °C
        {'  ·  '}
        Pressure {psi[FL].toFixed(1)}/{psi[FR].toFixed(1)} · {psi[RL].toFixed(1)}/{psi[RR].toFixed(1)} psi
      </p>
    </Panel>
  );
}
