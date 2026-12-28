/* ============================================================================
   HeatMap Hero — coverage rendering.
   Each metric has a fixed quality scale, so a color always means the same thing
   (red = poor, green = good) in every scan. Values between readings are
   inverse-distance-weighted; the "band" metric uses nearest-point regions.
   ========================================================================== */

const HeatMap = (() => {
  "use strict";

  // Quality (0..1) where the rating changes; matches the four rating words.
  const CUTS = [0.3, 0.55, 0.82];

  // stops: [value, quality] from worst to best.
  const METRICS = {
    rssi: {
      label: "Signal strength", tab: "Signal", unit: "dBm", decimals: 0,
      about: "",
      words: ["Weak", "Fair", "Good", "Excellent"], worst: "Weakest spot",
      stops: [[-85, 0], [-75, 0.3], [-67, 0.55], [-55, 0.82], [-35, 1]],
    },
    tcp_throughput: {
      label: "Speed", tab: "Speed", unit: "Mbps", decimals: 0,
      about: "How fast data moves between this computer and your speed test server.",
      words: ["Slow", "Fair", "Fast", "Very fast"], worst: "Slowest spot",
      stops: [[0, 0], [10, 0.3], [50, 0.55], [200, 0.82], [800, 1]],
    },
    latency: {
      label: "Latency", tab: "Latency", unit: "ms", decimals: 1,
      about: "How long the router takes to answer. Lower is better for calls and games.",
      words: ["Slow", "Fair", "Good", "Excellent"], worst: "Slowest spot",
      stops: [[100, 0], [50, 0.3], [20, 0.55], [8, 0.82], [2, 1]],
    },
    packet_loss: {
      label: "Packet loss", tab: "Packet loss", unit: "%", decimals: 1,
      about: "How much data never arrives. Anything above zero can cause stutter.",
      words: ["Poor", "Fair", "Good", "Excellent"], worst: "Worst spot",
      stops: [[10, 0], [5, 0.3], [2, 0.55], [0.5, 0.82], [0, 1]],
    },
    band: {
      label: "WiFi band", tab: "Band", unit: "", categorical: true,
      about: "Which WiFi band this computer was using at each spot.",
    },
    jitter: {
      label: "Jitter", tab: "Jitter", unit: "ms", decimals: 1,
      about: "How much latency varies. Lower means steadier calls and video.",
      words: ["Poor", "Fair", "Good", "Excellent"], worst: "Worst spot",
      stops: [[50, 0], [25, 0.3], [10, 0.55], [4, 0.82], [0, 1]],
    },
    udp_loss: {
      label: "UDP loss", tab: "UDP loss", unit: "%", decimals: 1,
      about: "Data lost during the speed test’s streaming check.",
      words: ["Poor", "Fair", "Good", "Excellent"], worst: "Worst spot",
      stops: [[10, 0], [5, 0.3], [2, 0.55], [0.5, 0.82], [0, 1]],
    },
  };
  const MAIN_METRICS = ["rssi", "tcp_throughput", "latency", "packet_loss"];
  const MORE_METRICS = ["band", "jitter", "udp_loss"];

  // Band hues stay off the quality ramp so they never read as good or bad.
  const BANDS = {
    "2.4": { label: "2.4 GHz", color: [201, 104, 168] },
    "5":   { label: "5 GHz",   color: [66, 133, 214] },
    "6":   { label: "6 GHz",   color: [122, 92, 196] },
  };

  let ramp = Theme.rampFor(Theme.current());
  let percent = false;      // show signal as a percentage
  const NO_DATA = [140, 152, 163];

  function lerpStops(stops, x) {
    if (x <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (x <= stops[i][0]) {
        const [x0, y0] = stops[i - 1], [x1, y1] = stops[i];
        const f = (x - x0) / (x1 - x0);
        return Array.isArray(y0) ? y0.map((c, j) => Math.round(c + (y1[j] - c) * f)) : y0 + (y1 - y0) * f;
      }
    }
    return stops[stops.length - 1][1];
  }

  const rampColor = (q) => lerpStops(ramp, q);

  // Re-read the settings that change how values are rated, colored or written.
  let version = 0;
  function configure() {
    version++;
    ramp = Theme.rampFor(Theme.current());
    percent = Settings.get("signalUnit") === "percent";
    const a = Settings.get("cutFair"), b = Settings.get("cutGood"), c = Settings.get("cutExcellent");
    METRICS.rssi.stops = [[a - 10, 0], [a, 0.3], [b, 0.55], [c, 0.82], [Math.max(c + 10, -35), 1]];
    METRICS.rssi.about = percent
      ? "How strongly WiFi reaches each spot."
      : "How strongly WiFi reaches each spot. Closer to zero is stronger.";
  }
  // Draw with another theme's colors (used by the export), then restore.
  function withRamp(theme, fn) {
    const was = ramp;
    ramp = Theme.rampFor(theme);
    try { return fn(); } finally { ramp = was; }
  }
  const rgb = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  const isCategorical = (key) => !!METRICS[key].categorical;

  function quality(key, value) {
    const s = METRICS[key].stops;
    // Metrics where lower is better are mirrored so stops always ascend.
    return s[0][0] < s[s.length - 1][0]
      ? lerpStops(s, value)
      : lerpStops(s.map(([v, q]) => [-v, q]), -value);
  }

  const hasValue = (key, v) => (isCategorical(key) ? !!BANDS[v] : typeof v === "number" && isFinite(v));

  function rating(key, value) {
    if (isCategorical(key) || !hasValue(key, value)) return "";
    // Rate the number the person sees, so the word always matches it.
    const m = METRICS[key];
    const q = quality(key, Number(value.toFixed(m.decimals)));
    return t(m.words[CUTS.filter((c) => q >= c - 1e-9).length]);
  }

  function colorFor(key, value) {
    if (!hasValue(key, value)) return NO_DATA;
    return isCategorical(key) ? BANDS[value].color : rampColor(quality(key, value));
  }

  function rawValue(p, key) {
    return key === "band" ? (p.band_ghz || null) : (p.metrics ? p.metrics[key] : null);
  }
  const usablePoints = (points, key) => points.filter((p) => hasValue(key, rawValue(p, key)));

  function format(key, value, withUnit = true) {
    if (!hasValue(key, value)) return t("No data");
    if (isCategorical(key)) return BANDS[value].label;
    const m = METRICS[key];
    if (key === "rssi" && percent) return `${Math.round(Math.max(0, Math.min(100, 2 * (value + 100))))}%`;
    const n = value.toFixed(m.decimals).replace(/\.0$/, "").replace("-", "\u2212");
    if (!withUnit) return n;
    return m.unit === "%" ? `${n}%` : `${n} ${m.unit}`;
  }

  function bandCategories(points) {
    const present = new Set(usablePoints(points, "band").map((p) => p.band_ghz));
    return Object.keys(BANDS).sort().filter((b) => present.has(b)).map((b) => ({ key: b, ...BANDS[b] }));
  }

  // Values at the rating boundaries, for the legend.
  const cutValues = (key) => CUTS.map((c) => METRICS[key].stops.find((s) => s[1] === c)[0]);
  const rampCss = () => `linear-gradient(to right, ${ramp.map(([q, c]) => `${rgb(c)} ${q * 100}%`).join(", ")})`;

  // --- heat field ----------------------------------------------------------- //
  // A small image of the estimated values over box (world units), to be stretched over it.
  // reach: optional radius; areas farther from every reading stay blank.
  function field({ points, metric, box, reach }) {
    const categorical = isCategorical(metric), side = categorical ? 420 : 170;
    const f = side / Math.max(box.w, box.h);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(box.w * f)); canvas.height = Math.max(2, Math.round(box.h * f));
    const ctx = canvas.getContext("2d"), img = ctx.createImageData(canvas.width, canvas.height);
    const known = usablePoints(points, metric).map((p) => ({ x: p.x, y: p.y, v: rawValue(p, metric) }));
    const floor2 = (Math.max(box.w, box.h) / 1000) ** 2;       // keeps the weight finite right on a reading

    for (let gy = 0, i = 0; gy < canvas.height; gy++) {
      const cy = box.y + ((gy + 0.5) / canvas.height) * box.h;
      for (let gx = 0; gx < canvas.width; gx++, i += 4) {
        const cx = box.x + ((gx + 0.5) / canvas.width) * box.w;
        let num = 0, den = 0, best = Infinity, nearest = null;
        for (const p of known) {
          const d2 = Math.max(floor2, (cx - p.x) ** 2 + (cy - p.y) ** 2);
          if (d2 < best) { best = d2; nearest = p.v; }
          if (!categorical) { const wgt = 1 / Math.pow(d2, 1.2); num += wgt * p.v; den += wgt; }
        }
        const alpha = reach ? Math.max(0, Math.min(1, (reach - Math.sqrt(best)) / (reach * 0.35))) : 1;
        const c = colorFor(metric, categorical ? nearest : num / den);
        img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = Math.round(255 * alpha);
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  // --- reading markers ------------------------------------------------------ //
  function drawMarkers(ctx, v, { points, metric, active, showLabels, size = 1, theme }) {
    const { w, h, k } = v;
    const picked = points.some((p) => p.source === active);
    const ordered = [...points].sort((a, b) => (a.source === active) - (b.source === active));
    ordered.forEach((p) => {
      const cx = (p.x - v.x) * v.z, cy = (p.y - v.y) * v.z;
      if (cx < -60 * k || cy < -60 * k || cx > w + 60 * k || cy > h + 60 * k) return;
      const value = rawValue(p, metric);
      const on = p.source === active;
      const r = (on ? 11 : 7) * k * size;
      ctx.globalAlpha = picked && !on ? 0.42 : 1;       // let the open reading stand out

      if (on) {
        ctx.beginPath(); ctx.arc(cx, cy, r + 8 * k, 0, Math.PI * 2);
        ctx.fillStyle = theme.accent; ctx.globalAlpha = 0.32; ctx.fill(); ctx.globalAlpha = 1;
      }
      ctx.beginPath(); ctx.arc(cx, cy, r + 1.8 * k, 0, Math.PI * 2);
      ctx.fillStyle = on ? theme.accent : theme.ringEdge; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, r + 0.4 * k, 0, Math.PI * 2);
      ctx.fillStyle = theme.ring; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(k, r - 1.8 * k), 0, Math.PI * 2);
      ctx.fillStyle = rgb(colorFor(metric, value)); ctx.fill();

      if (showLabels && hasValue(metric, value)) {
        const text = format(metric, value, false);
        ctx.font = `650 ${12.5 * k * size}px ${Plan.FONT}`;
        ctx.textBaseline = "middle"; ctx.textAlign = "center";
        const bh = 21 * k * size, bw = Math.max(bh, ctx.measureText(text).width + 14 * k * size);
        let by = cy - r - 7 * k - bh;
        if (by < 2 * k) by = cy + r + 7 * k;            // flip below near the top edge
        const bx = Math.max(2 * k, Math.min(w - bw - 2 * k, cx - bw / 2));
        ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 6 * k);
        ctx.fillStyle = on ? theme.accent : theme.label; ctx.fill();
        ctx.lineWidth = k; ctx.strokeStyle = on ? theme.accent : theme.labelEdge; ctx.stroke();
        ctx.fillStyle = on ? (theme.dark ? "#0b0d13" : "#ffffff") : theme.labelInk;
        ctx.fillText(text, bx + bw / 2, by + bh / 2 + 0.5 * k);
      }
      ctx.globalAlpha = 1;
    });
  }

  configure();

  return {
    METRICS, MAIN_METRICS, MORE_METRICS, CUTS, configure, withRamp, ramp: () => ramp,
    field, stamp: () => version, drawMarkers, isCategorical, rawValue, usablePoints, bandCategories,
    quality, rating, colorFor, rgb, format, cutValues, rampCss,
  };
})();
