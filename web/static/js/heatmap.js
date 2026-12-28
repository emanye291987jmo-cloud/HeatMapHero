/* ============================================================================
   HeatMap Hero — client-side coverage rendering.
   Continuous metrics use inverse-distance-weighted interpolation colored by a
   signal-quality ramp (red = poor → green = good). The categorical "band"
   metric uses nearest-point regions colored per band. Markers carry value
   labels. No dependencies.
   ========================================================================== */

const HeatMap = (() => {
  "use strict";

  const METRICS = {
    rssi:           { key: "rssi",           label: "RSSI",        unit: "dBm",  goodHigh: true,  decimals: 0, domain: [-90, -40] },
    band:           { key: "band",           label: "Band",        unit: "GHz",  categorical: true },
    latency:        { key: "latency",        label: "Latency",     unit: "ms",   goodHigh: false, decimals: 1, domain: null },
    tcp_throughput: { key: "tcp_throughput", label: "TCP",         unit: "Mbps", goodHigh: true,  decimals: 0, domain: null },
    udp_loss:       { key: "udp_loss",       label: "UDP loss",    unit: "%",    goodHigh: false, decimals: 1, domain: [0, 10] },
    packet_loss:    { key: "packet_loss",    label: "Packet loss", unit: "%",    goodHigh: false, decimals: 1, domain: [0, 10] },
    jitter:         { key: "jitter",         label: "Jitter",      unit: "ms",   goodHigh: false, decimals: 2, domain: null },
  };
  const METRIC_ORDER = ["rssi", "band", "latency", "tcp_throughput", "udp_loss", "packet_loss", "jitter"];

  // Band categories (distinct hues, deliberately off the quality ramp).
  const BANDS = {
    "2.4": { label: "2.4 GHz", short: "2.4G", color: [233, 138, 64] },   // amber
    "5":   { label: "5 GHz",   short: "5G",   color: [95, 208, 230] },   // cyan
    "6":   { label: "6 GHz",   short: "6G",   color: [176, 140, 240] },  // violet
  };
  const BAND_ORDER = ["2.4", "5", "6"];

  const RAMP = [
    [0.00, [221, 76, 58]],
    [0.30, [233, 138, 64]],
    [0.55, [221, 197, 74]],
    [0.78, [122, 197, 110]],
    [1.00, [62, 207, 142]],
  ];

  function rampColor(t) {
    t = Math.max(0, Math.min(1, t));
    for (let i = 1; i < RAMP.length; i++) {
      const [p1, c1] = RAMP[i - 1];
      const [p2, c2] = RAMP[i];
      if (t <= p2) {
        const f = (t - p1) / (p2 - p1 || 1);
        return [
          Math.round(c1[0] + (c2[0] - c1[0]) * f),
          Math.round(c1[1] + (c2[1] - c1[1]) * f),
          Math.round(c1[2] + (c2[2] - c1[2]) * f),
        ];
      }
    }
    return RAMP[RAMP.length - 1][1];
  }

  const rgb = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  const isCategorical = (key) => !!METRICS[key].categorical;

  // Raw value for a point under a metric: number for continuous, band string for categorical.
  function rawValue(p, metricKey) {
    if (metricKey === "band") return p.band_ghz || null;
    return p.metrics ? p.metrics[metricKey] : null;
  }

  function usablePoints(points, metricKey) {
    if (isCategorical(metricKey)) {
      return points.filter((p) => rawValue(p, metricKey) != null);
    }
    return points.filter((p) => {
      const v = rawValue(p, metricKey);
      return typeof v === "number" && isFinite(v);
    });
  }

  function valuesOf(points, metricKey) {
    return usablePoints(points, metricKey).map((p) => rawValue(p, metricKey));
  }

  function domainFor(metricKey, points) {
    const m = METRICS[metricKey];
    const vals = valuesOf(points, metricKey);
    let lo, hi;
    if (m.domain) { lo = m.domain[0]; hi = m.domain[1]; }
    else if (vals.length) { lo = Math.min(...vals); hi = Math.max(...vals); }
    else { lo = 0; hi = 1; }
    if (vals.length) { lo = Math.min(lo, ...vals); hi = Math.max(hi, ...vals); }
    if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    return [lo, hi];
  }

  function quality(metricKey, value, domain) {
    const m = METRICS[metricKey];
    const c = Math.max(0, Math.min(1, (value - domain[0]) / (domain[1] - domain[0])));
    return m.goodHigh ? c : 1 - c;
  }

  function colorFor(metricKey, value, domain) {
    if (isCategorical(metricKey)) {
      const cat = BANDS[value];
      return cat ? cat.color : [95, 133, 149];
    }
    return rampColor(quality(metricKey, value, domain));
  }

  function format(metricKey, value) {
    if (isCategorical(metricKey)) {
      return value != null && BANDS[value] ? BANDS[value].label : "—";
    }
    if (typeof value !== "number" || !isFinite(value)) return "—";
    return value.toFixed(METRICS[metricKey].decimals);
  }

  function legendGradient(metricKey, domain) {
    const stops = [];
    for (let i = 0; i <= 10; i++) {
      const frac = i / 10;
      const value = domain[0] + frac * (domain[1] - domain[0]);
      stops.push(`${rgb(colorFor(metricKey, value, domain))} ${(1 - frac) * 100}%`);
    }
    return `linear-gradient(to top, ${stops.join(", ")})`;
  }

  // Present band categories in the data, in canonical order.
  function bandCategories(points) {
    const present = new Set(valuesOf(points, "band"));
    return BAND_ORDER.filter((b) => present.has(b)).map((b) => ({ key: b, ...BANDS[b] }));
  }

  function fitCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || canvas.parentElement.clientWidth;
    const h = canvas.clientHeight || canvas.parentElement.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    return { w: canvas.width, h: canvas.height };
  }

  // --- core: draw the field into an explicit 2D context -------------------- //
  function renderFieldInto(ctx, w, h, { points, metric, imageW, imageH }) {
    ctx.clearRect(0, 0, w, h);
    const usable = usablePoints(points, metric);
    const domain = domainFor(metric, usable);
    if (!usable.length) return domain;

    const proj = usable.map((p) => ({
      x: (p.x / imageW) * w, y: (p.y / imageH) * h, v: rawValue(p, metric),
    }));

    const gw = Math.max(2, Math.min(150, Math.round(w / 6)));
    const gh = Math.max(2, Math.round(gw * (h / w)));
    const off = document.createElement("canvas");
    off.width = gw; off.height = gh;
    const offCtx = off.getContext("2d");
    const img = offCtx.createImageData(gw, gh);
    const categorical = isCategorical(metric);
    const power = 2.4;

    for (let gy = 0; gy < gh; gy++) {
      const cy = ((gy + 0.5) / gh) * h;
      for (let gx = 0; gx < gw; gx++) {
        const cx = ((gx + 0.5) / gw) * w;
        let color;
        if (categorical) {
          // Nearest point wins the cell (Voronoi-like regions).
          let best = Infinity, val = null;
          for (const p of proj) {
            const dx = cx - p.x, dy = cy - p.y, d2 = dx * dx + dy * dy;
            if (d2 < best) { best = d2; val = p.v; }
          }
          color = colorFor(metric, val, domain);
        } else {
          let num = 0, den = 0, exact = null;
          for (const p of proj) {
            const dx = cx - p.x, dy = cy - p.y, d2 = dx * dx + dy * dy;
            if (d2 < 1) { exact = p.v; break; }
            const wgt = 1 / Math.pow(d2, power / 2);
            num += wgt * p.v; den += wgt;
          }
          color = colorFor(metric, exact !== null ? exact : num / den, domain);
        }
        const idx = (gy * gw + gx) * 4;
        img.data[idx] = color[0]; img.data[idx + 1] = color[1];
        img.data[idx + 2] = color[2]; img.data[idx + 3] = 255;
      }
    }
    offCtx.putImageData(img, 0, 0);
    // Smooth blend for continuous; crisp regions for categorical.
    ctx.imageSmoothingEnabled = !categorical;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(off, 0, 0, gw, gh, 0, 0, w, h);
    return domain;
  }

  // --- core: markers + value labels ---------------------------------------- //
  function drawMarkersInto(ctx, w, h, { points, metric, domain, imageW, imageH, activeSource, showPoints, showLabels, devices, showDevices }) {
    ctx.clearRect(0, 0, w, h);
    // Devices sit beneath the survey markers and are independent of showPoints.
    if (showDevices && devices && devices.length) {
      drawDevicesInto(ctx, w, h, { devices, imageW, imageH });
    }
    if (!showPoints) return;
    const categorical = isCategorical(metric);
    const unit = Math.max(w, h) / 800;
    const fontPx = Math.max(10, Math.round(12 * unit));
    ctx.font = `600 ${fontPx}px "JetBrains Mono", monospace`;
    ctx.textBaseline = "middle";

    for (const p of points) {
      const cx = (p.x / imageW) * w, cy = (p.y / imageH) * h;
      const v = rawValue(p, metric);
      const hasV = categorical ? v != null : (typeof v === "number" && isFinite(v));
      const fill = hasV ? rgb(colorFor(metric, v, domain)) : "rgb(95,133,149)";
      const active = p.source === activeSource;
      const r = (active ? 6 : 4.5) * unit;

      if (showLabels && hasV) {
        const text = categorical ? (BANDS[v] ? BANDS[v].short : "?") : format(metric, v);
        const padX = 5 * unit, padY = 3 * unit;
        const tw = ctx.measureText(text).width;
        const lx = cx + r + 3 * unit, ly = cy - r - fontPx * 0.7;
        const bw = tw + padX * 2, bh = fontPx + padY * 2;
        ctx.fillStyle = "rgba(6,21,32,0.82)";
        ctx.strokeStyle = active ? "rgba(127,224,242,0.9)" : "rgba(95,208,230,0.35)";
        ctx.lineWidth = 1 * unit;
        roundRect(ctx, lx, ly - bh / 2, bw, bh, 3 * unit);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = active ? "rgb(180,238,248)" : "rgb(212,236,243)";
        ctx.fillText(text, lx + padX, ly);
      }

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = (active ? 2 : 1.4) * unit;
      ctx.strokeStyle = active ? "rgb(127,224,242)" : "rgba(10,30,40,0.9)";
      ctx.stroke();

      if (active) {
        ctx.beginPath();
        ctx.arc(cx, cy, r + 5 * unit, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(127,224,242,0.45)";
        ctx.lineWidth = 1.2 * unit;
        ctx.stroke();
      }
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // --- floor plan devices (router / mesh / repeater / modem) --------------- //
  const DEVICE_GLYPH = { router: "R", mesh: "M", repeater: "↗", modem: "≋" };

  function drawDevicesInto(ctx, w, h, { devices, imageW, imageH }) {
    if (!devices || !devices.length) return;
    const unit = Math.max(w, h) / 800;
    const r = 12 * unit;
    const fontPx = Math.max(9, Math.round(11 * unit));
    ctx.save();
    ctx.textBaseline = "middle";
    for (const d of devices) {
      const cx = (d.x / imageW) * w, cy = (d.y / imageH) * h;

      // Tile
      ctx.beginPath();
      roundRect(ctx, cx - r, cy - r, r * 2, r * 2, 4 * unit);
      ctx.fillStyle = "rgba(6,20,31,0.92)";
      ctx.fill();
      ctx.lineWidth = 1.5 * unit;
      ctx.strokeStyle = "rgb(127,224,242)";
      ctx.stroke();

      // Glyph
      ctx.fillStyle = "rgb(180,238,248)";
      ctx.font = `700 ${Math.round(r * 1.05)}px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.fillText(DEVICE_GLYPH[d.type] || "•", cx, cy + 0.5 * unit);

      // Label
      if (d.label) {
        ctx.font = `600 ${fontPx}px "JetBrains Mono", monospace`;
        const tw = ctx.measureText(d.label).width;
        const padX = 5 * unit, padY = 3 * unit;
        const bw = tw + padX * 2, bh = fontPx + padY * 2;
        const lx = cx - bw / 2, ly = cy + r + 3 * unit;
        ctx.beginPath();
        roundRect(ctx, lx, ly, bw, bh, 3 * unit);
        ctx.fillStyle = "rgba(6,21,32,0.82)";
        ctx.fill();
        ctx.lineWidth = 1 * unit;
        ctx.strokeStyle = "rgba(127,224,242,0.5)";
        ctx.stroke();
        ctx.fillStyle = "rgb(212,236,243)";
        ctx.textAlign = "center";
        ctx.fillText(d.label, cx, ly + bh / 2);
      }
    }
    ctx.restore();
  }

  function render(canvas, opts) {
    const { w, h } = fitCanvas(canvas);
    return renderFieldInto(canvas.getContext("2d"), w, h, opts);
  }
  function drawPoints(canvas, opts) {
    const { w, h } = fitCanvas(canvas);
    drawMarkersInto(canvas.getContext("2d"), w, h, opts);
  }

  return {
    METRICS, METRIC_ORDER, BANDS, BAND_ORDER,
    render, drawPoints, renderFieldInto, drawMarkersInto, drawDevicesInto,
    isCategorical, rawValue, valuesOf, usablePoints, bandCategories,
    domainFor, colorFor, rampColor, rgb,
    format, legendGradient,
  };
})();
