import type { PlayerState } from '../../../protocol.ts';
import { Panel, PedalBars, Readout, RevLights } from '../ds/components.tsx';
import { ERS_MODES } from '../format.ts';

const gearLabel = (g: number) => (g < 0 ? 'R' : g === 0 ? 'N' : String(g));

export function CarPanel({ p }: { p: PlayerState }) {
  const drs = p.drs ? 'OPEN' : p.drsAllowed ? 'ARMED' : '—';
  return (
    <Panel title="Car" meta={`${p.engineTemperature} °C ENGINE`} className="car-panel">
      <RevLights bits={p.revLightsBitValue} className="car-rev" />
      <div className="car-body">
        <div className="car-readouts">
          <div className="row">
            <Readout size="xl" label="Speed" value={p.speed} unit="km/h" className="w-speed" />
            <Readout size="xl" label="Gear" value={gearLabel(p.gear)} className="w-gear" />
            <Readout size="lg" label="RPM" value={p.rpm.toLocaleString('en-US')} />
          </div>
          <div className="row">
            <Readout size="md" label="DRS" value={drs} tone={p.drs ? 'status-ok' : p.drsAllowed ? null : 'ink-faint'} />
            <Readout size="md" label="ERS" value={`${p.ersPercent}%`} unit={ERS_MODES[p.ersMode]?.toUpperCase()} tone={p.ersPercent < 15 ? 'status-warn' : null} />
            <Readout size="md" label="Fuel" value={p.fuelKg.toFixed(1)} unit={`kg · ${p.fuelLaps >= 0 ? '+' : ''}${p.fuelLaps.toFixed(1)} laps`} tone={p.fuelLaps < 0 ? 'status-danger' : null} />
          </div>
        </div>
        <PedalBars throttle={p.throttle} brake={p.brake} height={132} />
      </div>
    </Panel>
  );
}
