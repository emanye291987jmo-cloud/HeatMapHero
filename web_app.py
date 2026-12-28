"""
HeatMapHero — Web UI backend.

A small Flask server that drives the existing cross-platform WiFiAnalyzer from a
browser. Work is organised into **scans**: each scan is a self-contained project
folder under web_data/scans/<id>/ holding its own floor plan, every analysis
reading, and a scan.json manifest. On launch the UI asks the user to create a
new scan or open an existing one.

Runs the same on Windows, macOS and Linux. Start with:

    python web_app.py

then open http://127.0.0.1:5000 in a browser.
"""

import contextlib
import glob
import importlib.util
import io
import json
import os
import platform
import queue
import re
import subprocess
import threading
from datetime import datetime

from flask import (Flask, Response, jsonify, render_template, request,
                   send_from_directory)

# --------------------------------------------------------------------------- #
# Paths and the WiFiAnalyzer import
# --------------------------------------------------------------------------- #

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "web_data")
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


def design_path(scan_id):
    return os.path.join(scan_dir(scan_id), "floorplan.design.json")


def read_design(scan_id):
    """The editable floor-plan design (rooms + devices + scale), or None."""
    try:
        with open(design_path(scan_id)) as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return None


def write_design(scan_id, design):
    with open(design_path(scan_id), "w") as fh:
        json.dump(design, fh, indent=2)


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
            "has_floorplan": bool(manifest.get("floorplan")),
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


def normalize_point(data, source):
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
    for path in sorted(glob.glob(os.path.join(scan_dir(scan_id), "analysis_*.json"))):
        try:
            with open(path) as fh:
                data = json.load(fh)
        except (OSError, json.JSONDecodeError):
            continue
        source = os.path.basename(path)
        for record in (data if isinstance(data, list) else [data]):
            point = normalize_point(record, source)
            if point:
                points.append(point)
    points.sort(key=lambda p: p.get("timestamp") or "")
    return points


def floorplan_info(scan_id):
    manifest = read_manifest(scan_id)
    fp = manifest.get("floorplan") if manifest else None
    if not fp or not os.path.exists(os.path.join(scan_dir(scan_id), fp["file"])):
        return None
    return {
        "url": f"/media/floorplan?scan={scan_id}&v={fp.get('version', 0)}",
        "width": fp["width"],
        "height": fp["height"],
        "name": fp.get("name", fp["file"]),
        "design": read_design(scan_id),
    }


def scan_state(scan_id):
    manifest = read_manifest(scan_id)
    if not manifest:
        return None
    return {
        "id": manifest["id"],
        "name": manifest["name"],
        "created": manifest.get("created"),
        "floorplan": floorplan_info(scan_id),
        "points": load_points(scan_id),
    }


# --------------------------------------------------------------------------- #
# Adapters
# --------------------------------------------------------------------------- #

def list_adapters():
    adapters = []
    try:
        if OS_TYPE == "windows":
            out = subprocess.check_output(
                ["netsh", "wlan", "show", "interfaces"], text=True, shell=True)
            for line in out.splitlines():
                if line.strip().startswith("Name") and ":" in line:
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
            try:
                out = subprocess.check_output(
                    ["iwconfig"], text=True, stderr=subprocess.DEVNULL)
                for line in out.splitlines():
                    if "IEEE 802.11" in line:
                        adapters.append(line.split()[0])
            except (OSError, subprocess.CalledProcessError):
                pass
            adapters = adapters or ["wlan0", "wlan1"]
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
    })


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
    scan_id = request.args.get("scan") or _active_scan
    manifest = read_manifest(scan_id) if scan_id else None
    fp = manifest.get("floorplan") if manifest else None
    if not fp:
        return ("No floor plan", 404)
    return send_from_directory(scan_dir(scan_id), fp["file"])


@app.route("/api/floorplan", methods=["POST"])
def api_floorplan_upload():
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409
    if "file" not in request.files or not request.files["file"].filename:
        return jsonify({"error": "No file provided"}), 400

    from PIL import Image
    file = request.files["file"]
    ext = os.path.splitext(file.filename)[1].lower() or ".png"
    stored = "floorplan" + ext
    folder = scan_dir(scan_id)

    for old in glob.glob(os.path.join(folder, "floorplan.*")):
        try:
            os.remove(old)
        except OSError:
            pass

    dest = os.path.join(folder, stored)
    file.save(dest)
    try:
        with Image.open(dest) as img:
            width, height = img.size
    except Exception as exc:  # noqa: BLE001 - report bad uploads
        os.remove(dest)
        return jsonify({"error": f"Not a valid image: {exc}"}), 400

    manifest = read_manifest(scan_id)
    version = (manifest.get("floorplan") or {}).get("version", 0) + 1
    manifest["floorplan"] = {
        "file": stored, "name": file.filename,
        "width": width, "height": height, "version": version,
    }
    write_manifest(scan_id, manifest)
    return jsonify(floorplan_info(scan_id))


@app.route("/api/floorplan", methods=["DELETE"])
def api_floorplan_clear():
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409
    manifest = read_manifest(scan_id)
    manifest["floorplan"] = None
    write_manifest(scan_id, manifest)
    for old in glob.glob(os.path.join(scan_dir(scan_id), "floorplan.*")):
        try:
            os.remove(old)
        except OSError:
            pass
    return jsonify({"ok": True})


@app.route("/api/floorplan/design", methods=["POST"])
def api_floorplan_design_save():
    """Persist the editable floor-plan design (rooms + devices + scale).

    The designer stores the rendered PNG via POST /api/floorplan first, then
    calls this with the editable JSON so the plan can be re-opened and edited.
    """
    scan_id = _require_active()
    if not scan_id:
        return jsonify({"error": "No active scan."}), 409

    body = request.json or {}

    def _f(value, fallback=0.0):
        try:
            return float(value)
        except (TypeError, ValueError):
            return fallback

    rooms = []
    for r in (body.get("rooms") or []):
        rooms.append({
            "id": str(r.get("id", "")),
            "name": str(r.get("name", "") or ""),
            "x": _f(r.get("x")), "y": _f(r.get("y")),
            "w": _f(r.get("w")), "h": _f(r.get("h")),
        })

    devices = []
    for d in (body.get("devices") or []):
        dtype = str(d.get("type", "router"))
        if dtype not in ("router", "mesh", "repeater", "modem"):
            dtype = "router"
        devices.append({
            "id": str(d.get("id", "")),
            "type": dtype,
            "label": str(d.get("label", "") or ""),
            "x": _f(d.get("x")), "y": _f(d.get("y")),
        })

    design = {
        "version": 1,
        "scale_px_per_m": _f(body.get("scale_px_per_m"), 40.0) or 40.0,
        "width": _f(body.get("width")),
        "height": _f(body.get("height")),
        "rooms": rooms,
        "devices": devices,
    }
    write_design(scan_id, design)
    return jsonify({"ok": True, "design": design})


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

    interface = request.args.get("interface") or None
    iperf_server = request.args.get("iperf_server") or None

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
                    print(f"Interface: {analyzer.interface}  |  OS: {analyzer.os_type}")
                    result = analyzer.analyze_once()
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
