/* ============================================================================
   HeatMap Hero — app orchestration.
   Scan lifecycle (create / open), floor plan, live SSE analysis console,
   data panels, the HeatMap renderer, and PNG export.
   ========================================================================== */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const state = {
    os: "—",
    scan: null,               // { id, name, ... }
    points: [],
    floorplan: null,          // { url, width, height, name }
    metric: "rssi",
    activeSource: null,
    selected: new Set(),
    sampling: false,
    showPoints: true,
    showLabels: true,
    showDevices: true,
    devices: [],              // [{ id, type, label, x, y }] from the floor plan design
    busy: false,
  };

  const el = {
    launcher: $("launcher"), frame: $("frame"),
    newScanName: $("new-scan-name"),
    btnCreateDesign: $("btn-create-design"), btnCreateUpload: $("btn-create-upload"),
    btnEditPlan: $("btn-edit-plan"),
    scanList: $("scan-list"),
    metaScan: $("meta-scan"), btnExport: $("btn-export"), btnScans: $("btn-scans"),
    metaOs: $("meta-os"), metaAdapter: $("meta-adapter"), metaRssi: $("meta-rssi"),
    dropzone: $("dropzone"), fileInput: $("file-input"),
    planInfo: $("plan-info"), planName: $("plan-name"), planDims: $("plan-dims"), planClear: $("plan-clear"),
    metricList: $("metric-list"),
    adapterSelect: $("adapter-select"),
    sampleToggle: $("sample-toggle"),
    iperfBlock: $("iperf-block"), iperfServer: $("iperf-server"),
    stageEmpty: $("stage-empty"),
    canvasStack: $("canvas-stack"), planImg: $("plan-img"),
    heatCanvas: $("heat-canvas"), overlayCanvas: $("overlay-canvas"),
    crosshair: $("crosshair"),
    coordX: $("coord-x"), coordY: $("coord-y"),
    opacity: $("opacity"), togglePoints: $("toggle-points"),
    toggleLabels: $("toggle-labels"), toggleDevices: $("toggle-devices"), toggleGrid: $("toggle-grid"),
    legend: $("legend"), legendTitle: $("legend-title"), legendBar: $("legend-bar"),
    legendScale: $("legend-scale"), legendCats: $("legend-cats"),
    legendHi: $("legend-hi"), legendLo: $("legend-lo"), legendUnit: $("legend-unit"),
    stats: $("stats"),
    statCount: $("stat-count"), statMin: $("stat-min"), statAvg: $("stat-avg"), statMax: $("stat-max"),
    dSsid: $("d-ssid"), dBand: $("d-band"), dChannel: $("d-channel"), dTx: $("d-tx"),
    dRssi: $("d-rssi"), dLatency: $("d-latency"), dJitter: $("d-jitter"), dLoss: $("d-loss"),
    ptableBody: $("ptable-body"), ptableMetric: $("ptable-metric"),
    selectAll: $("select-all"), btnDelReadings: $("btn-del-readings"),
    consoleLog: $("console-log"), consoleStatus: $("console-status"),
    consoleDot: $("console-dot"), consoleClear: $("console-clear"),
  };
  el.chH = el.crosshair.querySelector(".crosshair__h");
  el.chV = el.crosshair.querySelector(".crosshair__v");

  let lastDomain = [0, 1];

  // ---- console ------------------------------------------------------------ //
  function logLine(text, kind = "") {
    const span = document.createElement("span");
    span.className = kind ? `ln-${kind}` : "";
    const lower = text.toLowerCase();
    if (!kind && (lower.includes("error") || lower.includes("failed"))) span.className = "ln-err";
    span.textContent = `${text}\n`;
    const time = document.createElement("span");
    time.className = "ln-time";
    time.textContent = `${new Date().toLocaleTimeString("en-GB")}  `;
    el.consoleLog.append(time, span);
    el.consoleLog.scrollTop = el.consoleLog.scrollHeight;
  }
  function setStatus(text, mode) {
    el.consoleStatus.textContent = text;
    el.consoleDot.className = "console__dot" + (mode ? ` is-${mode}` : "");
  }

  // ---- scan lifecycle ----------------------------------------------------- //
  function fmtDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function renderScanList(scans) {
    el.scanList.innerHTML = "";
    if (!scans.length) {
      el.scanList.innerHTML = `<p class="scan-list__empty">No saved scans yet.</p>`;
      return;
    }
    scans.forEach((s) => {
      const item = document.createElement("div");
      item.className = "scan-item";
      item.innerHTML =
        `<div class="scan-item__body">
           <span class="scan-item__name"></span>
           <span class="scan-item__meta">${s.readings} reading(s) · ${s.has_floorplan ? "plan ✓" : "no plan"} · ${fmtDate(s.created)}</span>
         </div>
         <span class="scan-item__open">Open</span>
         <button class="scan-item__del" title="Delete scan" aria-label="Delete scan">×</button>`;
      item.querySelector(".scan-item__name").textContent = s.name;
      item.addEventListener("click", (e) => {
        if (e.target.closest(".scan-item__del")) return;
        openScan(s.id);
      });
      item.querySelector(".scan-item__del").addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete scan "${s.name}" and all its readings? This cannot be undone.`)) return;
        await fetch(`/api/scans/${s.id}`, { method: "DELETE" });
        refreshScanList();
      });
      el.scanList.appendChild(item);
    });
  }

  async function refreshScanList() {
    const res = await fetch("/api/scans");
    const data = await res.json();
    renderScanList(data.scans || []);
  }

  function showLauncher() {
    refreshScanList();
    el.launcher.hidden = false;
    el.newScanName.focus();
  }
  function hideLauncher() { el.launcher.hidden = true; }

  // mode: "design" → open the floor plan designer; "upload" → workspace (dropzone).
  async function createScan(mode) {
    const name = el.newScanName.value.trim();
    if (!name) { el.newScanName.focus(); return; }
    el.btnCreateDesign.disabled = el.btnCreateUpload.disabled = true;
    try {
      const res = await fetch("/api/scans", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create scan");
      logLine(`New scan created — "${data.scan.name}".`, "ok");
      if (mode === "design") openDesigner(data.scan);
      else loadScan(data.scan);
    } catch (err) {
      logLine(`Create failed: ${err.message}`, "err");
    } finally {
      el.btnCreateDesign.disabled = el.btnCreateUpload.disabled = false;
    }
  }

  // ---- floor plan designer ------------------------------------------------ //
  function openDesigner(scan) {
    state.scan = scan;            // keep the scan active while editing
    el.metaScan.textContent = scan.name;
    el.newScanName.value = "";
    hideLauncher();
    Designer.open(scan, {
      onSave: (updated) => loadScan(updated),
      onCancel: () => loadScan(scan),
    });
  }

  function editPlan() {
    if (!state.scan) return;
    Designer.open(state.scan, {
      onSave: (updated) => loadScan(updated),
      onCancel: () => { /* return to the survey unchanged */ },
    });
  }

  async function openScan(id) {
    try {
      const res = await fetch(`/api/scans/${id}/open`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not open scan");
      loadScan(data.scan);
      logLine(`Opened scan — "${data.scan.name}" (${data.scan.points.length} reading(s)).`, "ok");
    } catch (err) {
      logLine(`Open failed: ${err.message}`, "err");
    }
  }

  // Load a scan's state into the workspace and reveal it.
  function loadScan(scan) {
    state.scan = scan;
    state.points = scan.points || [];
    state.activeSource = null;
    state.selected.clear();
    setSampling(false);
    el.metaScan.textContent = scan.name;
    el.newScanName.value = "";
    hideLauncher();
    if (scan.floorplan) applyFloorplan(scan.floorplan);
    else { applyFloorplan(null); }
    showDetails(null);
    renderAll();
    setStatus("Ready", "ok");
  }

  // ---- metric list -------------------------------------------------------- //
  function buildMetricList() {
    el.metricList.innerHTML = "";
    HeatMap.METRIC_ORDER.forEach((key) => {
      const m = HeatMap.METRICS[key];
      const good = HeatMap.rgb(m.goodHigh ? HeatMap.rampColor(1) : HeatMap.rampColor(0));
      const mid = HeatMap.rgb(HeatMap.rampColor(0.5));
      const bad = HeatMap.rgb(m.goodHigh ? HeatMap.rampColor(0) : HeatMap.rampColor(1));
      const btn = document.createElement("button");
      btn.className = "metric-btn";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", key === state.metric ? "true" : "false");
      btn.dataset.metric = key;
      btn.innerHTML =
        `<span class="metric-btn__swatch" style="background:linear-gradient(90deg, ${bad}, ${mid}, ${good})"></span>` +
        `<span>${m.label}</span><span class="metric-btn__sub">${m.unit}</span>`;
      btn.addEventListener("click", () => selectMetric(key));
      el.metricList.appendChild(btn);
    });
  }
  function selectMetric(key) {
    state.metric = key;
    document.documentElement.dataset.metric = key;
    el.metricList.querySelectorAll(".metric-btn").forEach((b) =>
      b.setAttribute("aria-checked", b.dataset.metric === key ? "true" : "false"));
    el.ptableMetric.textContent = `${HeatMap.METRICS[key].label} (${HeatMap.METRICS[key].unit})`;
    renderAll();
  }

  // ---- floor plan --------------------------------------------------------- //
  function applyFloorplan(fp) {
    state.floorplan = fp;
    state.devices = (fp && fp.design && fp.design.devices) ? fp.design.devices : [];
    // "Edit plan" only applies to designs made in the editor (not bare uploads).
    el.btnEditPlan.hidden = !(fp && fp.design);
    if (!fp) {
      el.canvasStack.hidden = true;
      el.stageEmpty.hidden = false;
      el.legend.hidden = true;
      el.planInfo.hidden = true;
      el.dropzone.hidden = false;
      return;
    }
    el.stageEmpty.hidden = true;
    el.canvasStack.hidden = false;
    el.dropzone.hidden = true;
    el.planInfo.hidden = false;
    el.planName.textContent = fp.name;
    el.planDims.textContent = `${fp.width}×${fp.height}`;
    el.planImg.onload = () => renderAll();
    el.planImg.src = fp.url;
  }

  async function uploadFloorplan(file) {
    if (!file || !file.type.startsWith("image/")) {
      logLine(`Rejected "${file ? file.name : "file"}" — not an image.`, "err");
      return;
    }
    setStatus("Uploading floor plan…", "busy");
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetch("/api/floorplan", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      applyFloorplan(data);
      logLine(`Floor plan loaded — ${data.name} (${data.width}×${data.height})`, "ok");
      setStatus("Ready", "ok");
    } catch (err) {
      logLine(`Floor plan upload failed: ${err.message}`, "err");
      setStatus("Upload failed", "err");
    }
  }

  async function clearFloorplan() {
    await fetch("/api/floorplan", { method: "DELETE" });
    applyFloorplan(null);
    logLine("Floor plan removed.");
  }

  // ---- rendering ---------------------------------------------------------- //
  function renderAll() {
    if (state.floorplan) {
      const opts = {
        points: state.points, metric: state.metric,
        imageW: state.floorplan.width, imageH: state.floorplan.height,
      };
      lastDomain = HeatMap.render(el.heatCanvas, opts);
      HeatMap.drawPoints(el.overlayCanvas, {
        ...opts, domain: lastDomain, activeSource: state.activeSource,
        showPoints: state.showPoints, showLabels: state.showLabels,
        devices: state.devices, showDevices: state.showDevices,
      });
      updateLegend();
    }
    updateStats();
    renderTable();
  }

  function updateLegend() {
    const usable = HeatMap.valuesOf(state.points, state.metric);
    el.legend.hidden = usable.length === 0;
    if (!usable.length) return;
    const m = HeatMap.METRICS[state.metric];
    el.legendTitle.textContent = m.label;

    if (HeatMap.isCategorical(state.metric)) {
      el.legendScale.hidden = true;
      el.legendUnit.hidden = true;
      el.legendCats.hidden = false;
      el.legendCats.innerHTML = "";
      HeatMap.bandCategories(state.points).forEach((cat) => {
        const row = document.createElement("div");
        row.className = "legend__cat";
        row.innerHTML =
          `<span class="legend__chip" style="background:${HeatMap.rgb(cat.color)}"></span>${cat.label}`;
        el.legendCats.appendChild(row);
      });
      return;
    }

    el.legendCats.hidden = true;
    el.legendScale.hidden = false;
    el.legendUnit.hidden = false;
    el.legendUnit.textContent = m.unit;
    el.legendBar.style.background = HeatMap.legendGradient(state.metric, lastDomain);
    el.legendHi.textContent = HeatMap.format(state.metric, lastDomain[1]);
    el.legendLo.textContent = HeatMap.format(state.metric, lastDomain[0]);
  }

  function updateStats() {
    // Categorical metric → show a per-band breakdown instead of min/avg/max.
    if (HeatMap.isCategorical(state.metric)) {
      const cats = HeatMap.bandCategories(state.points);
      const vals = HeatMap.valuesOf(state.points, state.metric);
      const counts = {};
      vals.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
      let html = `<div class="stat"><span class="stat__k">Points</span><span class="stat__v">${state.points.length}</span></div>`;
      if (cats.length) {
        cats.forEach((c) => {
          html += `<div class="stat"><span class="stat__k">${c.label}</span>` +
                  `<span class="stat__v" style="color:${HeatMap.rgb(c.color)}">${counts[c.key] || 0}</span></div>`;
        });
      } else {
        html += `<div class="stat"><span class="stat__k">Bands</span><span class="stat__v">—</span></div>`;
      }
      el.stats.innerHTML = html;
      return;
    }

    el.stats.innerHTML =
      `<div class="stat"><span class="stat__k">Points</span><span class="stat__v" id="stat-count"></span></div>
       <div class="stat"><span class="stat__k">Min</span><span class="stat__v" id="stat-min"></span></div>
       <div class="stat"><span class="stat__k">Avg</span><span class="stat__v" id="stat-avg"></span></div>
       <div class="stat"><span class="stat__k">Max</span><span class="stat__v" id="stat-max"></span></div>`;
    const vals = HeatMap.valuesOf(state.points, state.metric);
    $("stat-count").textContent = String(state.points.length);
    if (!vals.length) {
      $("stat-min").textContent = $("stat-avg").textContent = $("stat-max").textContent = "—";
      return;
    }
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    $("stat-min").textContent = HeatMap.format(state.metric, Math.min(...vals));
    $("stat-avg").textContent = HeatMap.format(state.metric, avg);
    $("stat-max").textContent = HeatMap.format(state.metric, Math.max(...vals));
  }

  function renderTable() {
    el.ptableBody.innerHTML = "";
    if (!state.points.length) {
      el.ptableBody.innerHTML = `<tr class="ptable__empty"><td colspan="5">No readings yet</td></tr>`;
      updateSelectionUI();
      return;
    }
    state.points.forEach((p, i) => {
      const v = HeatMap.rawValue(p, state.metric);
      const tr = document.createElement("tr");
      if (p.source === state.activeSource) tr.classList.add("is-active");
      if (state.selected.has(p.source)) tr.classList.add("is-selected");

      const chk = document.createElement("td");
      chk.className = "ptable__chk";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = state.selected.has(p.source);
      box.addEventListener("click", (e) => e.stopPropagation());
      box.addEventListener("change", () => {
        if (box.checked) state.selected.add(p.source);
        else state.selected.delete(p.source);
        tr.classList.toggle("is-selected", box.checked);
        updateSelectionUI();
      });
      chk.appendChild(box);
      tr.appendChild(chk);
      tr.insertAdjacentHTML("beforeend",
        `<td>${i + 1}</td><td>${p.x.toFixed(1)}</td><td>${p.y.toFixed(1)}</td>` +
        `<td class="ptable__val">${HeatMap.format(state.metric, v)}</td>`);
      tr.addEventListener("click", () => selectPoint(p.source));
      el.ptableBody.appendChild(tr);
    });
    updateSelectionUI();
  }

  function updateSelectionUI() {
    // Drop selections for points that no longer exist.
    const live = new Set(state.points.map((p) => p.source));
    state.selected.forEach((s) => { if (!live.has(s)) state.selected.delete(s); });

    const n = state.selected.size;
    el.btnDelReadings.hidden = n === 0;
    el.btnDelReadings.textContent = `Delete (${n})`;
    const total = state.points.length;
    el.selectAll.checked = total > 0 && n === total;
    el.selectAll.indeterminate = n > 0 && n < total;
  }

  async function deleteSelectedReadings() {
    const sources = [...state.selected];
    if (!sources.length) return;
    if (!confirm(`Delete ${sources.length} reading(s)? This cannot be undone.`)) return;
    setStatus("Deleting readings…", "busy");
    try {
      const res = await fetch("/api/readings/delete", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sources }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      state.points = data.points || [];
      if (!state.points.some((p) => p.source === state.activeSource)) {
        state.activeSource = null;
        showDetails(null);
      }
      state.selected.clear();
      renderAll();
      logLine(`Deleted ${data.deleted} reading(s).`, "ok");
      setStatus("Ready", "ok");
    } catch (err) {
      logLine(`Delete failed: ${err.message}`, "err");
      setStatus("Delete failed", "err");
    }
  }

  function selectPoint(source) {
    state.activeSource = source;
    showDetails(state.points.find((q) => q.source === source));
    renderAll();
  }

  function showDetails(p) {
    const M = (k) => (p && p.metrics ? HeatMap.format(k, p.metrics[k]) : "—");
    el.dSsid.textContent = p ? p.ssid : "—";
    el.dBand.textContent = p ? p.band : "—";
    el.dChannel.textContent = p ? p.channel : "—";
    el.dTx.textContent = p ? p.tx_rate : "—";
    el.dRssi.textContent = p ? `${M("rssi")} dBm` : "—";
    el.dLatency.textContent = p ? `${M("latency")} ms` : "—";
    el.dJitter.textContent = p ? `${M("jitter")} ms` : "—";
    el.dLoss.textContent = p ? `${M("packet_loss")} %` : "—";
    if (p && typeof p.metrics.rssi === "number") {
      el.metaRssi.innerHTML = `${p.metrics.rssi.toFixed(0)} <span>dBm</span>`;
    }
  }

  // ---- coordinate mapping ------------------------------------------------- //
  function clientToImage(clientX, clientY) {
    const rect = el.planImg.getBoundingClientRect();
    const fx = (clientX - rect.left) / rect.width;
    const fy = (clientY - rect.top) / rect.height;
    return {
      x: Math.round(fx * state.floorplan.width * 10) / 10,
      y: Math.round(fy * state.floorplan.height * 10) / 10,
      inside: fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1,
      px: clientX - rect.left, py: clientY - rect.top,
    };
  }

  // ---- sampling / analysis ------------------------------------------------ //
  function setSampling(on) {
    state.sampling = on && !!state.floorplan;
    el.sampleToggle.setAttribute("aria-pressed", state.sampling ? "true" : "false");
    el.canvasStack.classList.toggle("is-sampling", state.sampling);
    el.crosshair.hidden = !state.sampling;
    if (!state.sampling) { el.coordX.textContent = el.coordY.textContent = "—"; }
  }

  function runAnalysis(x, y) {
    if (state.busy) { logLine("Busy — wait for the current reading to finish.", "err"); return; }
    state.busy = true;
    setStatus(`Sampling (${x}, ${y})…`, "busy");
    logLine(`▸ analyze  x=${x}  y=${y}`, "cmd");

    const params = new URLSearchParams({ x, y });
    if (el.adapterSelect.value) params.set("interface", el.adapterSelect.value);
    if (el.iperfBlock.open && el.iperfServer.value.trim()) {
      params.set("iperf_server", el.iperfServer.value.trim());
    }

    const es = new EventSource(`/api/analyze?${params.toString()}`);
    es.addEventListener("log", (e) => logLine(JSON.parse(e.data).line));
    es.addEventListener("error", (e) => {
      try { logLine(`Analysis error: ${JSON.parse(e.data).message}`, "err"); } catch { /* net */ }
    });
    es.addEventListener("result", (e) => {
      const { point } = JSON.parse(e.data);
      if (point) {
        state.points.push(point);
        state.activeSource = point.source;
        showDetails(point);
        renderAll();
        logLine(`✓ reading stored — RSSI ${HeatMap.format("rssi", point.metrics.rssi)} dBm`, "ok");
      }
    });
    es.addEventListener("done", () => { es.close(); state.busy = false; setStatus("Ready", "ok"); });
    es.onerror = () => {
      es.close();
      if (state.busy) { state.busy = false; setStatus("Connection lost", "err"); logLine("Stream closed unexpectedly.", "err"); }
    };
  }

  // ---- export ------------------------------------------------------------- //
  async function exportPNG() {
    if (!state.floorplan) { logLine("Load a floor plan before exporting.", "err"); return; }
    setStatus("Rendering export…", "busy");
    try { await document.fonts.ready; } catch { /* fonts optional */ }

    const fp = state.floorplan;
    const iw = fp.width, ih = fp.height;
    const header = Math.max(70, Math.round(ih * 0.052));
    const pad = Math.round(header * 0.34);
    const m = HeatMap.METRICS[state.metric];

    const canvas = document.createElement("canvas");
    canvas.width = iw;
    canvas.height = ih + header;
    const ctx = canvas.getContext("2d");

    // Title band
    ctx.fillStyle = "#06141f";
    ctx.fillRect(0, 0, iw, header);
    ctx.fillStyle = "#5fd0e6";
    ctx.fillRect(0, header - 2, iw, 2);
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#d4ecf3";
    ctx.font = `600 ${Math.round(header * 0.36)}px "Space Grotesk", sans-serif`;
    ctx.fillText(state.scan ? state.scan.name : "WiFi scan", pad, header * 0.46);
    ctx.fillStyle = "#7fb3c4";
    ctx.font = `500 ${Math.round(header * 0.2)}px "JetBrains Mono", monospace`;
    ctx.fillText(
      `${m.label} (${m.unit})  ·  ${state.points.length} reading(s)  ·  ${new Date().toLocaleString()}`,
      pad, header * 0.8);

    // Floor plan
    ctx.drawImage(el.planImg, 0, header, iw, ih);

    // Heat field
    const heat = document.createElement("canvas");
    heat.width = iw; heat.height = ih;
    const domain = HeatMap.renderFieldInto(heat.getContext("2d"), iw, ih, {
      points: state.points, metric: state.metric, imageW: iw, imageH: ih,
    });
    ctx.globalAlpha = el.opacity.value / 100;
    ctx.drawImage(heat, 0, header);
    ctx.globalAlpha = 1;

    // Markers + labels
    const ov = document.createElement("canvas");
    ov.width = iw; ov.height = ih;
    HeatMap.drawMarkersInto(ov.getContext("2d"), iw, ih, {
      points: state.points, metric: state.metric, domain, imageW: iw, imageH: ih,
      activeSource: null, showPoints: state.showPoints, showLabels: state.showLabels,
      devices: state.devices, showDevices: state.showDevices,
    });
    ctx.drawImage(ov, 0, header);

    // Inline legend (top-right of the title band)
    drawExportLegend(ctx, iw - pad, header, domain, m);

    canvas.toBlob((blob) => {
      const slug = (state.scan ? state.scan.name : "scan").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const filename = `${slug || "scan"}-${state.metric}.png`;
      const url = URL.createObjectURL(blob);
      // Anchor must be in the DOM for the download to fire (rather than open) in some browsers.
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 2000);
      logLine(`Exported ${filename} (${iw}×${canvas.height}).`, "ok");
      setStatus("Ready", "ok");
    }, "image/png");
  }

  function drawExportLegend(ctx, right, header, domain, m) {
    const usable = HeatMap.valuesOf(state.points, state.metric);
    if (!usable.length) return;

    // Categorical band legend → swatches with labels.
    if (HeatMap.isCategorical(state.metric)) {
      const cats = HeatMap.bandCategories(state.points);
      ctx.font = `500 ${Math.round(header * 0.18)}px "JetBrains Mono", monospace`;
      ctx.textBaseline = "middle";
      const sw = Math.round(header * 0.18), gap = Math.round(header * 0.12);
      const widths = cats.map((c) => sw + gap * 0.6 + ctx.measureText(c.label).width + gap);
      let x = right - widths.reduce((a, b) => a + b, 0);
      const y = header * 0.5;
      cats.forEach((c, i) => {
        ctx.fillStyle = HeatMap.rgb(c.color);
        ctx.fillRect(x, y - sw / 2, sw, sw);
        ctx.fillStyle = "#cfe6ef";
        ctx.fillText(c.label, x + sw + gap * 0.6, y);
        x += widths[i];
      });
      return;
    }

    const barW = Math.round(header * 2.2), barH = Math.round(header * 0.18);
    const x = right - barW, y = header * 0.5 - barH / 2;
    const grad = ctx.createLinearGradient(x, 0, x + barW, 0);
    for (let i = 0; i <= 10; i++) {
      const v = domain[0] + (i / 10) * (domain[1] - domain[0]);
      grad.addColorStop(i / 10, HeatMap.rgb(HeatMap.colorFor(state.metric, v, domain)));
    }
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, barW, barH);
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, barW, barH);
    ctx.fillStyle = "#9cc0cd";
    ctx.font = `500 ${Math.round(header * 0.16)}px "JetBrains Mono", monospace`;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(HeatMap.format(state.metric, domain[0]), x, y - header * 0.08);
    const hiText = HeatMap.format(state.metric, domain[1]);
    ctx.fillText(hiText, x + barW - ctx.measureText(hiText).width, y - header * 0.08);
  }

  // ---- events ------------------------------------------------------------- //
  function wireEvents() {
    // Launcher
    el.btnCreateDesign.addEventListener("click", () => createScan("design"));
    el.btnCreateUpload.addEventListener("click", () => createScan("upload"));
    el.newScanName.addEventListener("keydown", (e) => { if (e.key === "Enter") createScan("design"); });
    el.btnScans.addEventListener("click", showLauncher);
    el.btnEditPlan.addEventListener("click", editPlan);
    el.btnExport.addEventListener("click", exportPNG);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !el.launcher.hidden && state.scan) hideLauncher();
    });

    // Dropzone + file input
    el.dropzone.addEventListener("click", () => el.fileInput.click());
    el.dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.fileInput.click(); }
    });
    el.fileInput.addEventListener("change", (e) => {
      if (e.target.files[0]) uploadFloorplan(e.target.files[0]);
    });
    ["dragover", "dragenter"].forEach((ev) =>
      el.dropzone.addEventListener(ev, (e) => { e.preventDefault(); el.dropzone.classList.add("is-drag"); }));
    ["dragleave", "drop"].forEach((ev) =>
      el.dropzone.addEventListener(ev, (e) => { e.preventDefault(); el.dropzone.classList.remove("is-drag"); }));
    el.dropzone.addEventListener("drop", (e) => {
      if (e.dataTransfer.files[0]) uploadFloorplan(e.dataTransfer.files[0]);
    });
    el.planClear.addEventListener("click", clearFloorplan);

    el.adapterSelect.addEventListener("change", () => {
      el.metaAdapter.textContent = el.adapterSelect.value || "—";
    });

    el.sampleToggle.addEventListener("click", () => {
      if (!state.floorplan) { logLine("Load a floor plan before sampling.", "err"); return; }
      setSampling(!state.sampling);
    });

    el.canvasStack.addEventListener("mousemove", (e) => {
      if (!state.sampling || !state.floorplan) return;
      const c = clientToImage(e.clientX, e.clientY);
      el.coordX.textContent = c.x.toFixed(1);
      el.coordY.textContent = c.y.toFixed(1);
      el.chH.style.top = `${c.py}px`;
      el.chV.style.left = `${c.px}px`;
    });
    el.canvasStack.addEventListener("click", (e) => {
      if (!state.sampling || !state.floorplan) return;
      const c = clientToImage(e.clientX, e.clientY);
      if (c.inside) runAnalysis(c.x, c.y);
    });

    el.opacity.addEventListener("input", () => { el.heatCanvas.style.opacity = el.opacity.value / 100; });
    el.togglePoints.addEventListener("click", () => toggleSeg("showPoints", el.togglePoints));
    el.toggleLabels.addEventListener("click", () => toggleSeg("showLabels", el.toggleLabels));
    el.toggleDevices.addEventListener("click", () => toggleSeg("showDevices", el.toggleDevices));
    el.toggleGrid.addEventListener("click", () => {
      const on = el.toggleGrid.getAttribute("aria-pressed") !== "true";
      el.toggleGrid.setAttribute("aria-pressed", on ? "true" : "false");
      el.canvasStack.classList.toggle("show-grid", on);
    });

    // Reading selection + delete
    el.selectAll.addEventListener("change", () => {
      state.selected.clear();
      if (el.selectAll.checked) state.points.forEach((p) => state.selected.add(p.source));
      renderTable();
    });
    el.btnDelReadings.addEventListener("click", deleteSelectedReadings);

    el.consoleClear.addEventListener("click", () => { el.consoleLog.innerHTML = ""; });

    let resizeTimer;
    window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderAll, 120); });
  }

  function toggleSeg(key, btn) {
    state[key] = !state[key];
    btn.setAttribute("aria-pressed", state[key] ? "true" : "false");
    renderAll();
  }

  // ---- bootstrap ---------------------------------------------------------- //
  async function init() {
    const urlMetric = new URLSearchParams(location.search).get("metric");
    if (urlMetric && HeatMap.METRICS[urlMetric]) {
      state.metric = urlMetric;
      document.documentElement.dataset.metric = urlMetric;
    }
    buildMetricList();
    el.heatCanvas.style.opacity = el.opacity.value / 100;
    el.canvasStack.classList.add("show-grid");
    el.ptableMetric.textContent =
      `${HeatMap.METRICS[state.metric].label} (${HeatMap.METRICS[state.metric].unit})`;
    wireEvents();

    setStatus("Connecting…", "busy");
    try {
      const res = await fetch("/api/state");
      const data = await res.json();
      state.os = data.os;
      el.metaOs.textContent = data.os;

      el.adapterSelect.innerHTML = "";
      (data.adapters || []).forEach((a) => {
        const opt = document.createElement("option");
        opt.value = a; opt.textContent = a;
        el.adapterSelect.appendChild(opt);
      });
      if (data.default_interface && data.adapters.includes(data.default_interface)) {
        el.adapterSelect.value = data.default_interface;
      }
      el.metaAdapter.textContent = el.adapterSelect.value || "—";

      logLine(`Connected — ${data.os}.`, "ok");

      if (data.scan) {
        loadScan(data.scan);          // server still has an active scan (page reload)
      } else {
        renderScanList(data.scans || []);
        el.launcher.hidden = false;   // fresh start → ask to create / open
        el.newScanName.focus();
        setStatus("Choose a scan", "");
      }
    } catch (err) {
      logLine(`Failed to reach backend: ${err.message}`, "err");
      setStatus("Offline", "err");
    }
  }

  init();
})();
