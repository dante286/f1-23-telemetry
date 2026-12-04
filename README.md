# f1-23-telemetry

Two tools for EA Sports F1 23 UDP telemetry, in one project:

- The **Pit Wall** is a locally run web app that shows your car live while you drive: speed, pedals, rev lights, the lap against your best, speed/throttle/brake/gear/steer traces, tyres and brakes, and the timing tower. It records every session as it goes.
- The **collector** writes the telemetry to JSONL and/or CSV, one folder per game session.

Everything is Node.js (24 LTS) and TypeScript. Node runs the server's `.ts` files directly; only the Pit Wall's browser app (React) is built, with Vite. The collector has no runtime dependencies.

## Setup

```bash
nvm use          # Node 24, from .nvmrc
npm install      # React and Vite for the Pit Wall app; TypeScript and Node types
```

In F1 23, open **Settings → Telemetry Settings** and set:

| Setting | Value |
| --- | --- |
| UDP Telemetry | On |
| UDP Broadcast Mode | Off |
| UDP IP Address | this computer's IP (`127.0.0.1` if the game runs on this computer) |
| UDP Port | `20777` (or whatever you pass to `--port`) |
| UDP Send Rate | 20–60 Hz |
| UDP Format | **2023** |
| Your Telemetry | Public (so other cars' data isn't zeroed in online sessions) |

## Pit Wall

```bash
npm start                         # build the app, then serve it at http://127.0.0.1:8023
npm run pitwall -- --help         # once built, start it without rebuilding
```

Open http://127.0.0.1:8023 and start a session in the game. Until packets arrive, the page shows the telemetry settings to check.

- **Car**: speed, gear, RPM, rev lights, throttle and brake, DRS, ERS store and mode, fuel and laps of fuel left.
- **Lap**: current lap time, live delta to your best lap, position, last and best lap, penalties and warnings, and sector times coloured purple (session best), green (personal best) or yellow.
- **Traces**: this lap's speed, throttle, brake, gear and steering against lap distance, drawn over your best valid lap (dashed). A flashback rewinds the trace with you.
- **Tyres & brakes**: surface temperature and wear per corner, brake temperatures, inner temperatures, pressures, compound and age.
- **Timing**: running order with the gap to the leader or the car ahead, last lap and tyre. Your row is highlighted.

The Pit Wall records too: by default each session's raw capture goes to `./data`, so you can replay it later. Add `--format jsonl,csv` to also write those files, or `--no-files` to record nothing. To watch on a tablet or a second computer, start it with `--host 0.0.0.0` and open `http://<this computer's IP>:8023`.

### No game handy

```bash
npm run simulate                             # a 5-lap, 20-car race at Silverstone to UDP 20777
npm run simulate -- --speed 4 --loop         # 4x real time, a new race when one ends
```

The simulator sends the packets the Pit Wall uses (session, lap data, events, participants, telemetry, status, damage, session history) as the game would. It's good enough to develop against. It isn't a physics model.

### Developing the Pit Wall

```bash
npm run dev           # server plus Vite hot reload: edit src/pitwall/web and the page updates
npm run simulate      # in another terminal
```

The server (`src/pitwall/server.ts`) runs the collector, folds each packet into a `LiveModel`, and streams to the browser over Server-Sent Events at `/api/live`. It sends a snapshot 15 times a second, plus only the trace points each browser hasn't seen yet. `/api/status` returns collector statistics as JSON. The UI components in `src/pitwall/web/src/ds/` are ports of the design system's components. `npm run tokens` regenerates `tokens.css` from `tokens.json`.

## Collecting

```bash
npm run collect                                   # JSONL + raw capture into ./data
npm run collect -- --format jsonl,csv             # both formats
npm run collect -- --format csv --player-only     # CSV with only your car's rows
npm run collect -- --packets car_telemetry,lap_data,session
npm run collect -- --help
```

The collector shows a status line (Recording / Waiting, packets per second, track, lap) and writes each new session as soon as it sees it. Stop it with Ctrl+C; it closes every file cleanly and prints what it recorded.

### Output

```
data/
  2026-12-04_19-10-20_7537381302989729253/     <start time UTC>_<sessionUID>
    session-info.json      track, session type, player name, packet counts
    car_telemetry.jsonl    one JSON object per packet
    car_telemetry.csv      one row per car per packet
    lap_data.jsonl …       one file per packet type
    raw.f1cap              every datagram exactly as received
