# f1-23-telemetry

Collects EA Sports F1 23 UDP telemetry and writes it to JSONL and/or CSV, one folder per game session. Next comes the **Pit Wall**, a locally run web app in this same project that shows the data live and replays recorded sessions.

Everything is Node.js (24 LTS) and TypeScript, with no runtime dependencies. Node runs the `.ts` files directly, so there's no build step.

## Setup

```bash
nvm use          # Node 24, from .nvmrc
npm install      # dev tools only: TypeScript and Node types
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

Run a collector (or later, the Pit Wall) on the target port, and it receives the session exactly as the game sent it.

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

`parsePacket(buffer)` in `src/packets/parse.ts` parses a single datagram, and every packet type is exported as a TypeScript type. The Pit Wall will use this API.

## Tests

```bash
npm test          # parser against the original Python structs, collector end to end, replay
npm run typecheck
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
src/packets/     parser: reader.ts (byte cursor), parse.ts (all 14 packet types), constants.ts
src/collector/   listener.ts (UDP), recorder.ts (per-session files), csv.ts, capture.ts (.f1cap)
src/cli/         collect.ts, replay.ts
test/            node:test suites and fixtures
scripts/         fixture generator
```

The Pit Wall will live in `src/pitwall/`, styled with the [F1 23 Telemetry Design System](https://claude.ai/artifact/PQU7EE1dhNWkAmdC9qoq9v).
