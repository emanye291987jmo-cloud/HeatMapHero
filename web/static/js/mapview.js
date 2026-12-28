/* Paints a floor of a scan (plan + heat + markers) onto any canvas: the map, the
   home preview, thumbnails, theme cards and the exported image all use this. */

const MapView = (() => {
  "use strict";

  const SIZES = { s: 0.8, m: 1, l: 1.35 };
  const images = new Map();         // url -> { img, dark, layers }

  // Get a scan ready to paint: its floors, readings and uploaded images.
  async function load(scan) {
    const floors = scan.floors.map((f, i) => ({ ...f, name: f.name || t("Floor {n}", { n: i + 1 }) }));
    const known = new Set(floors.map((f) => f.id)), first = floors[0];
    const points = (scan.points || []).map((p) => (known.has(p.floor) || !first ? p : { ...p, floor: first.id }));
    await Promise.all(floors.filter((f) => f.image).map((f) => loadImage(f.image.url)));
    return { floors, points, version: scan.version, versions: scan.versions || [], places: scan.places || [] };
  }
  async function loadImage(url) {
    if (images.has(url)) return;
    const img = new Image();
    img.src = url;
    await img.decode();
    images.set(url, { img, dark: isDark(img), layers: {} });
  }

  function isDark(img) {
    const c = document.createElement("canvas");
    c.width = c.height = 24;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 24, 24);
    ctx.drawImage(img, 0, 0, 24, 24);
    const d = ctx.getImageData(0, 0, 24, 24).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
    return sum / 576 < 110;
  }

  // Uploaded plans are blended, so dark themes need them as light lines on black.
  function imageLayer(entry, theme) {
    const key = theme.dark ? "dark" : "light";
    if (!entry.layers[key]) {
      const { img } = entry, c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0);
      if (theme.dark && !entry.dark) {
        ctx.globalCompositeOperation = "difference";      // |white - image| inverts it
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      }
      entry.layers[key] = c;
    }
    return entry.layers[key];
  }

  // The view that shows box centered in a w × h canvas.
  function viewOf(box, w, h, k = 1) {
    const z = Math.min(w / box.w, h / box.h);
    return { x: box.x + box.w / 2 - w / 2 / z, y: box.y + box.h / 2 - h / 2 / z, z, w, h, k };
  }

  // The heat field is computed once per floor and reused while moving and zooming.
  const fields = new WeakMap();
  function field(floor, points, o) {
    const theme = o.theme, key = JSON.stringify([o.metric, o.reach, theme.name, HeatMap.stamp(), floor.rooms.length]);
    const had = fields.get(points);
    if (had && had.key === key && had.floor === floor) return had;
    const box = Plan.bounds(floor, points), m = floor.scale_px_per_m;
    const reach = o.reach === "near" ? (floor.image ? Math.max(box.w, box.h) * 0.13 : m * 3) : 0;
    const canvas = HeatMap.withRamp(theme, () => HeatMap.field({ points, metric: o.metric, box, reach }));
    const made = { key, floor, box, canvas };
    fields.set(points, made);
    return made;
  }

  // Ground, plan and heat. points must be the same array between calls to reuse the heat.
  // o: { theme, metric, strength 0..1, reach, grid, ground, estimate }
  // estimate: { canvas, box } shown instead of the heat of the readings.
  function paint(ctx, v, floor, points, o) {
    const { theme } = o, entry = floor.image && images.get(floor.image.url);
    if (o.grid) Plan.drawGrid(ctx, v, floor.scale_px_per_m, theme);
    else if (o.ground !== false) { ctx.fillStyle = o.ground || theme.sheet; ctx.fillRect(0, 0, v.w, v.h); }
    Plan.drawRooms(ctx, v, floor, theme);

    const heat = () => {
      if (!o.estimate && (!HeatMap.usablePoints(points, o.metric).length || !Plan.bounds(floor))) return;
      const f = o.estimate || field(floor, points, o);
      ctx.save();
      if (!floor.image && floor.rooms.length) ctx.clip(Plan.roomPath(v, floor.rooms), "nonzero");
      ctx.globalAlpha = o.strength * (theme.dark ? 1 : 0.8);      // the same setting reads heavier on white
      if (!theme.dark && !(entry && entry.dark)) ctx.globalCompositeOperation = "multiply";
      ctx.imageSmoothingEnabled = !HeatMap.METRICS[o.metric].categorical;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(f.canvas, (f.box.x - v.x) * v.z, (f.box.y - v.y) * v.z, f.box.w * v.z, f.box.h * v.z);
      ctx.restore();
    };
    const image = () => {
      if (!entry) return;
      ctx.save();
      ctx.imageSmoothingQuality = "high";
      if (theme.dark) ctx.globalCompositeOperation = "screen";     // light lines over the glow
      else if (!entry.dark) ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(imageLayer(entry, theme), -v.x * v.z, -v.y * v.z, floor.image.width * v.z, floor.image.height * v.z);
      ctx.restore();
    };
    if (theme.dark) { heat(); image(); } else { image(); heat(); }
    Plan.drawWalls(ctx, v, floor, theme);
  }

  // Room names, devices and reading markers.
  function paintTop(ctx, v, floor, points, o) {
    if (Settings.get("names")) Plan.drawNames(ctx, v, floor, o.theme);
    if (Settings.get("devices")) Plan.drawDevices(ctx, v, floor, o.theme);
    HeatMap.withRamp(o.theme, () => HeatMap.drawMarkers(ctx, v, {
      points, theme: o.theme, metric: o.metric, active: o.active, showLabels: Settings.get("labels"), size: SIZES[Settings.get("markers")] || 1,
    }));
  }

  return { load, loadImage, isDark, viewOf, paint, paintTop };
})();
