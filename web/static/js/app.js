/* ============================================================================
   HeatMap Hero: home, new scan, measuring on the map, readings, log, export.
   The URL hash says where you are: "" home, #/new, or #scan-id.
   ========================================================================== */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const H = HeatMap, S = Settings, readings = I18N.readings;

  const state = {
    scan: null,
    scene: null,           // { floors, points }, from MapView.load
    floor: 0,              // which floor is shown
    points: [],            // its readings
    metric: S.get("metric"),
    active: null,          // source id of the reading shown in detail
    selecting: false,
    selected: new Set(),
    pending: null,         // { x, y } spot waiting for confirmation or being measured
    busy: false,
  };
  const points = () => state.points;
  const floor = () => (state.scene ? state.scene.floors[state.floor] : null);
  // Replace every reading of the scan. The map keeps its heat until this list changes.
  function setPoints(all) {
    state.scene.points = all;
    state.points = all.filter((p) => p.floor === floor().id && p.version === state.scene.version);
  }
  let here = location.hash;     // last hash shown, restored when navigation is refused

  // ---- helpers ------------------------------------------------------------- //
  let savesFiles = false;        // in the desktop app, exports are saved by the server
  async function api(url, options = {}) {
    let res;
    try { res = await fetch(url, options); }
    catch { throw new Error(t(savesFiles ? "HeatMap Hero stopped responding. Close it and open it again." : "The HeatMap Hero server is not responding. Check that it is still running in the terminal.")); }
    let data = {};
    try { data = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok) throw new Error(data.error ? t(data.error) : t("The server returned an error ({code}).", { code: res.status }));
    return data;
  }
  const postJSON = (url, body) => api(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const fail = (err) => { log(err.message, true); UI.toast(err.message, { error: true }); };

  function node(tag, props = {}, ...children) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...children.filter((c) => c != null && c !== false));
    return n;
  }
  function swatch(color) {
    const s = node("span", { className: "swatch" });
    s.style.background = H.rgb(color);
    return s;
  }
  const VIEWS = ["home", "new", "scan"];
  function show(view) {
    VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== view; });
    UI.hideToast();
  }

  // ---- log ----------------------------------------------------------------- //
  function log(line, isError = false) {
    const text = line.trim();
    if (!text) return;
    const row = node("span", { textContent: `${new Date().toLocaleTimeString("en-GB")}  ${text}\n` });
    if (isError || /error|failed|timed out|not found/i.test(text)) row.className = "is-error";
    $("log-text").append(row);
    $("log-text").scrollTop = $("log-text").scrollHeight;
    $("log-last").textContent = text;
  }
  function renderLog() {
    const open = S.get("logOpen");
    $("log").hidden = !S.get("logBar");
    $("log-text").hidden = !open;
    $("log-toggle").setAttribute("aria-expanded", open);
    $("log-last").hidden = open;
    $("log-copy").hidden = $("log-clear").hidden = !open;
    if (!$("log-text").textContent) $("log-last").textContent = t("Nothing logged yet");
    $("log-text").scrollTop = $("log-text").scrollHeight;
  }
  const showLog = () => { S.set("logBar", true); S.set("logOpen", true); };

  // ---- home ---------------------------------------------------------------- //
  let scans = [];
  let shownId = null, previewTimer, previewRun = 0;
  const previews = new Map();     // scan id -> scene, for this visit to the home page

  async function goHome() {
    state.scan = null;
    clearPin();
    document.title = "HeatMap Hero";
    show("home");
    previews.clear();
    shownId = null;
    $("scan-search").value = "";
    try { scans = (await api("/api/scans")).scans; } catch (err) { fail(err); return; }
    renderScans();
    const first = scans.find((s) => s.readings) || scans.find((s) => s.floors.length) || scans[0];
    if (first) preview(first.id);
    else { $("preview-info").hidden = $("preview-canvas").hidden = true; }
  }

  function renderScans() {
    const q = $("scan-search").value.trim().toLowerCase();
    const shown = scans.filter((s) => s.name.toLowerCase().includes(q));
    $("home-empty").hidden = !!scans.length;
    $("scan-search").hidden = scans.length < 6;
    $("search-empty").hidden = !scans.length || !!shown.length;
    $("scan-list").hidden = !shown.length;
    $("scan-list").replaceChildren(...shown.map((s) => {
      const open = node("button", { className: "scans__open", type: "button" }, thumb(s),
        node("span", {}, node("strong", { textContent: s.name }), node("span", { className: "muted", textContent: scanNote(s) })));
      open.addEventListener("click", () => { location.hash = s.id; });
      open.addEventListener("focus", () => preview(s.id, 150));
      const del = node("button", { className: "btn btn--quiet scans__delete", type: "button", textContent: t("Delete") });
      del.setAttribute("aria-label", t("Delete {name}", { name: s.name }));
      del.addEventListener("click", () => deleteScan(s));
      const li = node("li", { className: s.id === shownId ? "is-shown" : "" }, open, del);
      li.dataset.id = s.id;
      li.addEventListener("mouseenter", () => preview(s.id, 150));
      li.addEventListener("mouseleave", () => clearTimeout(previewTimer));
      return li;
    }));
  }

  function scanNote(s) {
    const d = new Date(s.created);
    const date = isNaN(d) ? "" : d.toLocaleDateString(I18N.locale(), { dateStyle: "medium" });
    return [s.versions > 1 && t("{n} versions", { n: s.versions }), s.floors.length > 1 && t("{n} floors", { n: s.floors.length }), s.readings ? readings(s.readings) : t("No readings yet"), date].filter(Boolean).join(", ");
  }

  function thumb(s) {
    const box = node("span", { className: "scans__thumb" }), theme = Theme.current(), f = s.floors[0];
    const around = f && Plan.bounds(f);
    if (!around) { box.textContent = t(f ? "Empty floor" : "No plan"); return box; }
    if (f.image) {
      const img = node("img", { alt: "", loading: "lazy" });
      img.addEventListener("load", () => img.classList.toggle("is-inverted", theme.dark && !MapView.isDark(img)));
      img.src = f.image.url;
      box.append(img);
      return box;
    }
    const c = node("canvas", { width: 164, height: 112 });
    MapView.paint(c.getContext("2d"), MapView.viewOf(around, 164, 112, 0.7), f, [], { theme, metric: "rssi", ground: false });
    box.append(c);
    return box;
  }

  async function deleteScan(s) {
    const ok = await UI.confirm({
      title: t("Delete “{name}”?", { name: s.name }), danger: true, action: t("Delete scan"),
      body: s.readings
        ? t("Its floor plan and {readings} will be deleted. This can’t be undone.", { readings: readings(s.readings) })
        : t("This can’t be undone."),
    });
    if (!ok) return;
    try { await api(`/api/scans/${s.id}`, { method: "DELETE" }); await goHome(); } catch (err) { fail(err); }
  }

  function preview(id, delay = 0) {
    clearTimeout(previewTimer);
    if (id === shownId) return;
    previewTimer = setTimeout(async () => {
      const run = ++previewRun;
      try {
        if (!previews.has(id)) previews.set(id, await MapView.load((await api(`/api/scans/${encodeURIComponent(id)}`)).scan));
      } catch { return; }                                     // a preview is optional; opening the scan reports errors
      if (run !== previewRun || $("view-home").hidden) return;
      shownId = id;
      document.querySelectorAll("#scan-list li").forEach((li) => li.classList.toggle("is-shown", li.dataset.id === id));
      drawPreview(true);
    }, delay);
  }

  function drawPreview(appear) {
    const scene = previews.get(shownId), s = scans.find((x) => x.id === shownId), canvas = $("preview-canvas");
    if (!scene || !s) return;
    const mine = scene.points.filter((p) => p.version === scene.version);
    const values = H.usablePoints(mine, "rssi").map((p) => p.metrics.rssi);
    $("preview-info").hidden = false;
    $("preview-name").textContent = s.name;
    const avg = values.reduce((a, b) => a + b, 0) / (values.length || 1);
    $("preview-note").textContent = !scene.floors.length ? t("This scan has no floor plan yet")
      : values.length ? `${t("Average signal")}: ${H.rating("rssi", avg)}, ${H.format("rssi", avg)}` : t("No readings yet");
    $("preview-open").textContent = t(!scene.floors.length ? "Add floor plan" : values.length ? "Open scan" : "Continue scan");

    // Show the first floor that has been measured.
    const shown = scene.floors.find((f) => mine.some((p) => p.floor === f.id)) || scene.floors.find((f) => Plan.bounds(f));
    const near = shown ? mine.filter((p) => p.floor === shown.id) : [], box = shown && Plan.bounds(shown, near);
    canvas.hidden = !box;
    if (!box || !canvas.clientWidth) return;
    const k = window.devicePixelRatio || 1;
    canvas.width = Math.round(canvas.clientWidth * k); canvas.height = Math.round(canvas.clientHeight * k);
    const v = MapView.viewOf(box, canvas.width, canvas.height, k), ctx = canvas.getContext("2d"), theme = Theme.current();
    MapView.paint(ctx, v, shown, near, { ...paintOptions(theme), metric: "rssi", ground: theme.grid.ground });
    MapView.paintTop(ctx, v, shown, near, { theme, metric: "rssi", active: null });
    if (appear) { canvas.classList.remove("is-appearing"); void canvas.offsetWidth; canvas.classList.add("is-appearing"); }
  }

  // ---- new scan: name, then plan -------------------------------------------- //
  // draft.scan is set only once the scan exists on disk, so backing out leaves nothing behind.
  let draft = { name: "", scan: null };

  function goNew(scan = null) {
    draft = { name: scan ? scan.name : "", scan };
    state.scan = scan;
    state.scene = null;
    state.floor = 0;
    state.points = [];
    show("new");
    document.title = `${scan ? scan.name : t("New scan")} - HeatMap Hero`;
    $("new-name").value = draft.name;
    $("new-error").textContent = "";
    newStep(!!scan);
  }
  function newStep(plan) {
    $("new-form").hidden = plan;
    $("new-plan").hidden = !plan;
    $("new-chosen").textContent = draft.name;
    $("new-rename").hidden = !!draft.scan;
    (plan ? $("new-plan-title") : $("new-name")).focus();
  }
  async function ensureScan() {
    if (!draft.scan) draft.scan = (await postJSON("/api/scans", { name: draft.name })).scan;
    return draft.scan;
  }
  // Land in the scan without leaving "new" in the browser history.
  async function enterScan(scan, shown = 0) {
    here = `#${scan.id}`;
    history.replaceState(null, "", here);
    await loadScan(scan, shown);
  }

  // ---- navigation ---------------------------------------------------------- //
  async function route() {
    const hash = location.hash;
    if ((Designer.isOpen() || state.busy) && hash !== here) {      // Back pressed mid-edit or mid-reading
      history.pushState(null, "", here || location.pathname);
      if (state.busy) UI.toast(t("Wait for the current reading to finish."));
      else Designer.requestClose();
      return;
    }
    here = hash;
    if (hash === "#/new") { goNew(); return; }
    const id = decodeURIComponent(hash.slice(1));
    if (!id) { await goHome(); return; }
    try {
      const { scan } = await api(`/api/scans/${encodeURIComponent(id)}/open`, { method: "POST" });
      if (location.hash === hash) await loadScan(scan);
    } catch (err) {
      here = "";
      history.replaceState(null, "", location.pathname);
      await goHome();
      fail(err);
    }
  }

  async function loadScan(scan, show_ = 0) {
    S.set("lastScan", scan.id);
    Layouts.close();
    clearPin();
    state.active = null;
    setSelecting(false);
    if (!scan.floors.length) { goNew(scan); return; }
    const scene = await MapView.load(scan);
    state.scan = scan;
    state.scene = scene;
    state.floor = Math.max(0, Math.min(show_, scene.floors.length - 1));
    Layouts.load();
    setPoints(scene.points);
    $("scan-name").textContent = scan.name;
    document.title = `${scan.name} - HeatMap Hero`;
    show("scan");
    renderAll();
    cam.home();
  }

  function goFloor(i) {
    if (i === state.floor) return;
    if (state.busy) { UI.toast(t("Wait for the current reading to finish.")); return; }
    state.floor = i;
    state.active = null;
    setSelecting(false);
    setPoints(state.scene.points);
    clearPin();
    renderAll();
    cam.home();
  }

  // ---- floor plan ---------------------------------------------------------- //
  let uploadNew = false;          // the next image becomes another floor instead of this floor's plan

  async function uploadPlan(file) {
    if (!file) return;
    try { (await createImageBitmap(file)).close(); }
    catch { UI.toast(t("“{file}” is not an image this browser can open. Use a PNG or JPG file.", { file: file.name }), { error: true }); return; }
    const fromNew = $("view-scan").hidden, replace = !fromNew && !uploadNew;
    if (replace && !(await confirmReplace())) return;
    const form = new FormData();
    form.append("file", file);
    if (replace) form.append("floor", floor().id);
    else form.append("name", t("Floor {n}", { n: fromNew ? 1 : state.scene.floors.length + 1 }));
    try {
      if (fromNew) await ensureScan();
      const data = await api("/api/floors/image", { method: "POST", body: form });
      await enterScan(data.scan, data.scan.floors.findIndex((f) => f.id === data.floor));
    } catch (err) { fail(err); }
  }

  // Readings and drawings use positions on the current plan, so warn before swapping it.
  async function confirmReplace() {
    const f = floor(), n = state.scene.points.filter((p) => p.floor === f.id).length;
    const drawn = f.rooms.length + f.walls.length + f.openings.length + state.scene.places.filter((p) => p.floor === f.id).length > 0
      || state.scene.versions.some((v) => (v.devices[f.id] || []).length);
    if (!drawn && !n) return true;
    const body = [drawn && t("What you drew on this floor will be deleted."),
      n && t("Your {readings} will keep their current positions, so they may not line up with a different plan.", { readings: readings(n) })];
    return UI.confirm({ title: t("Replace floor plan?"), action: t("Replace floor plan"), danger: drawn, body: body.filter(Boolean).join(" ") });
  }

  function openEditor(add = false) {
    if (!$("view-scan").hidden && !Layouts.settle()) return;
    clearPin();
    const from = $("view-scan").hidden ? "new" : "scan";
    const scan = from === "scan" ? { ...state.scan, floors: state.scene.floors, points: state.scene.points }
      : draft.scan || { name: draft.name, floors: [], points: [] };
    $(`view-${from}`).hidden = true;
    UI.hideToast();
    Designer.open(scan, { floor: state.floor, add }, {
      createScan: ensureScan,
      onSave: async (saved, shown) => { await enterScan(saved, shown); UI.toast(t("Floor plan saved.")); },
      onCancel: () => { show(from); cam.redraw(); },
    });
  }

  // ---- map ----------------------------------------------------------------- //
  const cam = createCamera($("map-canvas"), {
    scale: () => (floor() ? floor().scale_px_per_m : 100),
    fit: () => {
      const f = floor(), box = (f && Plan.bounds(f, points())) || { x: 0, y: 0, w: 1000, h: 700 };
      return { box, pad: UI.padding($("well")), max: f && f.image ? undefined : 150 };
    },
    draw: drawMap,
    active: () => !$("view-scan").hidden && !Designer.isOpen(),
    tap: onMapClick,
    hover: (p) => { $("map-canvas").style.cursor = state.busy ? "progress" : Layouts.hover(p) || (readingAt(p) ? "pointer" : "crosshair"); },
    down: (p) => { const r = readingAt(p), s = r && cam.toScreen(r.x, r.y); return Layouts.down(p, r ? Math.hypot(s.x - p.x, s.y - p.y) : Infinity); },
    move: Layouts.move, up: Layouts.up, cancel: Layouts.cancel,
    controls: $("map-camera"),
  });
  const paintOptions = (theme) => ({ theme, metric: state.metric, strength: S.get("strength") / 100, reach: S.get("reach") });

  function drawMap() {
    const f = floor();
    if (!f || $("view-scan").hidden) return;
    const v = cam.view(), ctx = $("map-canvas").getContext("2d"), theme = Theme.current();
    MapView.paint(ctx, v, f, points(), { ...paintOptions(theme), grid: S.get("grid"), ground: theme.grid.ground, estimate: Layouts.estimate(theme) });
    MapView.paintTop(ctx, v, f, markers(), { theme, metric: state.metric, active: state.active });
    Layouts.draw(ctx, v, theme);
    placePin();
  }

  const NONE = [];
  const markers = () => (Layouts.hidesReadings() ? NONE : points());
  function readingAt(p) {
    let best = null, bestD = 16;
    markers().forEach((q) => {
      const s = cam.toScreen(q.x, q.y), d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d <= bestD) { best = q; bestD = d; }
    });
    return best;
  }

  function onMapClick(p) {
    if (state.busy) { UI.toast(t("Wait for the current reading to finish.")); return; }
    if (Layouts.tap(p)) return;
    const hit = readingAt(p);
    if (hit) { clearPin(); selectReading(hit.source); return; }
    const spot = cam.toWorld(p), f = floor(), box = Plan.bounds(f), out = f.image ? 0 : f.scale_px_per_m * 2;
    if (!box || spot.x < box.x - out || spot.y < box.y - out || spot.x > box.x + box.w + out || spot.y > box.y + box.h + out) {
      // The grid goes on forever; the plan does not.
      if (state.pending) clearPin();
      else if (state.active) selectReading(null);
      else UI.toast(t("Click on the floor plan to measure there."));
      return;
    }
    selectReading(null);
    state.pending = { x: Math.round(spot.x * 10) / 10, y: Math.round(spot.y * 10) / 10 };
    $("pin").hidden = false;
    $("notice").hidden = true;
    if (!S.get("confirm")) { measure(); return; }
    askPin();
    $("pin-measure").focus({ preventScroll: true });
  }

  function askPin() {
    $("pin-ask").hidden = false;
    $("pin-busy").hidden = $("pin-radar").hidden = true;
    $("pin-ask-note").textContent = t(S.get("speedOn")
      ? "Take this computer to the spot, then measure. Includes a speed test."
      : "Take this computer to the spot, then measure.");
    placePin();
  }
  function clearPin() {
    state.pending = null;
    $("pin").hidden = true;
    if (state.scene) renderNotice();
  }

  // Keep the card inside the map: above the spot if it fits, otherwise below.
  // It leaves with the spot when the spot is moved out of sight.
  function placePin() {
    if (!state.pending || !state.scene) return;
    const well = $("well"), card = $("pin-card"), { x, y } = cam.toScreen(state.pending.x, state.pending.y);
    $("pin").style.left = `${x}px`;
    $("pin").style.top = `${y}px`;
    const w = card.offsetWidth, h = card.offsetHeight, gap = 24, edge = 12;
    const seen = x > 0 && y > 0 && x < well.clientWidth && y < well.clientHeight;
    const left = x - w / 2, above = y - gap - h;
    card.style.left = `${(seen ? Math.max(edge, Math.min(well.clientWidth - w - edge, left)) : left) - x}px`;
    card.style.top = `${(above >= edge || !seen ? above : Math.min(y + gap, well.clientHeight - h - edge)) - y}px`;
  }

  // ---- measuring ----------------------------------------------------------- //
  function measure() {
    if (state.busy || !state.pending) return;
    const server = S.get("speedOn") ? S.get("speedServer") : "";
    if (S.get("speedOn") && !server) {
      askPin();
      SettingsPanel.open("measuring");
      return;
    }
    const { x, y } = state.pending;
    const params = new URLSearchParams({ x, y, floor: floor().id, version: state.scene.version, pings: S.get("pings") });
    const adapter = SettingsPanel.adapter();
    if (adapter) params.set("interface", adapter);
    if (server) { params.set("iperf_server", server); params.set("speed_seconds", S.get("speedSeconds")); }

    setBusy(true);
    UI.hideToast();
    $("pin-ask").hidden = true;
    $("pin-busy").hidden = $("pin-radar").hidden = false;
    $("pin-step").textContent = t("Reading signal");
    placePin();
    log(`Measuring at x=${x}, y=${y}, ${floor().name}`);

    const es = new EventSource(`/api/analyze?${params}`);
    let point = null, error = null;

    const finish = () => {
      es.close();
      if (!state.busy) return;
      setBusy(false);
      if (error || !point) {
        askPin();                      // keep the pin so the same spot can be tried again
        const message = error || t("The reading was not saved.");
        log(message, true);
        UI.chime(false);
        UI.toast(t("Couldn’t measure this spot. {error}", { error: message }), { error: true, action: t("Show log"), onAction: showLog });
        return;
      }
      log(`Saved: ${typeof point.metrics.rssi === "number" ? `${point.metrics.rssi} dBm` : "no signal value"}`);
      setPoints([...state.scene.points, point]);
      if (S.get("openAfter")) { Layouts.close(); state.active = point.source; } else state.active = null;
      clearPin();
      renderAll();
      reportResult(point, !!server);
    };

    es.addEventListener("log", (e) => {
      const { line } = JSON.parse(e.data);
      log(line);
      if (line.startsWith("Measuring latency")) $("pin-step").textContent = t("Checking latency");
      else if (line.startsWith("Measuring throughput")) $("pin-step").textContent = t("Testing speed");
    });
    es.addEventListener("result", (e) => { point = JSON.parse(e.data).point; });
    es.addEventListener("done", finish);
    // Both a server-sent "error" event (has data) and a dropped connection land here.
    es.addEventListener("error", (e) => {
      if (e.data) { error = JSON.parse(e.data).message; return; }
      error = error || t("The connection to the HeatMap Hero server was lost.");
      finish();
    });
  }

  function setBusy(on) {
    state.busy = on;
    $("well").classList.toggle("is-busy", on);
    ["btn-home", "btn-export", "btn-optimize", "detail-delete", "select-toggle"].forEach((id) => { $(id).disabled = on; });
    document.querySelectorAll("#view-scan .bar .menu").forEach((m) => { m.open = false; m.inert = on; });
  }

  function reportResult(p, wantedSpeed) {
    const more = { error: true, action: t("Show log"), onAction: showLog };
    const noSignal = typeof p.metrics.rssi !== "number";
    const noSpeed = wantedSpeed && typeof p.metrics.tcp_throughput !== "number";
    UI.chime(!noSignal && !noSpeed);
    if (noSignal) UI.toast(t("Saved, but no signal was read. Check that WiFi is on and connected."), more);
    else if (noSpeed) UI.toast(t("Signal saved, but the speed test failed. Check the server address."), more);
    else UI.toast(t("Reading saved. Move to the next spot and click it on the plan."));
  }

  // ---- metric tabs, legend, notice ------------------------------------------ //
  function setMetric(key) {
    state.metric = key;
    renderAll();
  }

  function renderTabs() {
    const tab = (key, cls) => {
      const on = key === state.metric;
      const b = node("button", { className: `${cls}${on ? " is-on" : ""}`, type: "button", textContent: t(H.METRICS[key].tab) });
      b.dataset.metric = key;
      b.setAttribute("aria-pressed", on);
      b.addEventListener("click", () => setMetric(key));
      return b;
    };
    const inMore = H.MORE_METRICS.includes(state.metric);
    const items = H.MORE_METRICS.map((key) => tab(key, ""));
    items.forEach((b) => b.setAttribute("data-closes", ""));
    $("metric-tabs").replaceChildren(...H.MAIN_METRICS.map((key) => tab(key, "tab")),
      node("details", { className: `menu${inMore ? " is-on" : ""}` },
        node("summary", { textContent: t(inMore ? H.METRICS[state.metric].tab : "More") }),
        node("div", { className: "menu__body" }, ...items)));
  }

  function renderLegend() {
    const key = state.metric, m = H.METRICS[key];
    if (H.isCategorical(key)) {
      const cats = H.bandCategories(points());
      $("legend").replaceChildren(node("div", { className: "bands" },
        ...(cats.length ? cats.map((c) => node("span", {}, swatch(c.color), c.label)) : [t("No band data yet")])));
      return;
    }
    const at = (n, q) => { n.style.left = `${q * 100}%`; return n; };
    const bar = node("div", { className: "scale__bar" });
    bar.style.background = H.rampCss();
    $("legend").replaceChildren(node("div", { className: "scale" }, bar,
      ...H.CUTS.map((q) => at(node("span", { className: "scale__cut" }), q)),
      ...H.cutValues(key).map((v, i) => at(node("span", { className: "scale__num", textContent: H.format(key, v) }), H.CUTS[i])),
      ...m.words.map((w, i) => at(node("span", { className: "scale__word", textContent: t(w) }), wordAt(i)))));
  }
  // Outer words sit at the ends of the bar, inner ones centered in their range.
  const wordAt = (i) => (i === 0 ? 0 : i === 3 ? 1 : (H.CUTS[i - 1] + H.CUTS[i]) / 2);

  function renderNotice() {
    const has = H.usablePoints(points(), state.metric).length, own = Layouts.notice();
    let text = "";
    if (own != null) text = own;
    else if (!points().length) text = "Go to a spot with this computer, then click that spot on the plan";
    else if (!has) text = ["tcp_throughput", "udp_loss"].includes(state.metric) ? "No speed readings yet. Turn on the speed test" : "These readings have no data for this view";
    $("notice").textContent = own != null ? own : t(text);
    $("notice").hidden = !text || !!state.pending;
  }
  const reload = () => {        // another version, or its readings changed
    state.active = null;
    setSelecting(false);
    setPoints(state.scene.points);
    clearPin();
    renderAll();
  };

  // ---- panel --------------------------------------------------------------- //
  function renderAll() {
    if (!state.scene) return;
    renderTabs();
    renderLegend();
    renderNotice();
    renderPanel();
    Layouts.render();
    UI.floorStack($("map-floors"), state.scene.floors, state.floor, goFloor);
    $("plan-upload").textContent = t(floor().image ? "Upload a different image" : "Use an image instead");
    cam.redraw();
  }

  function renderPanel() {
    const p = points().find((q) => q.source === state.active);
    $("panel-overview").hidden = !!p || Layouts.isOpen();
    $("panel-detail").hidden = !p || Layouts.isOpen();
    $("speed-quick").checked = S.get("speedOn");
    if (p) renderDetail(p);
    else { renderSummary(); renderRows(); }
  }

  function renderSummary() {
    const key = state.metric, m = H.METRICS[key];
    const usable = H.usablePoints(points(), key);
    $("metric-name").textContent = t(m.label);
    $("metric-about").textContent = t(m.about);
    const body = $("summary-body");
    body.replaceChildren();
    if (!usable.length) {
      body.append(node("p", { className: "summary__none", textContent: t(points().length ? "No data for this yet." : "Your results appear here after the first reading.") }));
      return;
    }
    if (H.isCategorical(key)) {
      H.bandCategories(points()).forEach((c) => {
        const n = usable.filter((p) => p.band_ghz === c.key).length;
        body.append(node("div", { className: "bandrow" }, swatch(c.color), c.label, node("b", { textContent: readings(n) })));
      });
      return;
    }
    const values = usable.map((p) => H.rawValue(p, key));
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    body.append(
      node("div", { className: "verdict" }, node("strong", { textContent: H.rating(key, avg) }), node("span", { textContent: H.format(key, avg) })),
      node("p", { className: "verdict__label", textContent: usable.length === 1 ? t("From one reading") : t("Average of {readings}", { readings: readings(usable.length) }) }));
    if (usable.length > 1) {
      const worst = usable.reduce((a, b) => (H.quality(key, H.rawValue(b, key)) < H.quality(key, H.rawValue(a, key)) ? b : a));
      const v = H.rawValue(worst, key);
      const btn = node("button", { className: "worst", type: "button" }, swatch(H.colorFor(key, v)), t(m.worst), node("b", { textContent: H.format(key, v) }));
      btn.addEventListener("click", () => openReading(worst.source));
      body.append(btn);
    }
  }

  const timeOf = (p) => { const d = new Date(p.timestamp); return isNaN(d) ? null : d; };
  const newestFirst = () => [...points()].reverse();

  function renderBulk() {
    const n = state.selected.size;
    $("bulk").hidden = !state.selecting;
    $("bulk-delete").disabled = !n;
    $("bulk-delete").textContent = n ? t("Delete {readings}", { readings: readings(n) }) : t("Delete");
    $("bulk-all").textContent = t(n && n === points().length ? "Select none" : "Select all");
  }

  function renderRows() {
    const key = state.metric, n = points().length;
    $("readings").hidden = !n;
    $("readings-title").textContent = readings(n);
    $("select-toggle").textContent = t(state.selecting ? "Done" : "Select");
    $("readings-tip").hidden = state.selecting || n >= 5;
    renderBulk();
    $("rows").replaceChildren(...newestFirst().map((p) => {
      const v = H.rawValue(p, key), at = timeOf(p);
      const content = [
        swatch(H.colorFor(key, v)),
        node("b", { textContent: H.format(key, v) }),
        node("span", { textContent: H.rating(key, v) }),
        at && node("time", { dateTime: p.timestamp, textContent: at.toLocaleTimeString(I18N.locale(), { timeStyle: "short" }) }),
      ];
      if (state.selecting) {
        const box = node("input", { type: "checkbox", checked: state.selected.has(p.source) });
        box.addEventListener("change", () => {
          if (box.checked) state.selected.add(p.source); else state.selected.delete(p.source);
          renderBulk();
        });
        return node("li", {}, node("label", { className: "row" }, box, ...content));
      }
      const row = node("button", { className: "row", type: "button" }, ...content);
      row.addEventListener("click", () => openReading(p.source));
      return node("li", {}, row);
    }));
  }

  function setSelecting(on) {
    state.selecting = on;
    state.selected.clear();
  }
  function selectReading(source) {
    state.active = source;
    if (source) { setSelecting(false); Layouts.close(); }
    renderPanel();
    Layouts.render();
    renderNotice();
    cam.redraw();
  }
  function openReading(source) {
    if (state.busy) return;
    clearPin();
    selectReading(source);
    const p = points().find((q) => q.source === source);
    if (p) cam.reveal(p.x, p.y);
  }
  function step(by) {
    const list = newestFirst(), i = list.findIndex((p) => p.source === state.active);
    if (list[i + by]) openReading(list[i + by].source);
  }

  // Three-quarter dial filled to the reading's quality.
  function dial(key, v) {
    const R = 92, len = 2 * Math.PI * R * 0.75, categorical = H.isCategorical(key);
    const q = !H.usablePoints([{ metrics: { [key]: v }, band_ghz: v }], key).length ? 0 : categorical ? 1 : Math.max(0.03, H.quality(key, v));
    const arc = (cls, part) => `<circle class="${cls}" cx="109" cy="109" r="${R}" transform="rotate(135 109 109)" stroke-dasharray="${len * part} 999"/>`;
    const svg = node("span");
    svg.innerHTML = `<svg viewBox="0 0 218 218" aria-hidden="true">${arc("dial__track", 1)}${q ? arc("dial__value", q) : ""}</svg>`;
    const full = H.format(key, v), short = categorical ? full : H.format(key, v, false);
    const unit = short.endsWith("%") || short === full ? "" : H.METRICS[key].unit;
    return [svg.firstChild, node("div", { className: `dial__text${short.length > 5 ? " is-long" : ""}` },
      node("b", { textContent: short }), node("small", { textContent: unit || "\u00a0" }), node("strong", { textContent: H.rating(key, v) }))];
  }

  function renderDetail(p) {
    const key = state.metric, v = H.rawValue(p, key), at = timeOf(p);
    const list = newestFirst(), i = list.indexOf(p);
    $("panel-detail").style.setProperty("--tone", H.rgb(H.colorFor(key, v)));
    $("dial").replaceChildren(...dial(key, v));
    $("detail-when").textContent = [t(H.METRICS[key].label), at && at.toLocaleString(I18N.locale(), { dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(", ");
    $("detail-count").textContent = t("Reading {i} of {n}", { i: i + 1, n: list.length });
    $("detail-prev").disabled = i <= 0;
    $("detail-next").disabled = i >= list.length - 1;

    const has = (k) => H.usablePoints([p], k).length;
    $("detail-tiles").replaceChildren(...[...H.MAIN_METRICS, "jitter", "udp_loss"].filter(has).map((k) => {
      const value = H.rawValue(p, k), bar = node("i");
      bar.style.setProperty("--fill", `${Math.max(4, H.quality(k, value) * 100)}%`);
      bar.style.setProperty("--color", H.rgb(H.colorFor(k, value)));
      const tile = node("button", { className: "tile", type: "button" },
        node("span", { textContent: t(H.METRICS[k].tab) }), node("b", { textContent: H.format(k, value) }), bar);
      tile.setAttribute("aria-pressed", k === key);
      tile.addEventListener("click", () => setMetric(k));
      return tile;
    }));

    const known = (x) => x != null && x !== "" && x !== "N/A";
    const fact = (name, value) => node("div", {}, node("dt", { textContent: t(name) }), node("dd", { textContent: value }));
    $("detail-network").replaceChildren(...[
      known(p.ssid) && fact("Network", p.ssid === "<redacted>" ? t("Hidden by macOS") : p.ssid),
      (p.band_ghz || known(p.band)) && fact("Band", p.band_ghz ? H.format("band", p.band_ghz) : String(p.band)),
      known(p.channel) && fact("Channel", String(p.channel)),
      known(p.tx_rate) && fact("Link rate", /^\d+(\.\d+)?$/.test(p.tx_rate) ? `${p.tx_rate} Mbps` : String(p.tx_rate)),
    ].filter(Boolean));
  }

  async function deleteReadings(sources) {
    const n = sources.length, amount = { readings: readings(n) };
    const ok = await UI.confirm({
      title: n === 1 ? t("Delete this reading?") : t("Delete {readings}?", amount),
      body: t("This can’t be undone."), action: n === 1 ? t("Delete reading") : t("Delete {readings}", amount), danger: true,
    });
    if (!ok) return;
    try {
      const data = await postJSON("/api/readings/delete", { sources });
      setPoints((await MapView.load({ ...state.scene, points: data.points })).points);
      state.active = null;
      setSelecting(false);
      renderAll();
      UI.toast(t("Deleted {readings}.", { readings: readings(data.deleted) }));
    } catch (err) { fail(err); }
  }

  // ---- export -------------------------------------------------------------- //
  async function exportPNG() {
    const f = floor(), key = state.metric, m = H.METRICS[key], guess = !!Layouts.estimate(Theme.current());
    const name = [state.scan.name, Layouts.versionName(), state.scene.floors.length > 1 && f.name].filter(Boolean).join(", ");
    const theme = S.get("exportStyle") === "light" ? Theme.get("light") : Theme.current();
    const framed = S.get("exportFrame"), box = Plan.bounds(f, points());
    if (!box) { UI.toast(t("This floor is empty. Draw it first."), { error: true }); return; }
    const W = Math.round(Math.max(1600, Math.min(6000, f.image ? box.w : 0))) * Number(S.get("exportSize")), z = W / box.w, k = W / 1100;
    const planH = Math.round(box.h * z), head = framed ? Math.round(76 * k) : 0, foot = framed ? Math.round(72 * k) : 0;
    const c = document.createElement("canvas");
    c.width = W; c.height = head + planH + foot;
    const ctx = c.getContext("2d");
    ctx.fillStyle = theme.sheet; ctx.fillRect(0, 0, W, c.height);

    const l = document.createElement("canvas"), v = { x: box.x, y: box.y, z, w: W, h: planH, k };
    l.width = W; l.height = planH;
    MapView.paint(l.getContext("2d"), v, f, points(), { ...paintOptions(theme), estimate: Layouts.estimate(theme) });
    MapView.paintTop(l.getContext("2d"), v, f, markers(), { theme, metric: key, active: null });
    ctx.drawImage(l, 0, head);
    if (framed) {
      ctx.fillStyle = theme.text; ctx.textBaseline = "alphabetic";
      ctx.font = `680 ${25 * k}px ${Plan.FONT}`;
      ctx.fillText(name, 26 * k, 36 * k, W - 52 * k);
      ctx.fillStyle = theme.soft; ctx.font = `450 ${14 * k}px ${Plan.FONT}`;
      ctx.fillText([t(guess ? "Estimated signal" : m.label), !guess && readings(H.usablePoints(points(), key).length), new Date().toLocaleDateString(I18N.locale(), { dateStyle: "long" })].filter(Boolean).join(", "), 26 * k, 58 * k);
      H.withRamp(theme, () => exportLegend(ctx, W, head + planH, k, theme));
    }

    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "scan";
    const file = `${slug}-${guess ? "estimate" : m.tab.toLowerCase().replace(/ /g, "-")}`;
    if (savesFiles) {
      const saved = await api(`/api/export?name=${encodeURIComponent(file)}`, { method: "POST", headers: { "Content-Type": "image/png" }, body: blob });
      UI.toast(t("Saved {file} to your downloads.", { file: saved.file }));
      return;
    }
    const a = node("a", { href: URL.createObjectURL(blob), download: `${file}.png` });
    document.body.append(a);             // must be in the page to download in some browsers
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    UI.toast(t("Saved {file} to your downloads.", { file: a.download }));
  }

  function exportLegend(ctx, W, top, k, theme) {
    const key = state.metric, m = H.METRICS[key];
    if (H.isCategorical(key)) {
      let x = 26 * k;
      ctx.font = `570 ${14 * k}px ${Plan.FONT}`; ctx.textAlign = "left";
      H.bandCategories(points()).forEach((cat) => {
        ctx.fillStyle = H.rgb(cat.color); ctx.fillRect(x, top + 28 * k, 16 * k, 16 * k);
        ctx.fillStyle = theme.text; ctx.fillText(cat.label, x + 24 * k, top + 41 * k);
        x += ctx.measureText(cat.label).width + 52 * k;
      });
      return;
    }
    const w = 720 * k, x = (W - w) / 2, y = top + 16 * k;
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    H.ramp().forEach(([q, c]) => grad.addColorStop(q, H.rgb(c)));
    ctx.fillStyle = grad; ctx.fillRect(x, y, w, 12 * k);
    ctx.textAlign = "center";
    H.cutValues(key).forEach((v, i) => {
      const cx = x + w * H.CUTS[i];
      ctx.fillStyle = theme.text; ctx.fillRect(cx - k, y, 2 * k, 17 * k);
      ctx.fillStyle = theme.soft; ctx.font = `450 ${13 * k}px ${Plan.FONT}`;
      ctx.fillText(H.format(key, v), cx, y + 33 * k);
    });
    ctx.fillStyle = theme.text; ctx.font = `620 ${14 * k}px ${Plan.FONT}`;
    m.words.forEach((word, i) => {
      ctx.textAlign = i === 0 ? "left" : i === 3 ? "right" : "center";
      ctx.fillText(t(word), x + w * wordAt(i), y + 33 * k);
    });
  }

  // ---- settings changes ----------------------------------------------------- //
  function onSetting(key) {
    if (["lastScan", "speedServer", "metric", "aiProvider", "claudeModel", "deepseekModel"].includes(key)) return;
    if (key === null || key === "logBar" || key === "logOpen") renderLog();
    if (key === "logBar" || key === "logOpen") return;            // the map resizes by itself
    Theme.apply();
    H.configure();
    if (key === null || key === "band" || /^cut/.test(key)) Layouts.settingsChanged();
    if (key === null || key === "lang") {
      I18N.apply();
      renderLog();
    }
    if (!$("view-scan").hidden) renderAll();
    if (!$("view-home").hidden) { renderScans(); drawPreview(false); }
  }

  // ---- events -------------------------------------------------------------- //
  function wire() {
    // Home
    $("btn-new-scan").addEventListener("click", () => { location.hash = "/new"; });
    $("scan-search").addEventListener("input", renderScans);
    $("preview-open").addEventListener("click", () => { location.hash = shownId; });
    window.addEventListener("hashchange", route);
    document.querySelectorAll("#btn-home, #new-back").forEach((b) => b.addEventListener("click", () => { location.hash = ""; }));

    // New scan
    $("new-form").addEventListener("submit", (e) => {
      e.preventDefault();
      draft.name = $("new-name").value.trim();
      $("new-error").textContent = draft.name ? "" : t("Enter a name to continue.");
      if (draft.name) newStep(true); else $("new-name").focus();
    });
    $("new-rename").addEventListener("click", () => newStep(false));
    $("choose-draw").addEventListener("click", () => openEditor());
    const pickFile = (another) => () => { uploadNew = another; $("file-input").value = ""; $("file-input").click(); };
    $("choose-upload").addEventListener("click", pickFile(false));
    $("file-input").addEventListener("change", (e) => uploadPlan(e.target.files[0]));
    const drop = $("view-new"), ready = () => !$("new-plan").hidden;
    ["dragenter", "dragover"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.toggle("is-drag", ready()); }));
    drop.addEventListener("dragleave", (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove("is-drag"); });
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("is-drag"); if (ready()) uploadPlan(e.dataTransfer.files[0]); });

    // Floor plan menu
    $("plan-edit").addEventListener("click", () => openEditor());
    $("plan-add-draw").addEventListener("click", () => openEditor(true));
    $("plan-add-upload").addEventListener("click", pickFile(true));
    $("plan-upload").addEventListener("click", pickFile(false));
    $("btn-export").addEventListener("click", () => exportPNG().catch(fail));

    // Map
    $("pin-measure").addEventListener("click", measure);
    $("pin-cancel").addEventListener("click", clearPin);

    // Panel
    $("detail-back").addEventListener("click", () => selectReading(null));
    $("detail-prev").addEventListener("click", () => step(-1));
    $("detail-next").addEventListener("click", () => step(1));
    $("detail-delete").addEventListener("click", () => deleteReadings([state.active]));
    $("select-toggle").addEventListener("click", () => { setSelecting(!state.selecting); renderRows(); });
    $("bulk-all").addEventListener("click", () => {
      const all = state.selected.size === points().length;
      state.selected = new Set(all ? [] : points().map((p) => p.source));
      renderRows();
    });
    $("bulk-delete").addEventListener("click", () => deleteReadings([...state.selected]));
    $("speed-quick").addEventListener("change", (e) => {
      S.set("speedOn", e.target.checked);
      if (e.target.checked && !S.get("speedServer")) SettingsPanel.open("measuring");
    });

    // Log
    $("log-toggle").addEventListener("click", () => S.set("logOpen", !S.get("logOpen")));
    $("log-clear").addEventListener("click", () => { $("log-text").replaceChildren(); renderLog(); });
    $("log-copy").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText($("log-text").textContent); UI.toast(t("Log copied.")); } catch (err) { fail(err); }
    });

    document.addEventListener("keydown", (e) => {
      if (state.busy || $("view-scan").hidden || Designer.isOpen() || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") { if (state.pending) clearPin(); else if (Layouts.escape()) return; else if (state.active) selectReading(null); }
      if (state.active && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) {
        if (e.key === "ArrowLeft") step(-1);
        if (e.key === "ArrowRight") step(1);
      }
    });
    new ResizeObserver(() => { if (!$("view-home").hidden) drawPreview(false); }).observe($("preview-map"));
    S.onChange(onSetting);
  }

  // ---- start --------------------------------------------------------------- //
  const wanted = new URLSearchParams(location.search).get("metric");
  if (wanted && H.METRICS[wanted]) state.metric = wanted;
  if (!H.METRICS[state.metric]) state.metric = "rssi";
  I18N.apply();
  wire();
  Layouts.init({ state, cam, api, node, fail, clearPin, render: renderAll, notice: renderNotice, refilter: reload, closeReading: () => { state.active = null; } });
  renderLog();
  document.fonts.load('600 16px "Archivo"').finally(() => {
    if (!location.hash && S.get("startup") === "last" && S.get("lastScan")) {
      here = `#${S.get("lastScan")}`;
      history.pushState(null, "", here);
    }
    route();
    api("/api/state").then((data) => {
      SettingsPanel.setInfo(data);
      savesFiles = data.saves_files;
      log(`Connected. System: ${data.os}, adapter: ${SettingsPanel.adapter()}`);
    }).catch(fail);
  });
})();
