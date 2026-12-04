import { useEffect, useState } from 'react';
import { Button, Panel, StatusPill } from './ds/components.tsx';
import { SAFETY_CAR, WEATHER } from './format.ts';
import { useLive, type LiveState } from './live.ts';
import { CarPanel } from './panels/CarPanel.tsx';
import { LapPanel } from './panels/LapPanel.tsx';
import { TimingPanel } from './panels/TimingPanel.tsx';
import { TracePanel } from './panels/TracePanel.tsx';
import { TyresPanel } from './panels/TyresPanel.tsx';

type Theme = 'dark' | 'light';

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('pitwall-theme') as Theme) || 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('pitwall-theme', theme);
  }, [theme]);
  return [theme, () => setTheme(theme === 'dark' ? 'light' : 'dark')];
}

function Status({ live }: { live: LiveState }) {
  const s = live.snapshot?.status;
  if (live.connection !== 'open' || !s) {
    return <StatusPill state={live.connection === 'connecting' ? 'waiting' : 'error'}>{live.connection === 'connecting' ? 'Connecting' : 'Server offline'}</StatusPill>;
  }
  if (s.state === 'waiting') return <StatusPill state="waiting">UDP {s.udpPort}</StatusPill>;
  return (
    <StatusPill state={s.recording ? 'recording' : 'live'}>
      UDP {s.udpPort} · {s.packetsPerSecond} pkt/s
    </StatusPill>
  );
}

function Waiting({ live }: { live: LiveState }) {
  const s = live.snapshot?.status;
  return (
    <div className="waiting">
      <Panel title={live.connection === 'open' ? `Waiting for packets on UDP ${s?.udpPort ?? 20777}` : 'Connecting to the Pit Wall server'}>
        {live.connection === 'open' ? (
          <div className="waiting-body">
            <p>Start a session in F1 23 and the pit wall fills in.</p>
            <p>In the game: Settings → Telemetry Settings → UDP Telemetry <b>On</b>, UDP Format <b>2023</b>, UDP Port <b>{s?.udpPort ?? 20777}</b>, and UDP IP Address set to this computer.</p>
            <p>No game handy? Run <code>npm run simulate</code> or replay a capture with <code>npm run replay -- data/&lt;session&gt;/raw.f1cap</code>.</p>
            {s?.ignored ? <p className="waiting-warn">Ignored {s.ignored} packets: {s.ignoredReason}</p> : null}
          </div>
        ) : (
          <p className="waiting-body">If this doesn't clear, check that <code>npm run pitwall</code> is still running.</p>
        )}
      </Panel>
    </div>
  );
}

export function App() {
  const live = useLive();
  const [theme, toggleTheme] = useTheme();
  const snap = live.snapshot;
  const session = snap?.session;
  const player = snap?.player;

  const title = session ? `${session.track} · ${session.sessionType}` : 'Pit Wall';
  const conditions = session
    ? [WEATHER[session.weather] ?? 'Weather unknown', `Track ${session.trackTemperature} °C`, `Air ${session.airTemperature} °C`, SAFETY_CAR[session.safetyCarStatus], session.paused ? 'Paused' : '']
        .filter(Boolean).join(' · ')
    : 'F1 23 live telemetry';

  useEffect(() => { document.title = session ? `${title} — Pit Wall` : 'Pit Wall'; }, [title, session]);

  return (
    <div className="app">
      <header className="app-head">
        <div>
          <h1 className="app-title">{title}</h1>
          <p className="app-sub">{conditions}</p>
        </div>
        <div className="app-actions">
          <Status live={live} />
          <Button onClick={toggleTheme} aria-label="Switch colour theme">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</Button>
        </div>
      </header>

      {!player || !session ? (
        <Waiting live={live} />
      ) : (
        <main className="grid">
          <div className="col-main">
            <div className="row-top">
              <CarPanel p={player} />
              <LapPanel p={player} totalLaps={session.totalLaps} cars={snap.tower.length} />
            </div>
            <TracePanel trace={live.trace} lap={live.traceLap} reference={live.reference} lapLength={session.trackLength || 5000} position={player.lapDistance} />
            <TyresPanel p={player} />
          </div>
          <aside className="col-side">
            <TimingPanel rows={snap.tower} bestLapMs={snap.bestLapMs} />
          </aside>
        </main>
      )}
    </div>
  );
}
