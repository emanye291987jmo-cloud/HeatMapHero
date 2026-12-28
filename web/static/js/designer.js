/* ============================================================================
   HeatMap Hero — floor plan designer.
   A Konva-based editor: draw rooms (rectangles sized in meters, named), drop
   network devices (router / mesh / repeater / modem), then save. Saving stores
   an editable design JSON in the scan and renders a PNG used as the floor plan
   for the heatmap survey.

   Coordinate model: the Konva stage works in pixels at 1:1 with the generated
   image, so room/device coords are image pixels. A scale (px per meter) drives
   the grid and the meter readouts.
   ========================================================================== */

const Designer = (() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const DEVICE_TYPES = {
    router:   { label: "Router" },
    mesh:     { label: "Mesh node" },
    repeater: { label: "Repeater" },
    modem:    { label: "Modem" },
  };

  const FLOOR_FILL = "#0b2230";
  const ROOM_FILL = "rgba(95, 208, 230, 0.06)";
  const ROOM_STROKE = "#5fd0e6";
  const DEVICE_STROKE = "#7fe0f2";
  const TEXT_FILL = "#d4ecf3";

  let stage, bgLayer, gridGroup, floorRect, roomsLayer, devicesLayer, uiLayer, tr;
  let surfaceW = 1200, surfaceH = 800;
  let scale = 40;                 // px per meter
  let showGrid = true;
  let rooms = [];                 // { id, rect, nameText, dimsText, name }
  let devices = [];               // { id, group, type, label, labelText }
  let selection = null;           // { kind: "room"|"device", id }
  let seq = 0;
  let scanRef = null;
  let hooks = {};
  let open_ = false;

  const uid = (p) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
  const mToPx = (m) => m * scale;
  const pxToM = (px) => px / scale;
  const fmtM = (px) => `${pxToM(px).toFixed(2)} m`;

  // ---- lifecycle ---------------------------------------------------------- //
  function open(scan, callbacks = {}) {
    scanRef = scan;
    hooks = callbacks;
    open_ = true;
    $("designer").hidden = false;
    $("dz-title").textContent = scan ? scan.name : "New floor plan";

    const design = scan && scan.floorplan && scan.floorplan.design;
    // Measure the canvas wrapper (the stage div is empty until Konva mounts).
    const wrap = $("dz-stage").parentElement;
    const cw = (wrap && wrap.clientWidth) || 1200;
    const ch = (wrap && wrap.clientHeight) || 800;

    if (design && design.width && design.height) {
      surfaceW = design.width;
      surfaceH = design.height;
      scale = design.scale_px_per_m || 40;
    } else {
      surfaceW = Math.max(800, Math.round(cw));
      surfaceH = Math.max(500, Math.round(ch));
      scale = 40;
    }
    $("dz-scale").value = String(Math.round(scale));

    buildStage();
    if (design) loadDesign(design);
    select(null);
  }

  function close() {
    open_ = false;
    $("designer").hidden = true;
    if (stage) { stage.destroy(); stage = null; }
    rooms = [];
    devices = [];
    selection = null;
  }

  const isOpen = () => open_;

  // ---- stage construction ------------------------------------------------- //
  function buildStage() {
    const host = $("dz-stage");
    host.innerHTML = "";
    if (stage) stage.destroy();

    stage = new Konva.Stage({ container: host, width: surfaceW, height: surfaceH });

    bgLayer = new Konva.Layer({ listening: false });
    floorRect = new Konva.Rect({ x: 0, y: 0, width: surfaceW, height: surfaceH, fill: FLOOR_FILL });
    gridGroup = new Konva.Group();
    bgLayer.add(floorRect, gridGroup);

    roomsLayer = new Konva.Layer();
    devicesLayer = new Konva.Layer();
    uiLayer = new Konva.Layer();

    tr = new Konva.Transformer({
      rotateEnabled: false,
      keepRatio: false,
      borderStroke: "#7fe0f2",
      anchorStroke: "#7fe0f2",
      anchorFill: "#06141f",
      anchorSize: 9,
      enabledAnchors: ["top-left", "top-center", "top-right", "middle-left",
                       "middle-right", "bottom-left", "bottom-center", "bottom-right"],
      boundBoxFunc: (oldBox, newBox) => {
        if (newBox.width < 12 || newBox.height < 12) return oldBox;
        return newBox;
      },
    });
    uiLayer.add(tr);

    stage.add(bgLayer, roomsLayer, devicesLayer, uiLayer);

    stage.on("click tap", (e) => { if (e.target === stage) select(null); });

    drawGrid();
  }

  function drawGrid() {
    gridGroup.destroyChildren();
    gridGroup.visible(showGrid);
    if (showGrid) {
      const step = Math.max(6, scale);          // 1 m
      const line = (pts, strong) => new Konva.Line({
        points: pts,
        stroke: strong ? "rgba(95,208,230,0.28)" : "rgba(95,208,230,0.12)",
        strokeWidth: 1,
      });
      let i = 0;
      for (let x = 0; x <= surfaceW; x += step, i++) gridGroup.add(line([x, 0, x, surfaceH], i % 5 === 0));
      let j = 0;
      for (let y = 0; y <= surfaceH; y += step, j++) gridGroup.add(line([0, y, surfaceW, y], j % 5 === 0));
    }
    bgLayer.batchDraw();
  }

  // ---- rooms -------------------------------------------------------------- //
  function addRoom(opts = {}) {
    const id = opts.id || uid("room");
    const w = opts.w != null ? opts.w : mToPx(4);
    const h = opts.h != null ? opts.h : mToPx(3);
    const x = opts.x != null ? opts.x : Math.round((surfaceW - w) / 2);
    const y = opts.y != null ? opts.y : Math.round((surfaceH - h) / 2);
    const name = opts.name != null ? opts.name : `Room ${rooms.length + 1}`;

    const rect = new Konva.Rect({
      x, y, width: w, height: h,
      fill: ROOM_FILL, stroke: ROOM_STROKE, strokeWidth: 1.5,
      cornerRadius: 2, draggable: true, name: "room", id,
    });
    const nameText = new Konva.Text({
      text: name, fontFamily: "Space Grotesk, sans-serif", fontSize: 15,
      fontStyle: "600", fill: TEXT_FILL, listening: false,
    });
    const dimsText = new Konva.Text({
      text: "", fontFamily: "JetBrains Mono, monospace", fontSize: 11,
      fill: "#9cc0cd", listening: false,
    });
    roomsLayer.add(rect, nameText, dimsText);

    const entry = { id, rect, nameText, dimsText, name };
    rooms.push(entry);

    rect.on("click tap", (e) => { e.cancelBubble = true; select({ kind: "room", id }); });
    rect.on("dragmove", () => layoutRoom(entry));
    rect.on("transform", () => layoutRoom(entry, true));
    rect.on("transformend", () => bakeRoom(entry));

    layoutRoom(entry);
    roomsLayer.batchDraw();
    return entry;
  }

  // Bake the transform scale back into width/height so meters stay meaningful.
  function bakeRoom(entry) {
    const r = entry.rect;
    r.width(Math.max(12, r.width() * r.scaleX()));
    r.height(Math.max(12, r.height() * r.scaleY()));
    r.scaleX(1); r.scaleY(1);
    layoutRoom(entry);
    if (selection && selection.kind === "room" && selection.id === entry.id) {
      tr.forceUpdate();
      renderInspector();
    }
  }

  // Position labels and update the meter readout (accounts for live transform scale).
  function layoutRoom(entry, live) {
    const r = entry.rect;
    const w = r.width() * (live ? r.scaleX() : 1);
    const h = r.height() * (live ? r.scaleY() : 1);
    entry.nameText.text(entry.name);
    entry.nameText.position({ x: r.x() + 6, y: r.y() + 6 });
    entry.dimsText.text(`${pxToM(w).toFixed(2)} × ${pxToM(h).toFixed(2)} m`);
    entry.dimsText.position({ x: r.x() + 6, y: r.y() + h - 16 });
    roomsLayer.batchDraw();
    if (live && selection && selection.kind === "room" && selection.id === entry.id) {
      renderInspector();   // keep inspector meters in sync while dragging a handle
    }
  }

  function setRoomMeters(entry, wM, hM) {
    if (wM > 0) entry.rect.width(mToPx(wM));
    if (hM > 0) entry.rect.height(mToPx(hM));
    layoutRoom(entry);
    tr.forceUpdate();
  }

  // ---- devices ------------------------------------------------------------ //
  function deviceIcon(type) {
    // A 44×44 group: dark rounded tile + a per-type cyan glyph + selectable hit.
    const g = new Konva.Group();
    g.add(new Konva.Rect({
      x: -22, y: -22, width: 44, height: 44, cornerRadius: 6,
      fill: "rgba(6,20,31,0.92)", stroke: DEVICE_STROKE, strokeWidth: 1.5,
    }));
    const S = { stroke: DEVICE_STROKE, strokeWidth: 2, lineCap: "round", lineJoin: "round" };
    if (type === "router") {
      g.add(new Konva.Rect({ x: -12, y: 2, width: 24, height: 9, cornerRadius: 2, ...S, fill: "transparent" }));
      g.add(new Konva.Line({ points: [-7, 2, -7, -12], ...S }));
      g.add(new Konva.Line({ points: [7, 2, 7, -12], ...S }));
      g.add(new Konva.Circle({ x: -7, y: -14, radius: 2, fill: DEVICE_STROKE }));
      g.add(new Konva.Circle({ x: 7, y: -14, radius: 2, fill: DEVICE_STROKE }));
    } else if (type === "mesh") {
      const nodes = [[0, -11], [-11, 7], [11, 7]];
      nodes.forEach((n, i) => {
        const m = nodes[(i + 1) % nodes.length];
        g.add(new Konva.Line({ points: [n[0], n[1], m[0], m[1]], ...S }));
      });
      nodes.forEach((n) => g.add(new Konva.Circle({ x: n[0], y: n[1], radius: 4, fill: "#06141f", ...S })));
    } else if (type === "repeater") {
      g.add(new Konva.Circle({ x: 0, y: 0, radius: 4, fill: DEVICE_STROKE }));
      [9, 14].forEach((r) => g.add(new Konva.Circle({ x: 0, y: 0, radius: r, fill: "transparent", ...S })));
    } else { // modem
      g.add(new Konva.Rect({ x: -13, y: -6, width: 26, height: 14, cornerRadius: 2, ...S, fill: "transparent" }));
      g.add(new Konva.Circle({ x: -8, y: 1, radius: 1.6, fill: DEVICE_STROKE }));
      [[-2, 4], [3, 4], [8, 4]].forEach((p, i) => g.add(new Konva.Line({ points: [p[0], p[1], p[0], p[1] - (i + 2) * 2.5], ...S })));
    }
    return g;
  }

  function addDevice(type, opts = {}) {
    if (!DEVICE_TYPES[type]) type = "router";
    const id = opts.id || uid("dev");
    const x = opts.x != null ? opts.x : Math.round(surfaceW / 2);
    const y = opts.y != null ? opts.y : Math.round(surfaceH / 2);
    const label = opts.label != null ? opts.label : DEVICE_TYPES[type].label;

    const group = new Konva.Group({ x, y, draggable: true, name: "device", id });
    group.add(deviceIcon(type));
    const labelText = new Konva.Text({
      text: label, fontFamily: "JetBrains Mono, monospace", fontSize: 11,
      fill: TEXT_FILL, listening: false,
    });
    labelText.offsetX(labelText.width() / 2);
    labelText.position({ x: 0, y: 26 });
    group.add(labelText);
    devicesLayer.add(group);

    const entry = { id, group, type, label, labelText };
    devices.push(entry);

    group.on("click tap", (e) => { e.cancelBubble = true; select({ kind: "device", id }); });
    devicesLayer.batchDraw();
    return entry;
  }

  function setDeviceLabel(entry, label) {
    entry.label = label;
    entry.labelText.text(label);
    entry.labelText.offsetX(entry.labelText.width() / 2);
    devicesLayer.batchDraw();
  }

  function setDeviceType(entry, type) {
    if (!DEVICE_TYPES[type] || type === entry.type) return;
    entry.type = type;
    entry.group.destroyChildren();
    entry.group.add(deviceIcon(type));
    entry.group.add(entry.labelText);
    entry.labelText.moveToTop();
    devicesLayer.batchDraw();
  }

  // ---- selection + inspector --------------------------------------------- //
  function findRoom(id) { return rooms.find((r) => r.id === id); }
  function findDevice(id) { return devices.find((d) => d.id === id); }

  function select(sel) {
    selection = sel;
    rooms.forEach((r) => r.rect.stroke(ROOM_STROKE));
    if (sel && sel.kind === "room") {
      const entry = findRoom(sel.id);
      tr.nodes(entry ? [entry.rect] : []);
    } else {
      tr.nodes([]);
    }
    uiLayer.batchDraw();
    renderInspector();
  }

  function deleteSelection() {
    if (!selection) return;
    if (selection.kind === "room") {
      const e = findRoom(selection.id);
      if (e) { e.rect.destroy(); e.nameText.destroy(); e.dimsText.destroy(); rooms = rooms.filter((r) => r !== e); }
      roomsLayer.batchDraw();
    } else {
      const e = findDevice(selection.id);
      if (e) { e.group.destroy(); devices = devices.filter((d) => d !== e); }
      devicesLayer.batchDraw();
    }
    select(null);
  }

  function renderInspector() {
    const box = $("dz-inspector");
    if (!selection) {
      box.innerHTML =
        `<div class="dz-insp__empty">
           <p>Nothing selected.</p>
           <p class="hint">Add a room or device, then click it to edit its properties. Drag handles to resize a room.</p>
         </div>`;
      return;
    }
    if (selection.kind === "room") {
      const e = findRoom(selection.id);
      if (!e) return;
      const w = pxToM(e.rect.width()).toFixed(2);
      const h = pxToM(e.rect.height()).toFixed(2);
      box.innerHTML =
        `<h3 class="dz-insp__title">Room</h3>
         <label class="field"><span class="field__label">Name</span>
           <input class="input" id="insp-room-name" type="text" value="" /></label>
         <div class="dz-insp__row">
           <label class="field"><span class="field__label">Width (m)</span>
             <input class="input" id="insp-room-w" type="number" min="0.1" step="0.1" value="${w}" /></label>
           <label class="field"><span class="field__label">Height (m)</span>
             <input class="input" id="insp-room-h" type="number" min="0.1" step="0.1" value="${h}" /></label>
         </div>
         <button class="linkbtn linkbtn--danger" id="insp-del" type="button">Delete room</button>`;
      $("insp-room-name").value = e.name;
      $("insp-room-name").addEventListener("input", (ev) => { e.name = ev.target.value; layoutRoom(e); });
      const applyW = (ev) => setRoomMeters(e, parseFloat(ev.target.value) || 0, 0);
      const applyH = (ev) => setRoomMeters(e, 0, parseFloat(ev.target.value) || 0);
      $("insp-room-w").addEventListener("change", applyW);
      $("insp-room-h").addEventListener("change", applyH);
      $("insp-del").addEventListener("click", deleteSelection);
    } else {
      const e = findDevice(selection.id);
      if (!e) return;
      const opts = Object.keys(DEVICE_TYPES)
        .map((t) => `<option value="${t}" ${t === e.type ? "selected" : ""}>${DEVICE_TYPES[t].label}</option>`)
        .join("");
      box.innerHTML =
        `<h3 class="dz-insp__title">Device</h3>
         <label class="field"><span class="field__label">Type</span>
           <span class="select"><select id="insp-dev-type">${opts}</select></span></label>
         <label class="field"><span class="field__label">Label</span>
           <input class="input" id="insp-dev-label" type="text" value="" /></label>
         <button class="linkbtn linkbtn--danger" id="insp-del" type="button">Delete device</button>`;
      $("insp-dev-label").value = e.label;
      $("insp-dev-type").addEventListener("change", (ev) => setDeviceType(e, ev.target.value));
      $("insp-dev-label").addEventListener("input", (ev) => setDeviceLabel(e, ev.target.value));
      $("insp-del").addEventListener("click", deleteSelection);
    }
  }

  // ---- (de)serialization -------------------------------------------------- //
  function loadDesign(design) {
    (design.rooms || []).forEach((r) => addRoom(r));
    (design.devices || []).forEach((d) => addDevice(d.type, d));
  }

  function serialize() {
    return {
      version: 1,
      scale_px_per_m: scale,
      width: surfaceW,
      height: surfaceH,
      rooms: rooms.map((e) => ({
        id: e.id, name: e.name,
        x: Math.round(e.rect.x()), y: Math.round(e.rect.y()),
        w: Math.round(e.rect.width()), h: Math.round(e.rect.height()),
      })),
      devices: devices.map((e) => ({
        id: e.id, type: e.type, label: e.label,
        x: Math.round(e.group.x()), y: Math.round(e.group.y()),
      })),
    };
  }

  // ---- save --------------------------------------------------------------- //
  function renderBlob() {
    return new Promise((resolve) => {
      select(null);                 // detach transformer so it isn't drawn in
      const gridWas = gridGroup.visible();
      gridGroup.visible(false);     // clean image; the survey has its own grid
      bgLayer.draw();
      const canvas = stage.toCanvas({ pixelRatio: 1 });
      gridGroup.visible(gridWas);
      bgLayer.draw();
      canvas.toBlob((blob) => resolve(blob), "image/png");
    });
  }

  async function save() {
    const btn = $("dz-save");
    btn.disabled = true;
    setHint("Rendering floor plan…");
    try {
      const blob = await renderBlob();
      const form = new FormData();
      form.append("file", blob, "floorplan.png");
      let res = await fetch("/api/floorplan", { method: "POST", body: form });
      let data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save the image");

      const design = serialize();
      res = await fetch("/api/floorplan/design", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(design),
      });
      data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save the design");

      // Re-open the scan to get fresh state (floor plan + design) for the survey.
      const id = scanRef.id;
      const sres = await fetch(`/api/scans/${id}/open`, { method: "POST" });
      const sdata = await sres.json();
      if (!sres.ok) throw new Error(sdata.error || "Could not reload scan");

      const updated = sdata.scan;
      close();
      if (hooks.onSave) hooks.onSave(updated);
    } catch (err) {
      setHint(`Save failed: ${err.message}`, true);
    } finally {
      btn.disabled = false;
    }
  }

  function setHint(text, isErr) {
    const h = $("dz-hint");
    if (!h) return;
    h.textContent = text;
    h.classList.toggle("is-err", !!isErr);
  }

  // ---- events ------------------------------------------------------------- //
  function wire() {
    $("dz-add-room").addEventListener("click", () => {
      const e = addRoom();
      select({ kind: "room", id: e.id });
    });
    document.querySelectorAll("#dz-palette [data-device]").forEach((b) => {
      b.addEventListener("click", () => {
        const e = addDevice(b.dataset.device);
        select({ kind: "device", id: e.id });
      });
    });
    $("dz-scale").addEventListener("change", (ev) => {
      const v = parseFloat(ev.target.value);
      if (v > 0) { scale = v; drawGrid(); rooms.forEach((r) => layoutRoom(r)); renderInspector(); }
    });
    $("dz-grid-toggle").addEventListener("click", () => {
      showGrid = !showGrid;
      $("dz-grid-toggle").setAttribute("aria-pressed", showGrid ? "true" : "false");
      drawGrid();
    });
    $("dz-cancel").addEventListener("click", () => {
      close();
      if (hooks.onCancel) hooks.onCancel();
    });
    $("dz-save").addEventListener("click", save);
    document.addEventListener("keydown", (e) => {
      if (!open_) return;
      const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
      if ((e.key === "Delete" || e.key === "Backspace") && !typing && selection) {
        e.preventDefault();
        deleteSelection();
      }
      if (e.key === "Escape" && !typing) { close(); if (hooks.onCancel) hooks.onCancel(); }
    });
  }

  // Wire once the DOM is ready (the designer container exists in index.html).
  if (document.readyState !== "loading") wire();
  else document.addEventListener("DOMContentLoaded", wire);

  return { open, close, isOpen };
})();
