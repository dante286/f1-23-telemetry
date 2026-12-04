"""
Builds test/fixtures/packets.json: one random but well-formed datagram per
F1 23 packet type (and one per event code), packed with the ctypes structs
from the original Python client, together with the values those structs read.
The Node test parses the same bytes and checks every field against them.

    python3 scripts/gen-fixtures.py ../f1-23-client/packets.py

The original structs have three known layout bugs; this script corrects the
expected values for them so the fixtures follow the F1 23 spec:
  - LapHistoryData names the sector 3 minutes field sector1_time_minutes;
  - TyreSetData reads lap_delta_time as unsigned (the spec says int16);
  - PacketMotionExData reads one m_wheelVertForce float, the spec has four
    (217 bytes, not 205); the extra 12 bytes are appended here.
"""
import ctypes
import importlib.util
import json
import random
import struct
import sys

spec = importlib.util.spec_from_file_location("packets", sys.argv[1])
P = importlib.util.module_from_spec(spec)
spec.loader.exec_module(P)

rng = random.Random(2023)
COUNTS = {  # count fields set to known values so trimmed lists are tested
    "num_marshal_zones": 7,
    "num_weather_forecast_samples": 12,
    "num_laps": 9,
    "num_tyre_stints": 3,
    "num_players": 5,
    "num_active_cars": 20,
    "num_cars": 20,
}
NAMES = ["Max Verstappen", "Lando Norris", "Charles Leclerc", "Player", "Zhou Guanyu", "Nico Hülkenberg"]


def base(t):
    while hasattr(t, "_length_"):
        t = t._type_
    return t


def randomize(inst):
    """Fill every field with a random value of its type."""
    for name, t in inst._fields_:
        b = base(t)
        if hasattr(b, "_fields_") and not issubclass(b, ctypes.Union):
            if hasattr(t, "_length_"):
                for item in getattr(inst, name):
                    randomize(item)
            else:
                randomize(getattr(inst, name))
            continue
        if issubclass(b, ctypes.Union):
            continue
        if b is ctypes.c_char:
            setattr(inst, name, rng.choice(NAMES).encode("utf8"))
            continue
        def one():
            if b in (ctypes.c_float, ctypes.c_double):
                return round(rng.uniform(-5000, 5000), 3)
            size = ctypes.sizeof(b)
            signed = b in (ctypes.c_byte, ctypes.c_short, ctypes.c_int, ctypes.c_long, ctypes.c_longlong)
            lo, hi = (-(1 << (8 * size - 1)), (1 << (8 * size - 1)) - 1) if signed else (0, (1 << (8 * size)) - 1)
            return rng.randint(lo, hi)
        if hasattr(t, "_length_"):
            arr = getattr(inst, name)
            for i in range(t._length_):
                arr[i] = one()
        elif name in COUNTS:
            setattr(inst, name, COUNTS[name])
        else:
            setattr(inst, name, one())


def to_plain(inst):
    """Raw field values (no rounding), with the spec corrections applied."""
    out = {}
    for name, t in inst._fields_:
        v = getattr(inst, name)
        out[name] = plain(v)
    cls = type(inst).__name__
    if cls == "LapHistoryData":
        raw = bytes(inst)
        out["sector1_time_minutes"] = raw[6]
        out["sector3_time_minutes"] = raw[12]
    if cls == "TyreSetData":
        out["lap_delta_time"] = struct.unpack("<h", struct.pack("<H", out["lap_delta_time"]))[0]
    if cls == "PacketHeader":
        out["session_uid"] = str(out["session_uid"])
    return out


def plain(v):
    if isinstance(v, bytes):
        return v.decode("utf8")
    if isinstance(v, ctypes.Array):
        return [plain(x) for x in v]
    if isinstance(v, ctypes.Union):
        return {name: to_plain(getattr(v, name)) for name, _ in v._fields_}
    if hasattr(v, "_fields_"):
        return to_plain(v)
    return v


EVENT_MEMBERS = {
    "FTLP": "fastest_lap", "RTMT": "retirement", "TMPT": "team_mate_in_pits", "RCWN": "race_winner",
    "PENA": "penalty", "SPTP": "speed_trap", "STLG": "start_lights", "DTSV": "drive_through_penalty_served",
    "SGSV": "stop_go_penalty_served", "FLBK": "flashback", "BUTN": "buttons", "OVTK": "overtake",
    "SSTA": None, "CHQF": None,
}

fixtures = []
for (fmt, ver, pid), cls in sorted(P.HEADER_FIELD_TO_PACKET_TYPE.items(), key=lambda kv: kv[0][2]):
    codes = list(EVENT_MEMBERS) if pid == 3 else [None]
    for code in codes:
        inst = cls()
        randomize(inst)
        inst.header.packet_format = 2023
        inst.header.packet_version = 1
        inst.header.packet_id = pid
        inst.header.game_year = 23
        expected = to_plain(inst)
        raw = bytes(inst)
        if pid == 3:
            inst.event_string_code[:] = list(code.encode())
            while True:  # random union bytes, retried until no float decodes to NaN/inf
                noise = bytes(rng.randrange(256) for _ in range(12))
                ctypes.memmove(ctypes.addressof(inst.event_details), noise, 12)
                try:
                    json.dumps(to_plain(inst), allow_nan=False)
                    break
                except ValueError:
                    pass
            member = EVENT_MEMBERS[code]
            union = bytes(inst)[33:45]
            expected = to_plain(inst)
            expected["event_string_code"] = code
            expected["event_details"] = expected["event_details"][member] if member else None
            raw = bytes(inst)
            assert union == raw[33:45]
        if pid == 13:
            extra = [round(rng.uniform(-5000, 5000), 3) for _ in range(3)]
            raw = raw + struct.pack("<3f", *extra)
            first = expected.pop("m_wheelVertForce")
            expected["m_wheelVertForce"] = [first] + [struct.unpack("<f", struct.pack("<f", x))[0] for x in extra]
        fixtures.append({"name": cls.__name__ + (f" {code}" if code else ""), "packetId": pid, "size": len(raw), "hex": raw.hex(), "expected": expected})

out = sys.argv[2] if len(sys.argv) > 2 else "test/fixtures/packets.json"
with open(out, "w") as f:
    json.dump(fixtures, f, separators=(",", ":"))
print(f"wrote {len(fixtures)} fixtures to {out}")
