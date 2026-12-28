"""
HeatMapHero — Web UI backend.

A small Flask server that drives the existing cross-platform WiFiAnalyzer from a
browser. Work is organised into **scans**: each scan is a self-contained project
folder under web_data/scans/<id>/ holding its own floor plan, its versions (where
the routers are in each), every analysis reading, and a scan.json manifest. On launch the UI asks the user to create a
new scan or open an existing one.

Runs the same on Windows, macOS and Linux. Start with:

    python web_app.py

then open http://127.0.0.1:5000 in a browser.
"""

import contextlib
import functools
import glob
import importlib.util
import io
import json
import math
import os
import platform
import queue
import re
import subprocess
import threading
import uuid
from datetime import datetime

from flask import (Flask, Response, jsonify, render_template, request,
                   send_from_directory)

import ai_models

# --------------------------------------------------------------------------- #
# Paths and the WiFiAnalyzer import
# --------------------------------------------------------------------------- #

ROOT = os.path.dirname(os.path.abspath(__file__))
# The desktop app keeps its data in the user's own folder, since updates replace the program.
DATA_DIR = os.environ.get("HMH_DATA_DIR") or os.path.join(ROOT, "web_data")
# Set by the desktop app, whose window cannot download files by itself.
DOWNLOADS_DIR = os.environ.get("HMH_DOWNLOADS_DIR")
SCANS_DIR = os.path.join(DATA_DIR, "scans")

os.makedirs(SCANS_DIR, exist_ok=True)


