/* ============================================================================
   What can change without touching the plan: where the equipment is, the points
   of interest, the versions of a scan, and the panel that looks for better spots.

   A version is { id, name, description, created, devices: { floorId: [device] } }
   and owns the readings taken that way. Moving equipment in a version that has
   readings does not overwrite it: the change waits in `draft` until the person
   says whether it is a new version.
   ========================================================================== */

const Layouts = (() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const H = HeatMap, S = Settings, readings = I18N.readings;
  const TYPES = { router: "Router", mesh: "Mesh node", repeater: "Repeater", modem: "Modem" };
  const PROVIDERS = { claude: "Claude", deepseek: "DeepSeek" };

  let app = null;            // { state, cam, api, node, fail, render, goFloor, clearPin, refilter }
  let isOpen = false;        // the Optimize panel
  let draft = null;          // devices by floor, waiting for a decision
  let results = null;        // { now, list: [{ title, by, reason, devices, report }], tips }
  let shown = -1;            // which result is on the map
  let drag = null;           // { kind, item, orig, p0, moved }
  let placing = null;        // { type, at, carried } type: a device type or "place"
  let picked = null;         // id of the device or point highlighted in the panel
  let wanted = null;         // estimate on the map: true, false, or null to decide by itself
  let working = "";          // "search" | "ask"
  let providers = null, notes = "", seq = 0, revision = 0;

  const scene = () => app.state.scene;
  const version = () => scene().versions.find((v) => v.id === scene().version);
  const nameOf = (v) => v.name || t("Original");
  const uid = (p) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
  const floorAt = (id) => scene().floors.findIndex((f) => f.id === id);
  const el = (...args) => app.node(...args);

  // ---- current equipment ----------------------------------------------------- //
  const current = () => (shown >= 0 ? results.list[shown].devices : draft || version().devices);
  function sync() { scene().floors.forEach((f) => { f.devices = current()[f.id] || []; }); }
  const flat = (byFloor) => scene().floors.flatMap((f) => (byFloor[f.id] || []).map((d) => ({ floor: f, d })));
  const emitters = (byFloor) => flat(byFloor).filter(({ d }) => Radio.emits(d));
  const taken = (id = scene().version) => scene().points.filter((p) => p.version === id);

  // Between the plan's units and meters.
  const toSpot = (floorId, o) => { const f = floorAt(floorId), k = scene().floors[f].scale_px_per_m; return { x: o.x / k, y: o.y / k, f }; };
  const toDevices = (byFloor) => flat(byFloor).map(({ floor, d }) => ({ id: d.id, type: d.type, locked: d.locked, wired: d.wired, ...toSpot(floor.id, d) }));
  function fromDevices(list) {
    const known = new Map(flat(version().devices).concat(draft ? flat(draft) : []).map(({ d }) => [d.id, d]));
    const out = Object.fromEntries(scene().floors.map((f) => [f.id, []]));
    list.forEach((d) => { const f = scene().floors[d.f]; out[f.id].push({ ...known.get(d.id), x: d.x * f.scale_px_per_m, y: d.y * f.scale_px_per_m }); });
    return out;
  }

  // ---- the estimate ----------------------------------------------------------- //
  const quality = (v) => H.quality("rssi", v);
  const signalText = (v) => H.format("rssi", v);
  function band() {
    if (S.get("band") !== "auto") return S.get("band");
    const count = {};
    scene().points.forEach((p) => { if (p.band_ghz) count[p.band_ghz] = (count[p.band_ghz] || 0) + 1; });
    return Object.keys(count).sort((a, b) => count[b] - count[a])[0] || "5";
  }
  // The signal model for this place, corrected with every reading whose equipment is known.
  let model = null;
  function radio() {
    const key = `${revision}/${band()}`;
    if (model && model.key === key && model.points === scene().points) return model;
    const usable = H.usablePoints(scene().points, "rssi");
    const site = Radio.site(scene().floors, band(), scene().points.map((p) => toSpot(p.floor, p)));
    const equipment = new Map(scene().versions.map((v) => [v.id, toDevices(v.devices)]));
    const fit = Radio.calibrate(site, usable.filter((p) => equipment.get(p.version).some(Radio.emits))
      .map((p) => ({ ...toSpot(p.floor, p), band: Radio.BANDS[p.band_ghz] ? p.band_ghz : site.band, rssi: p.metrics.rssi, devices: equipment.get(p.version) })));
    model = { key, points: scene().points, site, fit };
    return model;
  }
  const places = () => scene().places.filter((p) => floorAt(p.floor) >= 0).map((p) => ({ ...toSpot(p.floor, p), weight: p.high ? 3 : 1 }));
  const judge = () => Radio.judge(radio().site, { quality, places: places() });

  const canEstimate = () => !!scene() && app.state.metric === "rssi" && emitters(current()).length > 0;
  const measuredHere = () => H.usablePoints(app.state.points, "rssi").length > 0;
  function estimating() {
    if (!canEstimate()) return false;
    if (draft || shown >= 0 || (drag && drag.moved && drag.kind === "device")) return true;
    return wanted == null ? !measuredHere() : wanted;
  }
  // Readings describe the equipment where it was, so they step aside while it is somewhere else.
  const hidesReadings = () => estimating() && (draft || shown >= 0 || (drag && drag.moved) || wanted);

  // Moving average along one axis: n cells per line, `step` apart, lines `jump` apart.
  // Cells outside the plan do not count, so the street does not leak in.
  function blur(grid, inside, n, lines, r, step, jump) {
    const out = new Float32Array(grid.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < n; i++) {
      let sum = 0, count = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) { const c = l * jump + j * step; if (inside[c]) { sum += grid[c]; count++; } }
      out[l * jump + i * step] = count ? sum / count : grid[l * jump + i * step];
    }
    return out;
  }
  let picture = null;
  function estimate(theme) {
    if (!estimating()) return null;
    const { site, key } = radio(), at = app.state.floor, floor = scene().floors[at], devices = toDevices(current()).filter(Radio.emits);
    const side = drag ? 64 : 130, id = JSON.stringify([key, at, side, theme.name, H.stamp(), devices]);
    if (picture && picture.id === id && picture.points === scene().points) return picture;
    const box = Plan.bounds(floor, app.state.points);
    if (!box) return null;
    const f = side / Math.max(box.w, box.h), k = floor.scale_px_per_m, canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(box.w * f)); canvas.height = Math.max(2, Math.round(box.h * f));
    const ctx = canvas.getContext("2d"), img = ctx.createImageData(canvas.width, canvas.height);
    const w = canvas.width, h = canvas.height;
    let grid = new Float32Array(w * h);
    const inside = new Uint8Array(w * h);
    for (let gy = 0, i = 0; gy < h; gy++) for (let gx = 0; gx < w; gx++, i++) {
      const spot = { x: (box.x + ((gx + 0.5) / w) * box.w) / k, y: (box.y + ((gy + 0.5) / h) * box.h) / k, f: at };
      grid[i] = Radio.strongest(site, devices, spot);
      inside[i] = Radio.isInside(site, spot) ? 1 : 0;
    }
    // Signal bends around edges, so walls do not cast the sharp shadows of straight lines.
    const soft = Math.max(1, Math.round(0.3 * k * f));
    for (let pass = 0; pass < 2; pass++) { grid = blur(grid, inside, w, h, soft, 1, w); grid = blur(grid, inside, h, w, soft, w, 1); }
    H.withRamp(theme, () => grid.forEach((v, i) => img.data.set([...H.colorFor("rssi", v), 255], i * 4)));
    ctx.putImageData(img, 0, 0);
    picture = { id, points: scene().points, canvas, box };
    return picture;
  }

  // ---- saving ------------------------------------------------------------------ //
  let queue = Promise.resolve();
  function save(deleted = []) {
    revision++;
    sync();
    const { version: active, versions, places: spots } = scene(), id = app.state.scan.id, mine = scene();
    const body = JSON.stringify({ active, versions, places: spots, deleted });
    queue = queue.then(async () => {
      if (!app.state.scan || app.state.scan.id !== id) return;
      const data = await app.api("/api/layout", { method: "PUT", headers: { "Content-Type": "application/json" }, body });
      if (deleted.length && scene() === mine) { mine.points = data.points; app.refilter(); }
    }).catch(app.fail);
    return queue;
  }

  // Edit the equipment. physical: something was moved, added or removed for real.
  function change(edit, physical) {
    const v = version(), before = v.devices, next = structuredClone(draft || before);
    edit(next);
    results = null; shown = -1;
    if (draft || (physical && taken().length && emitters(before).length)) draft = next;
    else {
      v.devices = next;
      save();
      if (physical) UI.toast(t("Equipment updated."), { action: t("Undo"), onAction: () => { if (version() !== v) return; v.devices = before; save(); app.render(); } });
    }
    sync();
    app.render();
  }
  function keepDraft() {
    version().devices = draft;
    draft = null;
    save();
    app.render();
  }
  function dropDraft() {
    draft = null;
    sync();
    app.render();
  }
  // Before leaving the current version: false while a change is waiting for an answer.
  function settle() {
    if (draft) { UI.toast(t("First choose what to do with the equipment you changed.")); return false; }
    stopPreview();
    setPlacing(null);
    return true;
  }

  // ---- versions ---------------------------------------------------------------- //
  function switchTo(id) {
    if (id === scene().version || !settle()) return;
    scene().version = id;
    results = null; wanted = null; picked = null;
    save();
    app.refilter();
  }
  // Ask for a name and description. Resolves to null when cancelled.
  function askVersion({ title, action, name = "", description = "", note = "" }) {
    const dlg = $("version-dialog");
    $("version-title").textContent = title;
    $("version-note").textContent = note;
    $("version-note").hidden = !note;
    $("version-ok").textContent = action;
    $("version-name").value = name;
    $("version-text").value = description;
    dlg.returnValue = "";
    dlg.showModal();
    $("version-name").select();
    return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"
      ? { name: $("version-name").value.trim(), description: $("version-text").value.trim() } : null), { once: true }));
  }
  function freeName(base) {
    const used = new Set(scene().versions.map(nameOf));
    let name = base, n = 2;
    while (used.has(name)) name = `${base} ${n++}`;
    return name;
  }
  async function newVersion(devices, { name, description = "" } = {}) {
    const mine = scene();
    const info = await askVersion({
      title: t("New version"), action: t("Create version"), description, name: freeName(name || t("Version {n}", { n: mine.versions.length + 1 })),
      note: t("It has its own readings and equipment positions. The floor plan and points of interest are shared."),
    });
    if (!info || scene() !== mine) return;
    const made = { id: uid("version"), name: info.name || freeName(t("Version {n}", { n: mine.versions.length + 1 })), description: info.description, created: new Date().toISOString().slice(0, 19), devices: structuredClone(devices) };
    draft = null; results = null; shown = -1; wanted = null;
    mine.versions.push(made);
    mine.version = made.id;
    save();
    app.refilter();
    UI.toast(t("Version created. Place the equipment like this, then measure to compare."));
  }
  async function editVersion() {
    const v = version(), info = await askVersion({ title: t("Edit version"), action: t("Save"), name: nameOf(v), description: v.description });
    if (!info) return;
    if (info.name && info.name !== nameOf(v)) v.name = info.name;
    v.description = info.description;
    save();
    app.render();
  }
  async function deleteVersion() {
    if (!settle()) return;
    const v = version(), n = taken().length;
    const ok = await UI.confirm({
      title: t("Delete “{name}”?", { name: nameOf(v) }), danger: true, action: t("Delete version"),
      body: n ? t("Its {readings} will be deleted. This can’t be undone.", { readings: readings(n) }) : t("This can’t be undone."),
    });
    if (!ok) return;
    const s = scene();
    s.versions = s.versions.filter((o) => o !== v);
    s.version = s.versions[0].id;
    s.points = s.points.filter((p) => p.version !== v.id);
    results = null; wanted = null;
    save([v.id]);
    app.refilter();
  }

  const renderVersionName = () => { $("version-name-shown").textContent = scene().versions.length > 1 || version().name ? nameOf(version()) : t("Versions"); };
  // Built when the menu opens, since each version is estimated or averaged.
  function renderVersions() {
    const s = scene(), many = s.versions.length > 1;
    const action = (text, onClick, cls = "") => { const b = el("button", { type: "button", textContent: text, className: cls }); b.dataset.closes = ""; b.addEventListener("click", onClick); return b; };
    const rows = s.versions.map((v) => {
      const got = H.usablePoints(taken(v.id), "rssi"), n = taken(v.id).length;
      let color = null, note = t("No readings yet");
      if (got.length) {
        const avg = got.reduce((sum, p) => sum + p.metrics.rssi, 0) / got.length;
        color = H.colorFor("rssi", avg);
        note = `${signalText(avg)}, ${readings(n)}`;
      } else if (n) note = readings(n);
      else if (emitters(v.devices).length) {
        const avg = judge().report(toDevices(v.devices)).average;
        if (avg != null) { color = H.colorFor("rssi", avg); note = t("Estimated {signal}", { signal: signalText(avg) }); }
      }
      const dot = el("span", { className: "swatch" });
      if (color) dot.style.background = H.rgb(color); else dot.classList.add("swatch--none");
      const b = action("", () => switchTo(v.id), "version");
      b.append(dot, el("span", {}, el("strong", { textContent: nameOf(v) }), v.description && el("span", { textContent: v.description }), el("small", { textContent: note })));
      b.setAttribute("aria-pressed", v === version());
      return b;
    });
    $("version-list").replaceChildren(...rows, el("hr"),
      action(t("New version"), () => { if (settle()) newVersion(version().devices); }),
      action(t("Edit name and description"), editVersion),
      ...(many ? [action(t("Delete this version"), deleteVersion, "is-danger")] : []));
  }

  // ---- on the map --------------------------------------------------------------- //
  const here = () => scene().floors[app.state.floor];
  const spotsHere = () => scene().places.filter((p) => p.floor === here().id);
  function itemAt(p, limit = 17) {
    let best = null, d = limit;
    const consider = (kind, item) => { const s = app.cam.toScreen(item.x, item.y), far = Math.hypot(s.x - p.x, s.y - p.y); if (far <= d) { d = far; best = { kind, item, far }; } };
    spotsHere().forEach((o) => consider("place", o));
    if (S.get("devices")) here().devices.forEach((o) => consider("device", o));
    return best;
  }
  // Camera hooks: dragging equipment and points directly on the map.
  function down(p, nearest) {
    if (app.state.busy || placing) return false;
    const hit = itemAt(p);
    if (!hit || hit.far > nearest || (shown >= 0 && hit.kind === "device")) return false;
    const { x, y } = hit.item;
    drag = { ...hit, orig: { x, y }, p0: p, moved: false };
    return true;
  }
  function move(p) {
    if (!drag.moved && Math.hypot(p.x - drag.p0.x, p.y - drag.p0.y) < 4) return;
    if (!drag.moved) { drag.moved = true; app.clearPin(); }
    const w = app.cam.toWorld(p), from = app.cam.toWorld(drag.p0);
    drag.item.x = drag.orig.x + w.x - from.x;
    drag.item.y = drag.orig.y + w.y - from.y;
    app.cam.redraw();
  }
  function up() {
    const { kind, item, orig, moved } = drag;
    drag = null;
    if (!moved) { picked = item.id; open(); return; }
    if (kind === "place") { results = null; save(); app.render(); return; }
    const to = { x: item.x, y: item.y };
    Object.assign(item, orig);                       // the change goes through change(), which may only draft it
    change((next) => { Object.assign(next[here().id].find((d) => d.id === item.id), to); }, true);
  }
  function cancel() {
    if (drag) Object.assign(drag.item, drag.orig);
    drag = null;
    app.cam.redraw();
  }
  // A click on the map. True when it was used here.
  function tap(p) {
    if (placing) { put(placing.type, app.cam.toWorld(p)); return true; }
    if (draft) { settle(); return true; }
    if (shown >= 0) { UI.toast(t("Save or close the proposal before measuring.")); return true; }
    return false;
  }
  function hover(p) {
    if (placing) { placing.at = app.cam.toWorld(p); app.cam.redraw(); return "copy"; }
    const hit = itemAt(p);
    return hit && !(shown >= 0 && hit.kind === "device") ? "grab" : null;
  }

  function setPlacing(type) {
    placing = type ? { type, at: null } : null;
    if (!app || !scene()) return;
    document.querySelectorAll("#opt-body [data-add]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.add === type));
    app.notice();
    app.cam.redraw();
  }
  function put(type, w) {
    setPlacing(null);
    if (type === "place") {
      const item = { id: uid("place"), name: t("Point {n}", { n: scene().places.length + 1 }), floor: here().id, x: w.x, y: w.y, high: false };
      scene().places.push(item);
      picked = item.id; results = null; shown = -1;
      save();
      app.render();
    } else {
      const item = { id: uid(type), type, label: t(TYPES[type]), x: w.x, y: w.y, locked: type === "modem", wired: false };
      picked = item.id;
      change((next) => { (next[here().id] = next[here().id] || []).push(item); }, true);
    }
    const input = document.querySelector(`#opt-body [data-id="${picked}"] input[type=text]`);
    if (input) { input.focus({ preventScroll: true }); input.select(); }
  }

  function star(ctx, x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5 - Math.PI / 2, q = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    ctx.closePath();
  }
  function placeIcon(ctx, x, y, r, theme, high) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
    ctx.fillStyle = theme.accent; ctx.fill();
    ctx.lineWidth = r * 0.16; ctx.strokeStyle = theme.ring; ctx.stroke();
    star(ctx, x, y, r * 0.66);
    ctx.fillStyle = ctx.strokeStyle = "#ffffff"; ctx.lineWidth = r * 0.12; ctx.lineJoin = "round";
    if (high) ctx.fill(); else ctx.stroke();
  }
  // Points of interest, moves of the proposal, highlight and what is being placed.
  function draw(ctx, v, theme) {
    const k = v.k, at = (o) => [(o.x - v.x) * v.z, (o.y - v.y) * v.z], font = `600 ${12.5 * k}px ${Plan.FONT}`;
    ctx.save();
    if (shown >= 0) {
      (( draft || version().devices)[here().id] || []).forEach((was) => {
        const now = here().devices.find((d) => d.id === was.id), [x0, y0] = at(was);
        const [x1, y1] = now ? at(now) : [x0, y0], len = Math.hypot(x1 - x0, y1 - y0);
        if (now && len < 6 * k) return;
        ctx.globalAlpha = 0.45; Plan.deviceIcon(ctx, was.type, x0, y0, 11 * k, theme); ctx.globalAlpha = 1;
        if (!now || len < 36 * k) return;
        const ux = (x1 - x0) / len, uy = (y1 - y0) / len, ex = x1 - ux * 19 * k, ey = y1 - uy * 19 * k;
        const path = () => { ctx.beginPath(); ctx.moveTo(x0 + ux * 13 * k, y0 + uy * 13 * k); ctx.lineTo(ex, ey); ctx.moveTo(ex - (ux + uy * 0.7) * 9 * k, ey - (uy - ux * 0.7) * 9 * k); ctx.lineTo(ex, ey); ctx.lineTo(ex - (ux - uy * 0.7) * 9 * k, ey - (uy + ux * 0.7) * 9 * k); };
        ctx.lineCap = ctx.lineJoin = "round";
        path(); ctx.strokeStyle = theme.halo; ctx.lineWidth = 6.5 * k; ctx.stroke();
        path(); ctx.strokeStyle = theme.text; ctx.lineWidth = 2.6 * k; ctx.stroke();
      });
    }
    spotsHere().forEach((p) => {
      const [x, y] = at(p);
      placeIcon(ctx, x, y, 11 * k, theme, p.high);
      ctx.font = font; ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.lineJoin = "round";
      ctx.lineWidth = 3.5 * k; ctx.strokeStyle = theme.halo; ctx.strokeText(p.name, x, y + 15 * k);
      ctx.fillStyle = theme.text; ctx.fillText(p.name, x, y + 15 * k);
    });
    const lit = isOpen && [...here().devices, ...spotsHere()].find((o) => o.id === picked);
    if (lit) { const [x, y] = at(lit); ctx.beginPath(); ctx.arc(x, y, 20 * k, 0, 7); ctx.strokeStyle = theme.accent; ctx.lineWidth = 2.5 * k; ctx.stroke(); }
    if (placing && placing.at) {
      const [x, y] = at(placing.at);
      ctx.globalAlpha = 0.75;
      if (placing.type === "place") placeIcon(ctx, x, y, 11 * k, theme, false); else Plan.deviceIcon(ctx, placing.type, x, y, 14 * k, theme);
    }
    ctx.restore();
  }

  function notice() {
    if (placing) return placing.type === "place" ? t("Click where you use WiFi the most") : t("Click where it is on the plan");
    if (draft) return "";
    if (shown >= 0) return `${t("Proposal")}: ${results.list[shown].title}`;
    if (!estimating()) return null;
    return measuredHere() ? t("Estimated from your plan, not measured") : t("Estimated from your plan. To measure, go to a spot and click it");
  }

  // ---- looking for better spots --------------------------------------------------- //
  const roomOf = (floor, o) => floor.rooms.find((r) => o.x >= r.x && o.x <= r.x + r.w && o.y >= r.y && o.y <= r.y + r.h);
  const result = (title, by, reason, list) => ({ title, by, reason, devices: fromDevices(list), report: judge().report(list) });
  const live = () => draft || version().devices;

  function moves(devices) {
    const before = new Map(flat(live()).map((o) => [o.d.id, o]));
    return flat(devices).map(({ floor, d }) => {
      const was = before.get(d.id), m = Math.hypot(d.x - was.d.x, d.y - was.d.y) / floor.scale_px_per_m, far = floor.id !== was.floor.id;
      if (!far && m < 0.3) return null;
      const room = roomOf(floor, d), where = [far && floor.name, room && room.name].filter(Boolean).join(", ");
      const by = far ? "" : `${(Math.round(m * 10) / 10).toLocaleString(I18N.locale())} m`;
      return `${d.label || t(TYPES[d.type])}: ${[by, where && t("to {place}", { place: where })].filter(Boolean).join(" ")}`;
    }).filter(Boolean);
  }

  const pause = () => new Promise((r) => setTimeout(r, 40));        // let the button show it is working
  async function search() {
    working = "search"; stopPreview(); render();
    await pause();
    try {
      const list = toDevices(live()), found = Radio.optimize(radio().site, list, { quality, places: places() });
      const now = judge().report(list), best = found && result(t("Best spots found"), "algorithm", "", found);
      results = { now, list: best && best.report.score > now.score + 1 ? [best] : [], tips: [] };
      if (results.list.length) show(0);
    } finally { working = ""; app.render(); }
    $("opt-body").scrollTo({ top: 0 });
  }

  // Everything the model needs, in meters. No network names and no readings.
  function describe() {
    const { site } = radio(), list = toDevices(live()), j = judge(), now = j.report(list), r2 = (n) => Math.round(n * 100) / 100;
    const best = Radio.optimize(site, list, { quality, places: places() }) || list, i = Radio.BANDS[site.band].i;
    const labels = new Map(flat(live()).map(({ d }) => [d.id, d.label]));
    const spots = (ds) => ds.map((d) => ({ id: d.id, floor: scene().floors[d.f].id, x: r2(d.x), y: r2(d.y) }));
    return {
      language: S.get("lang") === "es" ? "Spanish" : "English", band_ghz: site.band, notes,
      floors: scene().floors.map((f, n) => ({
        id: f.id, name: f.name,
        areas: site.floors[n].areas.map((a) => {
          const room = f.rooms.find((r) => Math.abs(r.x / f.scale_px_per_m - a.x) < 0.01 && Math.abs(r.y / f.scale_px_per_m - a.y) < 0.01 && Math.abs(r.w / f.scale_px_per_m - a.w) < 0.01);
          return { name: room ? room.name : "", x: r2(a.x), y: r2(a.y), w: r2(a.w), h: r2(a.h), signal_dbm: Math.round(Radio.strongest(site, list, { x: a.x + a.w / 2, y: a.y + a.h / 2, f: n })) };
        }),
        barriers: site.floors[n].walls.map((w) => ({ x1: r2(w.x1), y1: r2(w.y1), x2: r2(w.x2), y2: r2(w.y2), kind: w.m, loss_db: Radio.LOSS[w.m][i] })),
      })),
      devices: list.map((d, n) => ({ ...spots([d])[0], name: labels.get(d.id), type: d.type, can_move: Radio.emits(d) && !d.locked, wired: d.type === "router" || !!d.wired })),
      places: scene().places.map((p, n) => { const s = toSpot(p.floor, p); return { name: p.name, floor: p.floor, x: r2(s.x), y: r2(s.y), priority: p.high ? "high" : "normal", signal_dbm: Math.round(now.places[n]) }; }),
      current: { score: now.score }, algorithm: { score: j.report(best).score, devices: spots(best) },
    };
  }
  // Turn a model's layout into real positions: only what may move, and only inside the plan.
  function accept(option) {
    const { site } = radio(), list = toDevices(live());
    let changed = false;
    for (const d of list) {
      if (d.locked || !Radio.emits(d)) continue;
      const to = option.devices.find((o) => o.id === d.id), f = to ? floorAt(to.floor) : -1;
      if (f < 0) continue;
      let spot = { x: to.x, y: to.y, f };
      if (!Radio.isInside(site, spot)) {
        const near = site.floors[f].areas.map((a) => ({ x: Math.max(a.x + 0.2, Math.min(a.x + a.w - 0.2, to.x)), y: Math.max(a.y + 0.2, Math.min(a.y + a.h - 0.2, to.y)), f }))
          .sort((a, b) => Math.hypot(a.x - to.x, a.y - to.y) - Math.hypot(b.x - to.x, b.y - to.y))[0];
        if (!near || Math.hypot(near.x - to.x, near.y - to.y) > 2) return null;
        spot = near;
      }
      Object.assign(d, spot);
      changed = true;
    }
    return changed ? list : null;
  }
  async function ask() {
    const name = S.get("aiProvider"), mine = scene(), rev = revision;
    working = "ask"; stopPreview(); render();
    await pause();
    try {
      const data = await app.api("/api/ai/suggest", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: name, model: S.get(name === "claude" ? "claudeModel" : "deepseekModel"), place: describe() }),
      });
      if (scene() !== mine) return;
      if (revision !== rev) throw new Error(t("The plan changed while the model was answering. Ask again."));
      const list = data.options.map((o) => ({ o, spots: accept(o) })).filter((r) => r.spots).map(({ o, spots }) => result(o.title, name, o.reason, spots));
      if (!list.length) throw new Error(t("The model’s answer could not be used. Try again."));
      const kept = results ? results.list.filter((r) => r.by !== name) : [];
      results = { now: judge().report(toDevices(live())), list: [...kept, ...list].sort((a, b) => b.report.score - a.report.score), tips: data.tips };
      show(results.list.indexOf(list.reduce((a, b) => (b.report.score > a.report.score ? b : a))));
      $("opt-body").scrollTo({ top: 0 });
    } catch (err) { app.fail(err); } finally { working = ""; if (scene() === mine) app.render(); }
  }

  function show(i) {
    shown = i;
    app.clearPin();
    sync();
    app.render();
  }
  function stopPreview() {
    if (shown < 0) return;
    shown = -1;
    sync();
  }
  function saveResult() {
    const r = results.list[shown];
    newVersion(r.devices, { name: r.by === "algorithm" ? t("Optimized") : r.title, description: [r.reason, moves(r.devices).join(". ")].filter(Boolean).join(" ").slice(0, 500) });
  }

  // ---- panel ------------------------------------------------------------------------ //
  function open() {
    isOpen = true;
    app.closeReading();
    if (!providers) loadProviders();
    app.render();
    const row = picked && document.querySelector(`#opt-body [data-id="${picked}"]`);
    if (row) row.scrollIntoView({ block: "nearest" });
  }
  function close() {
    isOpen = false;
    picked = null;
    stopPreview();
    setPlacing(null);
  }
  async function loadProviders() {
    try { setProviders((await app.api("/api/ai")).providers); } catch { /* shown as not connected */ }
  }
  function setProviders(list) {
    providers = list;
    const ready = Object.keys(PROVIDERS).filter((p) => list[p].source);
    if (ready.length && !ready.includes(S.get("aiProvider"))) S.set("aiProvider", ready[0]);
    if (isOpen && scene()) render();
  }

  const button = (text, cls, onClick, props = {}) => { const b = el("button", { type: "button", className: cls, textContent: text, ...props }); b.addEventListener("click", onClick); return b; };
  function check(text, on, set) {
    const i = el("input", { type: "checkbox", checked: on });
    i.addEventListener("change", () => set(i.checked));
    return el("label", { className: "tick" }, i, el("span", { textContent: text }));
  }
  function nameBox(value, label, apply, done) {
    const i = el("input", { type: "text", className: "gear__name", value, maxLength: 60, autocomplete: "off", spellcheck: false });
    i.setAttribute("aria-label", label);
    i.addEventListener("input", () => { apply(i.value); app.cam.redraw(); });
    i.addEventListener("change", done);
    i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); });
    return i;
  }
  function icon(paint) {
    const c = el("canvas", { width: 64, height: 64 });
    paint(c.getContext("2d"));
    return c;
  }
  const deviceIcon = (type) => icon((ctx) => Plan.deviceIcon(ctx, type, 32, 32, 29, Theme.current()));

  function gearRow(id, art, name, floor, ticks, remove, warn) {
    const kill = button("", "btn btn--icon gear__remove", remove);
    kill.innerHTML = '<svg><use href="#i-close"/></svg>';
    kill.setAttribute("aria-label", t("Remove"));
    kill.title = t("Remove");
    const row = el("li", { className: `gear${id === picked ? " is-picked" : ""}` }, art,
      el("div", { className: "gear__main" }, name, el("div", { className: "gear__ticks" }, scene().floors.length > 1 && el("span", { className: "gear__floor", textContent: floor.name }), ...ticks),
        warn && el("p", { className: "gear__warn", textContent: warn })), kill);
    row.dataset.id = id;
    row.addEventListener("focusin", () => { if (picked === id) return; picked = id; document.querySelectorAll("#opt-body .gear").forEach((r) => r.classList.toggle("is-picked", r.dataset.id === id)); app.cam.redraw(); });
    return row;
  }

  function equipmentSection() {
    const list = flat(live()), weak = emitters(live()).length > 1 ? judge().report(toDevices(live())).weak : [];
    const edit = (id, fn, physical = false) => change((next) => { Object.values(next).forEach((ds) => ds.forEach((d) => { if (d.id === id) fn(d); })); }, physical);
    const rows = list.map(({ floor, d }) => {
      const ticks = [Radio.emits(d) && check(t("Keep it here"), d.locked, (on) => edit(d.id, (o) => { o.locked = on; })),
        (d.type === "mesh" || d.type === "repeater") && check(t("Wired"), d.wired, (on) => edit(d.id, (o) => { o.wired = on; }))];
      return gearRow(d.id, deviceIcon(d.type), nameBox(d.label, t("Name"), (v) => { d.label = v; }, () => { d.label = d.label.trim() || t(TYPES[d.type]); if (!draft) save(); }), floor, ticks.filter(Boolean),
        () => change((next) => { Object.keys(next).forEach((f) => { next[f] = next[f].filter((o) => o.id !== d.id); }); }, true),
        weak.includes(d.id) && t("Too far from the router to help much"));
    });
    const adders = Object.keys(TYPES).map((type) => {
      const b = el("button", { type: "button", className: "tool" }, deviceIcon(type), el("span", { textContent: t(TYPES[type]) }));
      return adder(b, type);
    });
    return el("section", {}, el("h3", { textContent: t("Equipment") }),
      el("p", { className: "muted", textContent: t(list.length ? "Drag it on the map to move it." : "Put your router where it is now. Drag it onto the plan, or click it and then click the plan.") }),
      !!rows.length && el("ul", { className: "gears" }, ...rows), el("div", { className: "tools tools--add" }, ...adders));
  }
  function placesSection() {
    const rows = scene().places.map((p) => gearRow(p.id, icon((ctx) => placeIcon(ctx, 32, 32, 28, Theme.current(), p.high)),
      nameBox(p.name, t("Name"), (v) => { p.name = v; }, () => { p.name = p.name.trim() || t("Point {n}", { n: 1 }); save(); }), scene().floors[floorAt(p.floor)] || here(),
      [check(t("Very important"), p.high, (on) => { p.high = on; results = null; stopPreview(); save(); app.render(); })],
      () => { scene().places = scene().places.filter((o) => o !== p); results = null; stopPreview(); save(); app.render(); }));
    return el("section", {}, el("h3", { textContent: t("Points of interest") }),
      el("p", { className: "muted", textContent: t("Where good WiFi matters most, like your desk or the TV.") }),
      !!rows.length && el("ul", { className: "gears" }, ...rows), adder(el("button", { type: "button", className: "btn", textContent: t("Add a point") }), "place"));
  }

  // Click it and then the map, or drag it there.
  let carry = null;
  function adder(b, type) {
    b.dataset.add = type;
    b.setAttribute("aria-pressed", !!placing && placing.type === type);
    b.addEventListener("pointerdown", (e) => { if (!e.button) carry = { type, x: e.clientX, y: e.clientY, id: e.pointerId, moved: false }; });
    b.addEventListener("click", () => { if (Date.now() - dropped > 80) { stopPreview(); app.clearPin(); setPlacing(placing && placing.type === type ? null : type); } });
    return b;
  }
  let dropped = 0;
  const overMap = (e) => {
    const r = $("map-canvas").getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
    return p.x >= 0 && p.y >= 0 && p.x <= r.width && p.y <= r.height ? p : null;
  };
  window.addEventListener("pointermove", (e) => {
    if (!carry || e.pointerId !== carry.id || (!carry.moved && Math.hypot(e.clientX - carry.x, e.clientY - carry.y) < 5)) return;
    if (!carry.moved) { carry.moved = true; stopPreview(); app.clearPin(); setPlacing(carry.type); document.body.classList.add("is-carrying"); }
    const p = overMap(e), chip = $("ed-chip");
    placing.at = p && app.cam.toWorld(p);
    chip.hidden = !!p;
    chip.textContent = carry.type === "place" ? t("Point of interest") : t(TYPES[carry.type]);
    chip.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`;
    app.cam.redraw();
  });
  function endCarry(e) {
    if (!carry || e.pointerId !== carry.id) return;
    const { type, moved } = carry, p = e.type === "pointerup" && overMap(e);
    carry = null;
    if (!moved) return;
    dropped = Date.now();
    document.body.classList.remove("is-carrying");
    $("ed-chip").hidden = true;
    if (p) put(type, app.cam.toWorld(p)); else setPlacing(null);
  }
  window.addEventListener("pointerup", endCarry);
  window.addEventListener("pointercancel", endCarry);

  function resultsSection() {
    if (!results) return null;
    const { now, list, tips } = results, percent = (n) => `${Math.round(n * 100)}%`;
    const score = (n) => el("b", { className: "score", textContent: n });
    const facts = (r) => t("Average {signal}, good in {percent} of the area", { signal: signalText(r.average), percent: percent(r.good) });
    const card = (i, title, by, report, extra = []) => {
      const b = el("button", { type: "button", className: "result" }, el("span", { className: "result__head" }, el("strong", { textContent: title }), score(report.score)), by && el("small", { textContent: by }), report.average != null && el("span", { textContent: facts(report) }), ...extra);
      b.setAttribute("aria-pressed", i === shown);
      b.addEventListener("click", () => { if (i < 0) { stopPreview(); app.render(); } else show(i); });
      return b;
    };
    const cards = list.map((r, i) => {
      const extra = i !== shown ? [] : [r.reason && el("span", { textContent: r.reason }), el("ul", {}, ...moves(r.devices).map((m) => el("li", { textContent: m })),
        ...scene().places.map((p, n) => el("li", { textContent: t("{name}: {signal} (now {was})", { name: p.name, signal: signalText(r.report.places[n]), was: signalText(now.places[n]) }) })),
        !!r.report.weak.length && el("li", { textContent: t("One node would have a weak link to the router") }))];
      return card(i, r.title, r.by === "algorithm" ? "" : t("Suggested by {name}", { name: PROVIDERS[r.by] }), r.report, extra.filter(Boolean));
    });
    return el("section", { className: "results" }, el("h3", { textContent: t("Proposals") }),
      el("p", { className: "muted", textContent: t(list.length ? "Estimated WiFi score, out of 100. Click one to see it on the map." : "Your equipment is already in about the best place for this plan.") }),
      card(-1, t("As it is now"), "", now, now.weak.length ? [el("small", { textContent: t("A node is too far from the router to help much") })] : []), ...cards,
      shown >= 0 && button(t("Save as new version"), "btn btn--primary btn--wide", saveResult),
      !!tips.length && el("div", { className: "tips" }, el("strong", { textContent: t("Tips") }), el("ul", {}, ...tips.map((tip) => el("li", { textContent: tip })))));
  }

  function searchSection() {
    const all = flat(live()), can = emitters(live()), free = can.filter(({ d }) => !d.locked);
    const why = !can.length ? "Place your router first." : !free.length ? "Everything is set to stay where it is." : "";
    const { site, fit } = radio();
    const trust = fit.count ? (fit.error == null ? t("Adjusted with {readings}.", { readings: readings(fit.count) }) : t("Adjusted with {readings}. Usually within {n} dB.", { readings: readings(fit.count), n: Math.max(1, Math.round(fit.error)) }))
      : t("Uses typical values for each material. Readings taken with the router on the plan make it more precise.");
    return el("section", { className: "find" },
      button(t(working === "search" ? "Searching" : "Find the best spots"), "btn btn--primary btn--big btn--wide", search, { id: "opt-run", disabled: !!why || !!working }),
      el("p", { className: "muted", textContent: why ? t(why) : trust }),
      !!all.length && !site.walled && el("p", { className: "gear__warn", textContent: t("This plan has no walls drawn, so only distance counts. Draw them over it in Edit floor plan for a better result.") }));
  }

  function aiSection() {
    const ready = providers ? Object.keys(PROVIDERS).filter((p) => providers[p].source) : [], name = S.get("aiProvider");
    const head = el("h3", { textContent: t("Ask an AI model") });
    if (!ready.length) {
      const b = button(t("Connect a model"), "btn", () => SettingsPanel.open("optimize"));
      return el("section", {}, head, el("p", { className: "muted", textContent: t("Claude or DeepSeek can take into account what you tell them, like where the cables are. You need your own API key.") }), b);
    }
    const box = el("textarea", { className: "input", rows: 3, value: notes, maxLength: 1000, placeholder: t("The internet cable is by the living room window. Nothing in the kitchen.") });
    box.setAttribute("aria-label", t("What should it know about your place?"));
    box.addEventListener("input", () => { notes = box.value; });
    const pick = ready.length > 1 && el("div", { className: "seg" }, ...ready.map((p) => {
      const r = el("input", { type: "radio", name: "ai-provider", checked: p === name });
      r.addEventListener("change", () => { S.set("aiProvider", p); render(); });
      return el("label", {}, r, el("span", { textContent: PROVIDERS[p] }));
    }));
    const can = emitters(live()).some(({ d }) => !d.locked);
    return el("section", {}, head, el("p", { className: "muted", textContent: t("What should it know about your place?") }), box, pick,
      button(working === "ask" ? t("{name} is thinking", { name: PROVIDERS[name] }) : t("Ask {name}", { name: PROVIDERS[name] }), "btn btn--wide", ask, { id: "opt-ask", disabled: !can || !!working }),
      el("p", { className: "muted small", textContent: t("Sends your plan, equipment, points and this note to {name}. Never your network name or readings. Uses your account’s credits.", { name: PROVIDERS[name] }) }));
  }

  function render() {
    if (!scene()) return;
    renderVersionName();
    $("panel-optimize").hidden = !isOpen;
    $("btn-optimize").setAttribute("aria-pressed", isOpen);
    $("movebar").hidden = !draft;
    if (draft) $("movebar-text").textContent = t("You changed the equipment. The {readings} here were taken with it as it was.", { readings: readings(taken().length) });
    const toggle = $("estimate-toggle");
    toggle.hidden = !canEstimate();
    toggle.setAttribute("aria-pressed", estimating());
    toggle.disabled = !!draft || shown >= 0;
    if (!isOpen) return;
    const host = $("opt-body"), top = host.scrollTop, row = host.contains(document.activeElement) && document.activeElement.closest("[data-id]");
    const controls = (r) => [...r.querySelectorAll("input, button")], nth = row ? controls(row).indexOf(document.activeElement) : -1;
    host.replaceChildren(...[resultsSection(), equipmentSection(), placesSection(), searchSection(), aiSection()].filter(Boolean));
    host.scrollTop = top;
    const same = row && host.querySelector(`[data-id="${row.dataset.id}"]`);
    if (same && controls(same)[nth]) controls(same)[nth].focus({ preventScroll: true });
  }

  // A scan was opened: forget everything about the last one.
  function load() {
    draft = results = drag = placing = picked = wanted = model = picture = null;
    shown = -1; working = ""; notes = "";
    revision++;
    sync();
  }

  function init(app_) {
    app = app_;
    $("btn-optimize").addEventListener("click", () => { if (isOpen) { close(); app.render(); } else open(); });
    $("version-menu").addEventListener("toggle", () => { if ($("version-menu").open) renderVersions(); });
    $("opt-close").addEventListener("click", () => { close(); app.render(); });
    $("estimate-toggle").addEventListener("click", () => { wanted = !estimating(); app.render(); });
    $("move-new").addEventListener("click", () => newVersion(draft));
    $("move-keep").addEventListener("click", keepDraft);
    $("move-undo").addEventListener("click", dropDraft);
    $("map-canvas").addEventListener("pointerleave", () => { if (placing && placing.at && !carry) { placing.at = null; app.cam.redraw(); } });
  }
  // Escape: undo the innermost thing. True when there was something to undo.
  function escape() {
    if (placing) setPlacing(null);
    else if (shown >= 0) { stopPreview(); app.render(); }
    else if (isOpen) { close(); app.render(); }
    else return false;
    return true;
  }

  return {
    init, load, render, close, settle, escape, down, move, up, cancel, tap, hover, draw, notice, estimate, hidesReadings, setProviders,
    isOpen: () => isOpen, isDragging: () => !!drag, versionName: () => (scene().versions.length > 1 ? nameOf(version()) : ""),
    settingsChanged: () => { revision++; results = null; stopPreview(); },
  };
})();