```

Packet types: `motion`, `session`, `lap_data`, `event`, `participants`, `car_setups`, `car_telemetry`, `car_status`, `final_classification`, `lobby_info`, `car_damage`, `session_history`, `tyre_sets`, `motion_ex`.

**JSONL**: each line is `{"receivedAt": <epoch ms>, "header": {…}, …fields}`. Field names are the spec's without the `m_` prefix (`m_engineRPM` → `engineRPM`). `sessionUID` is a string because JSON can't hold 64-bit integers. Floats are written at the game's float32 precision (`20.3`, not `20.299999237060547`).

**CSV**: packets with a per-car list (motion, lap data, telemetry, status, setups, damage, participants, final classification) become one row per car, with `carIndex` and `isPlayer` columns. Session history becomes one row per lap, tyre sets one row per set, lobby info one row per player. Wheel arrays are split into `_RL`, `_RR`, `_FL`, `_FR` columns. Other lists and nested objects (marshal zones, weather forecast, event details) go in one cell as JSON, so a file's columns never change.

**Raw capture** (`raw.f1cap`): the exact bytes of every datagram with its arrival time. It's the smallest output and the source of truth: you can replay it, or re-parse it when the parser improves. Turn it off with `--no-raw`.

**Disk use**: at a 60 Hz send rate, JSONL for all packet types is a few MB per second, because each packet carries all 22 cars. Use `--packets` to keep what you need, or CSV with `--player-only`. The raw capture is about a quarter of the JSONL size.

### Things to know about the data

- Every four-wheel array is ordered **RL, RR, FL, FR**, as the game sends it.
- Per-car arrays always have 22 entries so they line up with car indices. Use `header.playerCarIndex` to find your car.
- Lists with a count (marshal zones, forecast samples, lap history, tyre stints, lobby players) are trimmed to that count.
- Event details depend on `eventStringCode` (`FTLP` fastest lap, `PENA` penalty, `OVTK` overtake…). Codes without details have `eventDetails: null`.
- `motion_ex` is sent for the player's car only.

## Replaying without the game

```bash
npm run replay -- data/<session>/raw.f1cap                 # real time, to 127.0.0.1:20777
npm run replay -- data/<session>/raw.f1cap --speed 4 --loop
npm run replay -- data/<session>/raw.f1cap --port 20999 --speed 0
```

Run the Pit Wall or a collector on the target port, and it receives the session exactly as the game sent it.

## Using the collector from code

```ts
import { Collector } from './src/collector/index.ts';

const collector = new Collector({ port: 20777, record: { out: './data', formats: ['jsonl'] } });
collector.listener.on('packet', (packet) => {
  if (packet.header.packetId === 6) {
    const me = packet.carTelemetryData[packet.header.playerCarIndex];
    console.log(me.speed, me.gear, me.engineRPM);
  }
});
await collector.start();
```

`parsePacket(buffer)` in `src/packets/parse.ts` parses a single datagram, and every packet type is exported as a TypeScript type. The Pit Wall is built on this API.

## Tests

```bash
npm test          # parser against the original Python structs, collector end to end, replay,
                  # simulator, Pit Wall live model and SSE server
npm run typecheck # server and web app
```

`test/fixtures/packets.json` holds one datagram per packet type (and per event code), packed with the ctypes structs from `../f1-23-client/packets.py`, plus the values those structs read. The parser has to match every field. Regenerate the fixtures with:

```bash
python3 scripts/gen-fixtures.py ../f1-23-client/packets.py
```

The fixtures follow the spec where the Python structs don't. `scripts/gen-fixtures.py` documents the three differences:
- `motion_ex` is 217 bytes, with four `wheelVertForce` values.
- Lap history stores the sector 3 minutes under its own name.
- `tyre_sets.lapDeltaTime` is signed.

## Layout

```
src/packets/        parser: reader.ts (byte cursor), parse.ts (all 14 packet types), constants.ts
src/collector/      listener.ts (UDP), recorder.ts (per-session files), csv.ts, capture.ts (.f1cap)
src/pitwall/        server.ts (HTTP + SSE), live-model.ts (packets → live state), protocol.ts (shared types)
src/pitwall/web/    the browser app: React + Vite
  src/ds/           design system tokens, CSS and components
  src/panels/       Car, Lap, Traces, Tyres, Timing
src/sim/            encode.ts (packet writer), race.ts (race simulator)
src/cli/            collect.ts, replay.ts, pitwall.ts, simulate.ts
test/               node:test suites and fixtures
scripts/            fixture generator, tokens → CSS
dist/pitwall/       built app (npm run build; not committed)
```

The Pit Wall is styled with the [F1 23 Telemetry Design System](https://claude.ai/artifact/PQU7EE1dhNWkAmdC9qoq9v).