def _load_analyzer_class():
    """Import WiFiAnalyzer from wifianalizer/wifi_analyzer.py (no package __init__)."""
    path = os.path.join(ROOT, "wifianalizer", "wifi_analyzer.py")
    spec = importlib.util.spec_from_file_location("wifi_analyzer", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.WiFiAnalyzer


WiFiAnalyzer = _load_analyzer_class()
OS_TYPE = platform.system().lower()

app = Flask(
    __name__,
    template_folder=os.path.join(ROOT, "web", "templates"),
    static_folder=os.path.join(ROOT, "web", "static"),
)

# The active scan id lives in memory: a fresh server start has none (so the UI
# shows the launcher), but a page reload keeps the current scan.
_active_scan = None
_analysis_lock = threading.Lock()


# --------------------------------------------------------------------------- #
# Scan storage helpers
# --------------------------------------------------------------------------- #

def slugify(name):
    base = re.sub(r"[^a-z0-9]+", "-", (name or "").strip().lower()).strip("-")
    return base or "scan"


def unique_scan_id(name):
    base = slugify(name)
    candidate, n = base, 2
    while os.path.exists(os.path.join(SCANS_DIR, candidate)):
        candidate = f"{base}-{n}"
        n += 1
    return candidate


def scan_dir(scan_id):
    return os.path.join(SCANS_DIR, scan_id)


def manifest_path(scan_id):
    return os.path.join(scan_dir(scan_id), "scan.json")


def layout_path(scan_id):
    return os.path.join(scan_dir(scan_id), "layout.json")


def floors_path(scan_id):
    return os.path.join(scan_dir(scan_id), "floors.json")


def _read_json(path):
    try:
        with open(path) as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return None


def read_floors(scan_id):
    """A scan's floors: {"base": <floor id>, "floors": [lowest ... highest]}.

    Each floor has its own drawing (rooms, walls, openings, devices) and may sit
    on an uploaded image. Readings without a floor belong to the base floor.
    Scans saved before floors existed are converted on the fly; their files are
    left alone until the next save.
    """
    data = _read_json(floors_path(scan_id))
    if data and isinstance(data.get("floors"), list):
        return data

    fp = (read_manifest(scan_id) or {}).get("floorplan")
    if not fp or not os.path.exists(os.path.join(scan_dir(scan_id), fp["file"])):
        return {"base": "floor-1", "floors": []}
    design = _read_json(os.path.join(scan_dir(scan_id), "floorplan.design.json"))
    floor = clean_floor(dict(design or {}, id="floor-1"))
    if not design:
        floor["image"] = {k: fp.get(k) for k in ("file", "width", "height", "version")}
        floor["scale_px_per_m"] = image_scale(fp["width"])
    return {"base": "floor-1", "floors": [floor]}


def _write_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(data, fh, indent=2)
    os.replace(tmp, path)


def write_floors(scan_id, data):
    _write_json(floors_path(scan_id), dict(data, version=2))


def image_scale(width):
    """Pixels per meter for an uploaded plan, assuming 12 m until the user sets it."""
    return width / 12


# Readings taken before versions existed belong to this one.
BASE_VERSION = "v1"


def read_layout(scan_id):
    """What can change while the plan stays the same:
    {"active", "versions": [{id, name, description, created, devices}], "places"}.

    A version says where the equipment is (devices: floor id -> list) and owns the
    readings taken that way. Places are spots that matter, shared by all versions.
    Until layout.json exists there is one version, with the devices of the plan.
    """
    data = _read_json(layout_path(scan_id))
    if data and data.get("versions"):
        return data
    devices = {f["id"]: f.get("devices") or [] for f in read_floors(scan_id)["floors"]}
    created = (read_manifest(scan_id) or {}).get("created")
    return {"active": BASE_VERSION, "places": [],
            "versions": [{"id": BASE_VERSION, "name": "", "description": "", "created": created, "devices": devices}]}


def write_layout(scan_id, data):
    _write_json(layout_path(scan_id), data)


def active_version(layout):
    return next((v for v in layout["versions"] if v["id"] == layout["active"]), layout["versions"][0])


def _finite(value, fallback=0.0):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return fallback
    return value if math.isfinite(value) else fallback


def _dicts(value):
    return [i for i in (value if isinstance(value, list) else []) if isinstance(i, dict)]


def clean_devices(raw):
    types = ("router", "mesh", "repeater", "modem")
    return [{"id": str(i.get("id") or f"device-{n}")[:80], "type": i["type"] if i.get("type") in types else "router",
             "label": str(i.get("label") or "")[:80], "x": _finite(i.get("x")), "y": _finite(i.get("y")),
             "locked": bool(i.get("locked")), "wired": bool(i.get("wired"))} for n, i in enumerate(_dicts(raw), 1)]


def clean_layout(raw, floor_ids):
    """Keep only known fields with valid values from a layout sent by the browser."""
    versions = []
    for item in _dicts(raw.get("versions")):
        devices = item.get("devices") if isinstance(item.get("devices"), dict) else {}
        versions.append({
            "id": str(item.get("id") or "")[:80],
            "name": str(item.get("name") or "").strip()[:80],
            "description": str(item.get("description") or "").strip()[:500],
            "created": str(item.get("created") or datetime.now().isoformat(timespec="seconds"))[:40],
            "devices": {f: clean_devices(devices.get(f)) for f in floor_ids},
        })
    places = [{"id": str(i.get("id") or "")[:80], "name": str(i.get("name") or "")[:80], "floor": i["floor"],
               "x": _finite(i.get("x")), "y": _finite(i.get("y")), "high": bool(i.get("high"))}
              for i in _dicts(raw.get("places")) if i.get("floor") in floor_ids]
    return {"active": str(raw.get("active") or ""), "versions": versions, "places": places}


MATERIALS = ("drywall", "wood", "glass", "brick", "block", "concrete", "metal")
SIDES = ("top", "right", "bottom", "left")


def clean_floor(raw):
    """Keep only known fields with valid values from a floor sent by the editor."""
    num = _finite

    def items(key):
        return _dicts(raw.get(key))

    def text(item, key):
        return str(item.get(key) or "")[:80]

    def one_of(value, allowed):
        return value if value in allowed else allowed[0]

    def nums(item, *keys):
        return {k: num(item.get(k)) for k in keys}

    def room_walls(room):
        walls = room.get("walls") if isinstance(room.get("walls"), dict) else {}
        out = {}
        for side in SIDES:
            wall = walls.get(side) if isinstance(walls.get(side), dict) else {}
            out[side] = {"m": one_of(wall.get("m"), MATERIALS), "r": int(num(wall.get("r")))}
        return out

    scale = num(raw.get("scale_px_per_m"), 100.0)
    return {
        "id": text(raw, "id"),
        "name": text(raw, "name"),
        "scale_px_per_m": scale if scale > 0 else 100.0,
        "image": None,
        "rooms": [dict(nums(i, "x", "y", "w", "h"), id=text(i, "id"), name=text(i, "name"),
                       walls=room_walls(i)) for i in items("rooms")],
        "walls": [dict(nums(i, "x1", "y1", "x2", "y2"), id=text(i, "id"),
                       m=one_of(i.get("m"), MATERIALS), r=int(num(i.get("r")))) for i in items("walls")],
        "openings": [dict(nums(i, "x", "y", "w", "a"), id=text(i, "id"),
                          type=one_of(i.get("type"), ("door", "window", "passage")),
                          flip=int(num(i.get("flip"))) & 3) for i in items("openings")],
        "devices": clean_devices(raw.get("devices")),
    }


def read_manifest(scan_id):
    try:
        with open(manifest_path(scan_id)) as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return None


def write_manifest(scan_id, manifest):
    with open(manifest_path(scan_id), "w") as fh:
        json.dump(manifest, fh, indent=2)


def create_scan(name):
    scan_id = unique_scan_id(name)
    os.makedirs(scan_dir(scan_id), exist_ok=True)
    manifest = {
        "id": scan_id,
        "name": (name or "Untitled scan").strip(),
        "created": datetime.now().isoformat(timespec="seconds"),
        "floorplan": None,
    }
    write_manifest(scan_id, manifest)
    return scan_id


def floors_state(scan_id):
    """Floors as the browser sees them: a URL for each image, and the active version's devices."""
    floors = []
    devices = active_version(read_layout(scan_id))["devices"]
    for floor in read_floors(scan_id)["floors"]:
        image = floor.get("image")
        if image:
            image = dict(image, url=f"/media/floorplan?scan={scan_id}&floor={floor['id']}"
                                    f"&v={image.get('version', 0)}")
        floors.append(dict(floor, image=image, devices=devices.get(floor["id"]) or []))
    return floors


def list_scans():
    scans = []
    for entry in sorted(os.listdir(SCANS_DIR)):
        path = scan_dir(entry)
        if not os.path.isdir(path):
            continue
        manifest = read_manifest(entry)
        if not manifest:
            continue
        readings = len(glob.glob(os.path.join(path, "analysis_*.json")))
        scans.append({
            "id": manifest["id"],
            "name": manifest["name"],
            "created": manifest.get("created"),
            "readings": readings,
            "versions": len(read_layout(entry)["versions"]),
            "floors": floors_state(entry),
        })
    scans.sort(key=lambda s: s.get("created") or "", reverse=True)
    return scans


# --------------------------------------------------------------------------- #
# Reading parsing
# --------------------------------------------------------------------------- #

def _num(value):
    try:
        if value is None or value == "":
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def band_ghz(wifi):
    """Classify the connection into the 2.4 / 5 / 6 GHz band (or None)."""
    s = str(wifi.get("band") or "").lower()
    if "2.4" in s or "2,4" in s:
        return "2.4"
    if "6ghz" in s or "6 ghz" in s:
        return "6"
    if "5ghz" in s or "5 ghz" in s:
        return "5"
    freq = _num(wifi.get("frequency"))     # Linux reports MHz here
    if freq:
        if freq < 2500:
            return "2.4"
        if freq < 5925:
            return "5"
        if freq <= 7125:
            return "6"
    return None


def normalize_point(data, source, base=None, version=BASE_VERSION):
    """Flatten one raw analysis record into the shape the frontend expects."""
    coords = data.get("coordinates") or {}
    x, y = coords.get("x"), coords.get("y")
    if x is None or y is None:
        return None

    wifi = data.get("wifi_info") or {}
    latency = data.get("latency") or {}
    throughput = data.get("throughput") or {}

    return {
        "source": source,
        "floor": data.get("floor") or base,
        "version": data.get("version") or version,
        "x": float(x),
        "y": float(y),
        "timestamp": data.get("timestamp"),
        "ssid": wifi.get("ssid", "N/A"),
        "band": wifi.get("band") or wifi.get("frequency") or "N/A",
        "band_ghz": band_ghz(wifi),
        "channel": wifi.get("channel", "N/A"),
        "tx_rate": wifi.get("tx_rate", "N/A"),
        "metrics": {
            "rssi": _num(wifi.get("rssi", wifi.get("signal"))),
            "latency": _num(latency.get("avg_latency_ms")),
            "jitter": _num(latency.get("jitter_ms")),
            "packet_loss": _num(latency.get("packet_loss_percent")),
            "tcp_throughput": _num(throughput.get("tcp_throughput_mbps")),
            "udp_loss": _num(throughput.get("udp_lost_percent")),
        },
    }


def load_points(scan_id):
    points = []
    base = read_floors(scan_id)["base"]
    versions = [v["id"] for v in read_layout(scan_id)["versions"]]
    for path in sorted(glob.glob(os.path.join(scan_dir(scan_id), "analysis_*.json"))):
        try:
            with open(path) as fh:
                data = json.load(fh)
        except (OSError, json.JSONDecodeError):
            continue
        source = os.path.basename(path)
        for record in (data if isinstance(data, list) else [data]):
            point = normalize_point(record, source, base)
            if point:
                if point["version"] not in versions:      # never hide a reading
                    point["version"] = versions[0]
                points.append(point)
    points.sort(key=lambda p: p.get("timestamp") or "")
    return points


def scan_state(scan_id):
    manifest = read_manifest(scan_id)
    if not manifest:
        return None
    layout = read_layout(scan_id)
    return {
        "id": manifest["id"],
        "name": manifest["name"],
        "created": manifest.get("created"),
        "floors": floors_state(scan_id),
        "points": load_points(scan_id),
        "version": active_version(layout)["id"],
        "versions": layout["versions"],
        "places": layout["places"],
    }


# --------------------------------------------------------------------------- #
# Adapters
# --------------------------------------------------------------------------- #

def list_adapters():
    adapters = []
    try:
        if OS_TYPE == "windows":
            out = subprocess.check_output(
                ["netsh", "wlan", "show", "interfaces"], text=True, errors="replace")
            for line in out.splitlines():
                if line.strip().startswith(("Name", "Nombre")) and ":" in line:
                    adapters.append(line.split(":", 1)[1].strip())
            adapters = adapters or ["Wi-Fi"]
        elif OS_TYPE == "darwin":
            out = subprocess.check_output(
                ["networksetup", "-listallhardwareports"], text=True)
            for block in out.split("Hardware Port:"):
                if "Wi-Fi" in block or "AirPort" in block:
                    for line in block.splitlines():
                        if "Device:" in line:
                            adapters.append(line.split(":", 1)[1].strip())
            adapters = adapters or ["en0", "en1"]
        elif OS_TYPE == "linux":
            adapters = sorted(p.split("/")[4] for p in glob.glob("/sys/class/net/*/wireless")) or ["wlan0"]
    except (OSError, subprocess.CalledProcessError):
        pass
    seen, unique = set(), []
    for a in (adapters or ["wlan0", "Wi-Fi", "en0"]):
        if a and a not in seen:
            seen.add(a)
            unique.append(a)
    return unique


# --------------------------------------------------------------------------- #
# SSE streaming helpers
# --------------------------------------------------------------------------- #

class QueueWriter(io.TextIOBase):
    def __init__(self, q):
        self.q = q
        self._buf = ""

    def write(self, s):
        self._buf += s
        while "\n" in self._buf:
            line, self._buf = self._buf.split("\n", 1)
            self.q.put(("log", {"line": line}))
        return len(s)

    def flush(self):
        if self._buf:
            self.q.put(("log", {"line": self._buf}))
            self._buf = ""


def _sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


# --------------------------------------------------------------------------- #
# Routes — scans
# --------------------------------------------------------------------------- #

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/state")
def api_state():
    global _active_scan
    active = scan_state(_active_scan) if _active_scan else None
    if _active_scan and active is None:        # folder vanished underneath us
        _active_scan = None
    return jsonify({
        "os": OS_TYPE,
        "default_interface": WiFiAnalyzer()._get_default_interface(),
        "adapters": list_adapters(),
        "scans": list_scans(),
        "scan": active,
        "data_dir": SCANS_DIR,
        "saves_files": bool(DOWNLOADS_DIR),
    })


@app.route("/api/export", methods=["POST"])
def api_export():
    """Save an exported image in Downloads. Only for the desktop app; browsers download it themselves."""
    if not DOWNLOADS_DIR:
        return jsonify({"error": "Not available here."}), 404
    data = request.get_data()
    if request.mimetype != "image/png" or not data.startswith(b"\x89PNG"):
        return jsonify({"error": "That is not an image."}), 400
    base = slugify(request.args.get("name"))[:120]
    os.makedirs(DOWNLOADS_DIR, exist_ok=True)
    n = 1
    while True:
        name = f"{base}.png" if n == 1 else f"{base}-{n}.png"
        try:
            with open(os.path.join(DOWNLOADS_DIR, name), "xb") as fh:
                fh.write(data)
            return jsonify({"file": name})
        except FileExistsError:
            n += 1


@app.route("/api/scans", methods=["GET"])
def api_scans_list():
    return jsonify({"scans": list_scans()})


@app.route("/api/scans", methods=["POST"])
def api_scans_create():
    global _active_scan
    name = (request.json or {}).get("name", "").strip()
    if not name:
        return jsonify({"error": "A scan name is required."}), 400
    scan_id = create_scan(name)
    _active_scan = scan_id
    return jsonify({"scan": scan_state(scan_id)})


@app.route("/api/scans/<scan_id>", methods=["GET"])
def api_scans_read(scan_id):
    """Read a scan without making it the active one (used for previews)."""
    state = scan_state(scan_id)
    if state is None:
        return jsonify({"error": "Scan not found."}), 404
    return jsonify({"scan": state})


@app.route("/api/scans/<scan_id>/open", methods=["POST"])
def api_scans_open(scan_id):
    global _active_scan
    state = scan_state(scan_id)
    if state is None:
        return jsonify({"error": "Scan not found."}), 404
    _active_scan = scan_id
    return jsonify({"scan": state})


@app.route("/api/scans/<scan_id>", methods=["DELETE"])
def api_scans_delete(scan_id):
    global _active_scan
    import shutil
    path = scan_dir(scan_id)
    if not os.path.isdir(path):
        return jsonify({"error": "Scan not found."}), 404
    shutil.rmtree(path, ignore_errors=True)
    if _active_scan == scan_id:
        _active_scan = None
    return jsonify({"ok": True})


def _require_active():
    if not _active_scan or read_manifest(_active_scan) is None:
        return None
    return _active_scan


# --------------------------------------------------------------------------- #
# Routes — floor plan
# --------------------------------------------------------------------------- #

@app.route("/media/floorplan")
def media_floorplan():
    scan_id = request.args.get("scan") or ""
    if scan_id not in os.listdir(SCANS_DIR):
        return ("No floor plan", 404)
    for floor in read_floors(scan_id)["floors"]:
        if floor["id"] == request.args.get("floor") and floor.get("image"):
            return send_from_directory(scan_dir(scan_id), floor["image"]["file"])
    return ("No floor plan", 404)


def _drop_unused_images(scan_id, before, after):
    kept = {f["image"]["file"] for f in after if f.get("image")}
    for floor in before:
        name = (floor.get("image") or {}).get("file")
        if name and name not in kept:
            with contextlib.suppress(OSError):
                os.remove(os.path.join(scan_dir(scan_id), os.path.basename(name)))


@app.route("/api/floors/image", methods=["POST"])
def api_floor_image():
    """Use an uploaded image as a floor's plan. Without a floor id, add a floor on top."""
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify({"error": "No file provided"}), 400

    from PIL import Image
    try:
        with Image.open(file.stream) as img:
            (width, height), kind = img.size, (img.format or "png").lower()
    except Exception as exc:  # noqa: BLE001 - report bad uploads
        return jsonify({"error": f"Not a valid image: {exc}"}), 400

    data = read_floors(scan_id)
    before = list(data["floors"])
    floor_id = request.form.get("floor")
    old = next((f for f in before if f["id"] == floor_id), None)
    if floor_id and not old:
        return jsonify({"error": "Floor not found."}), 404
    if not old:
        floor_id = f"floor-{uuid.uuid4().hex[:8]}" if before else data["base"]

    stored = f"plan-{uuid.uuid4().hex[:8]}.{re.sub('[^a-z0-9]', '', kind)}"
    file.stream.seek(0)
    file.save(os.path.join(scan_dir(scan_id), stored))
    floor = clean_floor({"id": floor_id, "name": old["name"] if old else request.form.get("name"),
                         "scale_px_per_m": image_scale(width)})
    version = ((old or {}).get("image") or {}).get("version") or 0
    floor["image"] = {"file": stored, "width": width, "height": height, "version": version + 1}
    layout = read_layout(scan_id)
    data["floors"] = [floor if f is old else f for f in before] if old else before + [floor]
    for version in layout["versions"]:            # positions on the previous plan mean nothing on this one
        version["devices"][floor_id] = []
    layout["places"] = [p for p in layout["places"] if p["floor"] != floor_id]
    write_layout(scan_id, layout)
    write_floors(scan_id, data)
    _drop_unused_images(scan_id, before, data["floors"])
    return jsonify({"scan": scan_state(scan_id), "floor": floor_id})


@app.route("/api/floors", methods=["PUT"])
def api_floors_save():
    """Save every floor from the editor.

    Floors listed in "deleted" also lose their readings; the editor asks first.
    """
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409
    body = request.json or {}
    data = read_floors(scan_id)
    before = data["floors"]
    images = {f["id"]: f.get("image") for f in before}

    floors, ids = [], set()
    for raw in (body.get("floors") or []):
        floor = clean_floor(raw)
        if not floor["id"] or floor["id"] in ids:
            return jsonify({"error": "Every floor needs its own id."}), 400
        ids.add(floor["id"])
        floor["image"] = images.get(floor["id"]) if raw.get("image") else None
        floors.append(floor)
    if not floors:
        return jsonify({"error": "A plan needs at least one floor."}), 400

    gone = {str(i) for i in (body.get("deleted") or [])} & set(images) - ids
    doomed = {p["source"] for p in load_points(scan_id) if p["floor"] in gone}
    if not before:
        data["base"] = floors[0]["id"]
    # Devices drawn in the editor belong to the version being shown.
    layout = read_layout(scan_id)
    active_version(layout)["devices"] = {f["id"]: f["devices"] for f in floors}
    write_layout(scan_id, clean_layout(layout, [f["id"] for f in floors]))
    data["floors"] = [dict(f, devices=[]) for f in floors]
    write_floors(scan_id, data)
    for source in doomed:
        with contextlib.suppress(OSError):
            os.remove(os.path.join(scan_dir(scan_id), source))
    _drop_unused_images(scan_id, before, floors)
    return jsonify({"scan": scan_state(scan_id)})


@app.route("/api/layout", methods=["PUT"])
def api_layout_save():
    """Save versions, where their equipment is, and the places that matter.

    Versions listed in "deleted" also lose their readings; the browser asks first.
    """
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409
    body = request.json or {}
    layout = clean_layout(body, [f["id"] for f in read_floors(scan_id)["floors"]])
    ids = [v["id"] for v in layout["versions"]]
    if not ids or not all(ids) or len(set(ids)) != len(ids):
        return jsonify({"error": "Every version needs its own id."}), 400
    if layout["active"] not in ids:
        layout["active"] = ids[0]
    gone = {str(i) for i in (body.get("deleted") or [])} - set(ids)
    doomed = {p["source"] for p in load_points(scan_id) if p["version"] in gone}
    write_layout(scan_id, layout)
    for source in doomed:
        with contextlib.suppress(OSError):
            os.remove(os.path.join(scan_dir(scan_id), source))
    return jsonify({"version": layout["active"], "versions": layout["versions"], "places": layout["places"],
                    "points": load_points(scan_id)})


# --------------------------------------------------------------------------- #
# Routes — AI models
# --------------------------------------------------------------------------- #

@app.route("/api/ai")
def api_ai_status():
    return jsonify({"providers": ai_models.status()})


@app.route("/api/ai/key", methods=["PUT"])
def api_ai_key():
    body = request.json or {}
    try:
        ai_models.set_key(body.get("provider"), body.get("key"))
    except ai_models.AIError as exc:
        return jsonify({"error": str(exc)}), 400
    return jsonify({"providers": ai_models.status()})


@app.route("/api/ai/suggest", methods=["POST"])
def api_ai_suggest():
    body = request.json or {}
    try:
        return jsonify(ai_models.suggest(body.get("provider"), body.get("model"), body.get("place") or {}))
    except ai_models.AIError as exc:
        return jsonify({"error": str(exc)}), 502


# --------------------------------------------------------------------------- #
# Routes — readings
# --------------------------------------------------------------------------- #

@app.route("/api/readings/delete", methods=["POST"])
def api_readings_delete():
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409
    sources = (request.json or {}).get("sources", [])
    folder = scan_dir(scan_id)
    deleted = 0
    for source in sources:
        name = os.path.basename(str(source))          # guard against path traversal
        if not (name.startswith("analysis_") and name.endswith(".json")):
            continue
        path = os.path.join(folder, name)
        if os.path.isfile(path):
            try:
                os.remove(path)
                deleted += 1
            except OSError:
                pass
    return jsonify({"deleted": deleted, "points": load_points(scan_id)})


# --------------------------------------------------------------------------- #
# Routes — analysis (SSE)
# --------------------------------------------------------------------------- #

@app.route("/api/analyze")
def api_analyze():
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409

    x = _num(request.args.get("x"))
    y = _num(request.args.get("y"))
    if x is None or y is None:
        return jsonify({"error": "x and y are required"}), 400

    floors = read_floors(scan_id)
    floor = request.args.get("floor")
    if floor not in {f["id"] for f in floors["floors"]}:
        floor = floors["base"]
    layout = read_layout(scan_id)
    version = request.args.get("version")
    if version not in {v["id"] for v in layout["versions"]}:
        version = active_version(layout)["id"]

    interface = request.args.get("interface") or None
    iperf_server = request.args.get("iperf_server") or None

    def _count(name, default, low, high):
        value = request.args.get(name, default, type=int)
        return max(low, min(high, value if value is not None else default))

    pings = _count("pings", 10, 3, 50)
    speed_seconds = _count("speed_seconds", 10, 3, 60)

    def generate():
        if not _analysis_lock.acquire(blocking=False):
            yield _sse("error", {"message": "An analysis is already running."})
            yield _sse("done", {})
            return

        q = queue.Queue()
        writer = QueueWriter(q)

        def worker():
            try:
                with contextlib.redirect_stdout(writer):
                    analyzer = WiFiAnalyzer(
                        interface=interface, iperf_server=iperf_server, x=x, y=y)
                    analyzer.measure_latency = functools.partial(
                        analyzer.measure_latency, count=pings)
                    analyzer.measure_throughput = functools.partial(
                        analyzer.measure_throughput, duration=speed_seconds)
                    print(f"Interface: {analyzer.interface}  |  OS: {analyzer.os_type}")
                    result = analyzer.analyze_once()
                    result["floor"] = floor
                    result["version"] = version
                    analyzer.results.append(result)
                writer.flush()

                ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                fname = f"analysis_{ts}_{x}_{y}.json"
                with open(os.path.join(scan_dir(scan_id), fname), "w") as fh:
                    json.dump([result], fh, indent=2, default=str)

                q.put(("result", {"point": normalize_point(result, fname), "file": fname}))
            except Exception as exc:  # noqa: BLE001 - surface to the client
                q.put(("error", {"message": str(exc)}))
            finally:
                q.put(("done", None))

        threading.Thread(target=worker, daemon=True).start()
        try:
            while True:
                kind, payload = q.get()
                if kind == "done":
                    yield _sse("done", {})
                    break
                yield _sse(kind, payload)
        finally:
            _analysis_lock.release()

    return Response(generate(), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


if __name__ == "__main__":
    host = os.environ.get("HMH_HOST", "127.0.0.1")
    port = int(os.environ.get("HMH_PORT", "5000"))
    print(f"HeatMapHero web UI  →  http://{host}:{port}")
    print(f"Data directory: {DATA_DIR}")
    app.run(host=host, port=port, debug=False, threaded=True)
