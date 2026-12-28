/* ============================================================================
   Floor plan geometry and drawing, shared by the editor, the map, previews and
   the export.

   A floor is { id, name, scale_px_per_m, image, rooms, walls, openings, devices }.
     room     { id, name, x, y, w, h, walls: { top|right|bottom|left: { m, r } } }
     wall     { id, x1, y1, x2, y2, m, r }
     opening  { id, type: door|window|passage, x, y, w, a, flip }  centered on a wall, a in degrees
   m is a material. r says how recently it was set: where two rooms share a wall,
   the latest choice is the one that shows.

   A view is { x, y, z, w, h, k }: the world point at the canvas corner, canvas
   pixels per world unit, canvas size, and canvas pixels per interface pixel.
   ========================================================================== */

const Plan = (() => {
  "use strict";

  const FONT = '"Archivo", system-ui, sans-serif';
  const DEVICE_TYPES = {
    router: { label: "Router" }, mesh: { label: "Mesh node" }, repeater: { label: "Repeater" }, modem: { label: "Modem" },
  };
  // thick: meters; min: thinnest it is drawn, in interface pixels.
  const MATERIALS = {
    drywall: { label: "Drywall", effect: "Blocks little WiFi", thick: 0.1, min: 5 },
    wood: { label: "Wood", effect: "Blocks little WiFi", thick: 0.1, min: 7, fill: "#c98f4f", edge: "#6e4520" },
    glass: { label: "Glass", effect: "Blocks little WiFi", thick: 0.07, min: 6, fill: "#a9e4ff", edge: "#3c9ccb" },
    brick: { label: "Brick", effect: "Blocks some WiFi", thick: 0.14, min: 9, fill: "#c4553a", edge: "#6f2716" },
    block: { label: "Cement block", effect: "Blocks some WiFi", thick: 0.15, min: 9, fill: "#a7b0ba", edge: "#4a535e" },
    concrete: { label: "Concrete", effect: "Blocks a lot of WiFi", thick: 0.2, min: 10, fill: "#c9cdd2", edge: "#5b626b" },
    metal: { label: "Metal", effect: "Blocks most WiFi", thick: 0.08, min: 7, fill: "#8fa0b8", edge: "#2c3646" },
  };
  const ORDER = Object.keys(MATERIALS);
  const SIDES = ["top", "right", "bottom", "left"];

  // ---- geometry ------------------------------------------------------------- //
  function sideOf(r, side) {
    const x2 = r.x + r.w, y2 = r.y + r.h;
    return { top: [r.x, r.y, x2, r.y], right: [x2, r.y, x2, y2], bottom: [r.x, y2, x2, y2], left: [r.x, r.y, r.x, y2] }[side];
  }
  const wallOf = (r, side) => (r.walls && r.walls[side]) || { m: "drywall", r: 0 };

  // Every wall as a line, whoever it belongs to.
  function segments(floor) {
    const list = [];
    floor.rooms.forEach((o) => SIDES.forEach((side) => {
      const [x1, y1, x2, y2] = sideOf(o, side), w = wallOf(o, side);
      list.push({ x1, y1, x2, y2, m: w.m, r: w.r, kind: "room", id: o.id, side });
    }));
    floor.walls.forEach((o) => list.push({ x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, m: o.m, r: o.r, kind: "wall", id: o.id }));
    return list.filter((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 0);
  }
  const tolerance = (floor) => floor.scale_px_per_m * 0.06;

  // Where walls overlap keep one: the most recently chosen material.
  function runs(floor) {
    const tol = tolerance(floor), out = [], straight = { h: [], v: [] };
    segments(floor).forEach((s, i) => {
      const h = Math.abs(s.y1 - s.y2) < tol / 4, v = Math.abs(s.x1 - s.x2) < tol / 4;
      if (h) straight.h.push({ c: s.y1, a: Math.min(s.x1, s.x2), b: Math.max(s.x1, s.x2), m: s.m, r: s.r, i });
      else if (v) straight.v.push({ c: s.x1, a: Math.min(s.y1, s.y2), b: Math.max(s.y1, s.y2), m: s.m, r: s.r, i });
      else out.push({ x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, m: s.m, capA: true, capB: true });
    });
    Object.entries(straight).forEach(([axis, list]) => {
      list.sort((p, q) => p.c - q.c);
      for (let i = 0; i < list.length;) {
        let j = i;
        while (j < list.length && list[j].c - list[i].c <= tol) j++;
        const group = list.slice(i, j);
        i = j;
        const cuts = [];
        group.flatMap((s) => [s.a, s.b]).sort((p, q) => p - q).forEach((v) => { if (!cuts.length || v - cuts[cuts.length - 1] > tol) cuts.push(v); });
        let run = null;
        const flush = (capB) => {
          if (run) out.push(axis === "h" ? { x1: run.a, y1: run.c, x2: run.b, y2: run.c, m: run.m, capA: run.cap, capB }
            : { x1: run.c, y1: run.a, x2: run.c, y2: run.b, m: run.m, capA: run.cap, capB });
          run = null;
        };
        for (let n = 0; n + 1 < cuts.length; n++) {
          const mid = (cuts[n] + cuts[n + 1]) / 2;
          const top = group.filter((s) => s.a <= mid && s.b >= mid).reduce((p, q) => (!p || q.r > p.r || (q.r === p.r && q.i > p.i) ? q : p), null);
          if (!top) { flush(true); continue; }
          if (run && run.m === top.m && run.c === top.c) { run.b = cuts[n + 1]; continue; }
          const joined = !!run;
          flush(false);
          run = { a: cuts[n], b: cuts[n + 1], c: top.c, m: top.m, cap: !joined };
        }
        flush(true);
      }
    });
    return out;
  }

  // Position of an opening along a wall, or null if it is not on it.
  function along(opening, s, tol) {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1), ux = (s.x2 - s.x1) / len, uy = (s.y2 - s.y1) / len;
    const rx = opening.x - s.x1, ry = opening.y - s.y1, d = rx * ux + ry * uy;
    const a = (opening.a * Math.PI) / 180;
    if (Math.abs(rx * uy - ry * ux) > tol || Math.abs(Math.cos(a) * uy - Math.sin(a) * ux) > 0.05) return null;
    return d < -tol || d > len + tol ? null : d;
  }

  // Leave a gap in the walls at every door, window and passage.
  function cut(floor, list) {
    const tol = tolerance(floor), hosts = {}, pieces = [];
    list.forEach((s) => {
      const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1), ux = (s.x2 - s.x1) / len, uy = (s.y2 - s.y1) / len;
      const gaps = [];
      floor.openings.forEach((o) => {
        const grown = along(o, { x1: s.x1 - ux * o.w / 2, y1: s.y1 - uy * o.w / 2, x2: s.x2 + ux * o.w / 2, y2: s.y2 + uy * o.w / 2 }, tol);
        if (grown == null) return;
        const d = grown - o.w / 2;
        gaps.push([d - o.w / 2, d + o.w / 2]);
        if (!hosts[o.id] || MATERIALS[s.m].thick > MATERIALS[hosts[o.id]].thick) hosts[o.id] = s.m;
      });
      gaps.sort((p, q) => p[0] - q[0]);
      let from = 0;
      const push = (a, b) => {
        if (b - a <= tol / 4) return;
        pieces.push({ x1: s.x1 + ux * a, y1: s.y1 + uy * a, x2: s.x1 + ux * b, y2: s.y1 + uy * b, m: s.m, capA: a === 0 && s.capA, capB: b === len && s.capB });
      };
      gaps.forEach(([a, b]) => { push(from, Math.min(a, len)); from = Math.max(from, b); });
      push(from, len);
    });
    return { pieces, hosts };
  }

  // Everything a signal has to go through, in meters. m is a material or an opening type.
  function barriers(floor) {
    const k = 1 / floor.scale_px_per_m, { pieces } = cut(floor, runs(floor));
    return [
      ...pieces.map((s) => ({ x1: s.x1 * k, y1: s.y1 * k, x2: s.x2 * k, y2: s.y2 * k, m: s.m })),
      ...floor.openings.filter((o) => o.type !== "passage").map((o) => {
        const a = (o.a * Math.PI) / 180, dx = (Math.cos(a) * o.w) / 2, dy = (Math.sin(a) * o.w) / 2;
        return { x1: (o.x - dx) * k, y1: (o.y - dy) * k, x2: (o.x + dx) * k, y2: (o.y + dy) * k, m: o.type };
      }),
    ];
  }

  // The part of the world with something in it, or null for an empty floor.
  function bounds(floor, points = []) {
    const xs = [], ys = [], add = (x, y) => { xs.push(x); ys.push(y); };
    if (floor.image) { add(0, 0); add(floor.image.width, floor.image.height); }
    floor.rooms.forEach((r) => { add(r.x, r.y); add(r.x + r.w, r.y + r.h); });
    floor.walls.forEach((w) => { add(w.x1, w.y1); add(w.x2, w.y2); });
    floor.devices.forEach((d) => add(d.x, d.y));
    if (!xs.length) return null;
    points.forEach((p) => add(p.x, p.y));
    const margin = floor.image ? 0 : floor.scale_px_per_m * 0.4;
    const x = Math.min(...xs) - margin, y = Math.min(...ys) - margin;
    return { x, y, w: Math.max(...xs) + margin - x, h: Math.max(...ys) + margin - y };
  }

  // ---- grid ----------------------------------------------------------------- //
  const STEPS = [0.25, 1, 5, 25, 100, 500, 2500];
  function drawGrid(ctx, v, scale, theme) {
    ctx.fillStyle = theme.grid.ground;
    ctx.fillRect(0, 0, v.w, v.h);
    const meter = v.z * scale, i = STEPS.findIndex((s) => s * meter >= 11 * v.k);
    const lines = (step, color, alpha) => {
      const gap = step * meter;
      ctx.beginPath();
      const x0 = -((v.x * v.z) % gap), y0 = -((v.y * v.z) % gap);
      for (let x = x0 - gap; x < v.w + gap; x += gap) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, v.h); }
      for (let y = y0 - gap; y < v.h + gap; y += gap) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(v.w, Math.round(y) + 0.5); }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = v.k;
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    const n = i < 0 ? STEPS.length - 1 : i;
    // Finer lines fade in as you zoom, so nothing pops.
    lines(STEPS[n], theme.grid.minor, Math.min(1, 0.25 + (STEPS[n] * meter - 11 * v.k) / (22 * v.k)));
    if (STEPS[n + 1]) lines(STEPS[n + 1], theme.grid.major, 1);
  }

  // ---- walls ---------------------------------------------------------------- //
  const thickness = (m, floor, v) => Math.max(MATERIALS[m].thick * floor.scale_px_per_m * v.z, MATERIALS[m].min * v.k);

  // Fill one wall lying along the x axis from a to b, t thick, with its texture.
  function texture(ctx, m, a, b, t, k, theme) {
    ctx.beginPath(); ctx.rect(a, -t / 2, b - a, t); ctx.clip();
    ctx.fillStyle = MATERIALS[m].fill || theme.room;
    ctx.fillRect(a, -t / 2, b - a, t);
    const each = (gap, fn, from = a) => { for (let x = from, i = 0; x < b && i < 4000; x += gap, i++) fn(x, i); };
    const line = (x1, y1, x2, y2) => { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); };
    ctx.beginPath();
    if (m === "wood") {
      ctx.strokeStyle = "#7c5025"; ctx.lineWidth = Math.max(0.8 * k, t * 0.07);
      each(t * 5, (x, i) => { line(x, -t * 0.18, x + t * 3.6, -t * 0.18); line(x + t * (i % 2 ? 1.2 : 2.4), t * 0.2, x + t * (i % 2 ? 4.6 : 5.6), t * 0.2); });
      ctx.stroke();
    } else if (m === "glass") {
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = Math.max(k, t * 0.14);
      each(t * 4, (x) => line(x + t, t * 0.5, x + t * 2, -t * 0.5));
      ctx.stroke();
    } else if (m === "brick") {
      ctx.strokeStyle = "#f3d6c6"; ctx.lineWidth = Math.max(k, t * 0.09);
      line(a, 0, b, 0);
      each(t * 1.5, (x) => { line(x, -t / 2, x, 0); line(x + t * 0.75, 0, x + t * 0.75, t / 2); });
      ctx.stroke();
    } else if (m === "block") {
      ctx.fillStyle = "#56606c";
      each(t * 1.5, (x) => ctx.fillRect(x + t * 0.28, -t * 0.22, t * 0.94, t * 0.44));
    } else if (m === "concrete") {
      ctx.fillStyle = "#6b737d";
      const s = Math.max(0.9 * k, t * 0.07);
      each(t * 0.42, (x, i) => { ctx.moveTo(x, 0); ctx.arc(x + ((i * 37) % 11) / 40 * t, (((i * 53) % 17) / 17 - 0.5) * t * 0.8, s * (i % 3 ? 1 : 1.7), 0, 7); });
      ctx.fill();
    } else if (m === "metal") {
      ctx.strokeStyle = "#374357"; ctx.lineWidth = Math.max(1.4 * k, t * 0.26);
      each(t * 0.85, (x) => line(x, t * 0.6, x + t * 1.2, -t * 0.6), a - t * 2);
      ctx.stroke();
    }
  }

  function drawWalls(ctx, v, floor, theme) {
    const { pieces, hosts } = cut(floor, runs(floor)), e = Math.max(1, 1.2 * v.k);
    const placed = pieces.map((s) => {
      const t = thickness(s.m, floor, v), len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * v.z;
      return { m: s.m, t, x: (s.x1 - v.x) * v.z, y: (s.y1 - v.y) * v.z, turn: Math.atan2(s.y2 - s.y1, s.x2 - s.x1), a: s.capA ? -t / 2 : 0, b: len + (s.capB ? t / 2 : 0), len };
    }).filter((s) => {
      const x2 = s.x + Math.cos(s.turn) * s.len, y2 = s.y + Math.sin(s.turn) * s.len;
      return Math.max(s.x, x2) > -s.t && Math.min(s.x, x2) < v.w + s.t && Math.max(s.y, y2) > -s.t && Math.min(s.y, y2) < v.h + s.t;
    }).sort((p, q) => ORDER.indexOf(p.m) - ORDER.indexOf(q.m));
    const each = (fn) => placed.forEach((s) => { ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.turn); fn(s); ctx.restore(); });
    // Edges first, then fills, so corners join without lines across them.
    each((s) => { ctx.fillStyle = MATERIALS[s.m].edge || theme.plan.wall; ctx.fillRect(s.a, -s.t / 2, s.b - s.a, s.t); });
    each((s) => texture(ctx, s.m, s.a + (s.a < 0 ? e : 0), s.b - (s.b > s.len ? e : 0), s.t - e * 2, v.k, theme));
    floor.openings.forEach((o) => drawOpening(ctx, v, o, thickness(hosts[o.id] || "drywall", floor, v), theme));
  }

  function drawOpening(ctx, v, o, t, theme) {
    const w = o.w * v.z, k = v.k, half = w / 2;
    ctx.save();
    ctx.translate((o.x - v.x) * v.z, (o.y - v.y) * v.z);
    ctx.rotate((o.a * Math.PI) / 180);
    const ink = (width, color, path) => { ctx.beginPath(); path(); ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke(); };
    ctx.lineCap = "butt";
    if (o.type === "window") {
      t = Math.max(t, 8 * k);
      ctx.fillStyle = "#e6f7ff"; ctx.fillRect(-half, -t / 2, w, t);
      ink(1.4 * k, "#2683b5", () => { ctx.rect(-half, -t / 2, w, t); ctx.moveTo(-half, 0); ctx.lineTo(half, 0); ctx.moveTo(0, -t / 2); ctx.lineTo(0, t / 2); });
    } else if (o.type === "passage") {
      const path = () => { ctx.moveTo(-half, -t / 2); ctx.lineTo(half, -t / 2); ctx.moveTo(-half, t / 2); ctx.lineTo(half, t / 2); };
      ctx.setLineDash([5 * k, 4 * k]);
      ink(1.4 * k, theme.plan.wall, path);
      ctx.setLineDash([]);
    } else {
      if (o.flip & 1) ctx.scale(-1, 1);
      if (o.flip & 2) ctx.scale(1, -1);
      const swing = () => { ctx.moveTo(half, 0); ctx.arc(-half, 0, w, 0, -Math.PI / 2, true); };
      const leaf = () => { ctx.moveTo(-half, 0); ctx.lineTo(-half, -w); };
      ink(4 * k, theme.halo, swing); ink(6.5 * k, theme.halo, leaf);
      ink(1.4 * k, theme.plan.wall, swing); ink(3.6 * k, theme.plan.wall, leaf);
    }
    if (o.type !== "window") ink(2.4 * k, theme.plan.wall, () => {
      [-half, half].forEach((x) => { ctx.moveTo(x, -t / 2 - k); ctx.lineTo(x, t / 2 + k); });
    });
    ctx.restore();
  }

  // ---- rooms, names, devices ------------------------------------------------- //
  function roomPath(v, rooms) {
    const path = new Path2D();
    rooms.forEach((r) => path.rect((r.x - v.x) * v.z, (r.y - v.y) * v.z, r.w * v.z, r.h * v.z));
    return path;
  }
  function drawRooms(ctx, v, floor, theme) {
    ctx.save();
    ctx.globalAlpha *= 0.86;            // the grid stays visible through the floor
    ctx.fillStyle = theme.room;
    ctx.fill(roomPath(v, floor.rooms));
    ctx.restore();
  }

  const size = (m) => String(Math.round(m * 100) / 100);
  function drawNames(ctx, v, floor, theme, dims) {
    const k = v.k;
    ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.lineJoin = "round"; ctx.lineWidth = 3 * k; ctx.strokeStyle = theme.halo;
    const inset = Math.max(14 * k, 0.1 * floor.scale_px_per_m * v.z + 8 * k);      // clear of the wall at any zoom
    floor.rooms.forEach((r) => {
      const w = r.w * v.z, h = r.h * v.z, room = w - inset * 2;
      if (room < 16 * k || h < 34 * k) return;
      const x = (r.x - v.x) * v.z + inset, y = (r.y - v.y) * v.z + inset;
      const put = (text, dy) => { ctx.strokeText(text, x, y + dy, room); ctx.fillText(text, x, y + dy, room); };
      ctx.font = `600 ${14 * k}px ${FONT}`; ctx.fillStyle = theme.text;
      put(r.name || "", 0);
      if (!dims || h < 52 * k) return;
      ctx.font = `450 ${12.5 * k}px ${FONT}`; ctx.fillStyle = theme.soft;
      put(`${size(r.w / floor.scale_px_per_m)} × ${size(r.h / floor.scale_px_per_m)} m`, 18 * k);
    });
  }

  // One device symbol: a disc with a glyph, centered on (cx, cy).
  function deviceIcon(ctx, type, cx, cy, r, theme) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(r / 16, r / 16);
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fillStyle = theme.device;
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle = theme.glyph;
    ctx.lineWidth = 1.8;
    ctx.lineCap = ctx.lineJoin = "round";
    const line = (...p) => { ctx.beginPath(); ctx.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]); ctx.stroke(); };
    const dot = (x, y, rad) => { ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill(); };
    if (type === "mesh") {
      line(0, -6, 6.5, 5, -6.5, 5, 0, -6);
      dot(0, -6, 3); dot(6.5, 5, 3); dot(-6.5, 5, 3);
    } else if (type === "repeater") {
      dot(0, 0, 2.4);
      [5.5, 9.5].forEach((rad) => {
        ctx.beginPath(); ctx.arc(0, 0, rad, -0.8, 0.8); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, rad, Math.PI - 0.8, Math.PI + 0.8); ctx.stroke();
      });
    } else if (type === "modem") {
      ctx.strokeRect(-9, -4.5, 18, 9);
      dot(-5, 0, 1.4); dot(-1, 0, 1.4); dot(3, 0, 1.4);
    } else {
      ctx.strokeRect(-8.5, 0.5, 17, 6.5);
      line(-5, 0.5, -5, -8); line(5, 0.5, 5, -8);
      dot(-4.5, 3.8, 1.3);
    }
    ctx.restore();
  }
  function drawDevices(ctx, v, floor, theme) {
    const k = v.k;
    floor.devices.forEach((d) => {
      const cx = (d.x - v.x) * v.z, cy = (d.y - v.y) * v.z;
      deviceIcon(ctx, d.type, cx, cy, 14 * k, theme);
      if (!d.label) return;
      ctx.font = `600 ${12.5 * k}px ${FONT}`;
      ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.lineJoin = "round"; ctx.lineWidth = 3.5 * k;
      ctx.strokeStyle = theme.halo; ctx.strokeText(d.label, cx, cy + 18 * k);
      ctx.fillStyle = theme.text; ctx.fillText(d.label, cx, cy + 18 * k);
    });
  }

  const blank = (o) => ({ id: "", name: "", scale_px_per_m: 100, image: null, rooms: [], walls: [], openings: [], devices: [], ...o });

  return {
    FONT, DEVICE_TYPES, MATERIALS, ORDER, SIDES, sideOf, wallOf, segments, runs, along, tolerance, thickness, barriers, bounds, blank,
    drawGrid, drawRooms, roomPath, drawWalls, drawNames, drawDevices, deviceIcon,
  };
})();
