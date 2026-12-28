/* ============================================================================
   Floor plan editor. Drag items from the panel onto the grid, or pick one and
   draw it. Everything is plain data (see plan.js); this file only edits it.
   ========================================================================== */

const Designer = (() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const STEP = 0.25, FINE = 0.05, MIN_ROOM = 0.5, MIN_OPENING = 0.4;            // meters
  const OPENINGS = { door: 0.8, window: 1.2, passage: 1.2 };                    // default widths
  const LABEL = { room: "Room", wall: "Wall", door: "Door", window: "Window", passage: "Open passage", router: "Router", mesh: "Mesh node", repeater: "Repeater", modem: "Modem" };
  const KEYS = { r: "room", w: "wall", d: "door", n: "window", o: "passage" };
  const LISTS = { room: "rooms", wall: "walls", opening: "openings", device: "devices" };

  let floors = [], at = 0, theme = null;
  let sel = null;            // { kind, id, side? } side: a chosen wall of a room, or "all"
  let tool = null;           // item type waiting to be placed
  let act = null;            // the drag in progress
  let ghost = null;          // { kind, item, ok } preview of what would be placed
  let guides = [];           // walls being lined up with, [axis, value]
  let history = [], step = 0, original = "", hovering = null;
  let scan = null, hooks = {}, isOpen_ = false, seq = 0, material = "drywall";

  const floor = () => floors[at];
  const px = (m) => m * floor().scale_px_per_m;            // meters to world units
  const meters = (v) => v / floor().scale_px_per_m;
  const show = (m) => String(Math.round(m * 100) / 100);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const uid = (p) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
  const find = (s) => s && floor()[LISTS[s.kind]].find((i) => i.id === s.id);
  const kindOf = (type) => (type === "room" || type === "wall" ? type : OPENINGS[type] ? "opening" : "device");
  const nextRank = () => 1 + Math.max(0, ...Plan.segments(floor()).map((s) => s.r));
  const isEmpty = (f) => !f.image && !f.rooms.length && !f.walls.length;

  const cam = createCamera($("ed-canvas"), {
    scale: () => (floor() ? floor().scale_px_per_m : 100),
    fit: () => {
      const box = Plan.bounds(floor()) || { x: px(-7), y: px(-4.5), w: px(14), h: px(9) };
      return { box, pad: UI.padding($("ed-well")), max: floor().image ? undefined : 120 };
    },
    draw, down, move, up, tap: () => select(null), hover,
    cancel: () => { if (act) { restore(history[step]); act = null; ghost = null; } },
    active: () => isOpen_,
    controls: $("ed-camera"),
  });

  // ---- open / close --------------------------------------------------------- //
  // options: { floor: index to show, add: start a new floor above }
  function open(scan_, options, callbacks) {
    scan = scan_;
    hooks = callbacks;
    isOpen_ = true;
    theme = Theme.current();
    floors = structuredClone(scan.floors);
    at = clamp(options.floor || 0, 0, Math.max(0, floors.length - 1));
    if (!floors.length) floors = [Plan.blank({ id: "floor-1", name: t("Floor {n}", { n: 1 }) })];
    original = snapshot();
    if (options.add) insertFloor(true);
    history = [snapshot()]; step = 0;
    sel = act = ghost = null;
    $("view-editor").hidden = false;
    status("");
    paintTools();
    setTool(isEmpty(floor()) ? "room" : null);
    refresh();
    cam.home();
    Promise.all(floors.filter((f) => f.image).map((f) => MapView.loadImage(f.image.url))).then(cam.redraw, () => {});
  }
  function close() {
    isOpen_ = false;
    $("view-editor").hidden = true;
    floors = []; sel = act = ghost = tool = null;
  }
  const snapshot = () => JSON.stringify(floors);

  async function requestClose() {
    if (snapshot() !== original) {
      const ok = await UI.confirm({
        title: t("Discard your changes?"), danger: true, action: t("Discard changes"),
        body: t("The changes to this floor plan have not been saved."),
      });
      if (!ok || !isOpen_) return;
    }
    close();
    hooks.onCancel();
  }

  // ---- drawing -------------------------------------------------------------- //
  function draw() {
    if (!isOpen_) return;
    const v = cam.view(), ctx = $("ed-canvas").getContext("2d"), k = v.k;
    const f = ghost ? { ...floor(), [LISTS[ghost.kind]]: [...floor()[LISTS[ghost.kind]], ghost.item] } : floor();
    MapView.paint(ctx, v, { ...floor(), rooms: [], walls: [], openings: [] }, [], { theme, grid: true, metric: "rssi", strength: 1 });

    const under = neighbor();
    if (under) {
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = theme.soft; ctx.lineWidth = 2 * k; ctx.setLineDash([7 * k, 6 * k]);
      ctx.beginPath();
      Plan.runs(under).forEach((s) => { ctx.moveTo((s.x1 - v.x) * v.z, (s.y1 - v.y) * v.z); ctx.lineTo((s.x2 - v.x) * v.z, (s.y2 - v.y) * v.z); });
      ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    if (!f.image) Plan.drawRooms(ctx, v, f, theme);
    Plan.drawWalls(ctx, v, f, theme);
    Plan.drawNames(ctx, v, f, theme, true);
    Plan.drawDevices(ctx, v, f, theme);

    // Spots already measured, so walls are not moved away from them by accident.
    ctx.fillStyle = theme.accent; ctx.globalAlpha = 0.6;
    readingsOn(floor().id).forEach((p) => { ctx.beginPath(); ctx.arc((p.x - v.x) * v.z, (p.y - v.y) * v.z, 4 * k, 0, 7); ctx.fill(); });
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.scale(k, k);
    guides.forEach(([axis, value]) => {
      const p = cam.toScreen(value, value);
      ctx.strokeStyle = theme.accent; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath();
      if (axis === "x") { ctx.moveTo(p.x, 0); ctx.lineTo(p.x, v.h / k); } else { ctx.moveTo(0, p.y); ctx.lineTo(v.w / k, p.y); }
      ctx.stroke(); ctx.setLineDash([]);
    });
    drawSelection(ctx, v);
    ctx.restore();
  }

  function drawSelection(ctx, v) {
    const item = find(sel);
    if (!item) return;
    ctx.strokeStyle = theme.accent; ctx.lineWidth = 2.5; ctx.lineJoin = "round";
    const around = (x1, y1, x2, y2, t) => {
      const a = cam.toScreen(x1, y1), b = cam.toScreen(x2, y2), len = Math.hypot(b.x - a.x, b.y - a.y), pad = t / 2 + 4;
      ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
      ctx.beginPath(); ctx.roundRect(-pad, -pad, len + pad * 2, pad * 2, 5); ctx.stroke(); ctx.restore();
    };
    const wide = (m) => Plan.thickness(m, floor(), v) / v.k;
    if (sel.kind === "device") {
      const c = cam.toScreen(item.x, item.y);
      ctx.beginPath(); ctx.arc(c.x, c.y, 19, 0, 7); ctx.stroke();
    } else if (sel.kind === "opening") {
      const [a, b] = ends(item);
      around(a.x, a.y, b.x, b.y, 14);
    } else if (sel.kind === "wall") {
      around(item.x1, item.y1, item.x2, item.y2, wide(item.m));
    } else if (sel.side && sel.side !== "all") {
      around(...Plan.sideOf(item, sel.side), wide(shownMaterial(item, sel.side)));
    } else {
      const a = cam.toScreen(item.x, item.y), pad = 7;
      ctx.beginPath(); ctx.roundRect(a.x - pad, a.y - pad, item.w * cam.z + pad * 2, item.h * cam.z + pad * 2, 5); ctx.stroke();
    }
    if (act && act.moved) return;
    handles().forEach((h) => {
      const p = cam.toScreen(h.x, h.y);
      ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, 7);
      ctx.fillStyle = "#ffffff"; ctx.fill(); ctx.lineWidth = 2.5; ctx.stroke();
    });
  }

  // The floor shown faintly underneath, to line walls up between floors.
  function neighbor() {
    const f = floors[at - 1] || floors[at + 1];
    return f && !f.image && !floor().image && f.scale_px_per_m === floor().scale_px_per_m ? f : null;
  }
  const readingsOn = (id) => (scan.points || []).filter((p) => p.floor === id);

  // ---- finding what is under the pointer ------------------------------------ //
  function ends(o) {
    const a = (o.a * Math.PI) / 180, dx = (Math.cos(a) * o.w) / 2, dy = (Math.sin(a) * o.w) / 2;
    return [{ x: o.x - dx, y: o.y - dy }, { x: o.x + dx, y: o.y + dy }];
  }
  function handles() {
    const item = find(sel);
    if (!item || tool) return [];
    if (sel.kind === "room") {
      const x2 = item.x + item.w, y2 = item.y + item.h;
      return [[item.x, item.y, ["left", "top"]], [x2, item.y, ["right", "top"]], [x2, y2, ["right", "bottom"]], [item.x, y2, ["left", "bottom"]]]
        .map(([x, y, sides]) => ({ x, y, sides, type: "resize" }));
    }
    if (sel.kind === "wall") return [{ x: item.x1, y: item.y1, n: 1, type: "end" }, { x: item.x2, y: item.y2, n: 2, type: "end" }];
    if (sel.kind === "opening") return ends(item).map((e, n) => ({ ...e, n, type: "width" }));
    return [];
  }
  function toSegment(p, s) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1, len2 = dx * dx + dy * dy || 1;
    const f = clamp(((p.x - s.x1) * dx + (p.y - s.y1) * dy) / len2, 0, 1);
    return { f, d: Math.hypot(p.x - s.x1 - dx * f, p.y - s.y1 - dy * f) };
  }
  function hit(p) {
    const w = cam.toWorld(p), f = floor(), reach = (n) => n / cam.z;
    const handle = handles().find((h) => Math.hypot(h.x - w.x, h.y - w.y) <= reach(11));
    if (handle) return { ...sel, handle };
    const last = (list, test) => [...list].reverse().find(test);
    const device = last(f.devices, (d) => Math.hypot(d.x - w.x, d.y - w.y) <= reach(17));
    if (device) return { kind: "device", id: device.id };
    const opening = last(f.openings, (o) => { const [a, b] = ends(o); return toSegment(w, { x1: a.x, y1: a.y, x2: b.x, y2: b.y }).d <= reach(9); });
    if (opening) return { kind: "opening", id: opening.id };
    let wall = null;
    Plan.segments(f).forEach((s) => {
      if (toSegment(w, s).d > Math.max(reach(7), px(Plan.MATERIALS[s.m].thick) / 2)) return;
      const mine = sel && s.id === sel.id;       // on a shared wall, prefer the room already selected
      if (!wall || mine || (s.r >= wall.r && !(sel && wall.id === sel.id))) wall = s;
    });
    if (wall) return wall.kind === "wall" ? { kind: "wall", id: wall.id } : { kind: "room", id: wall.id, side: wall.side };
    const room = last(f.rooms, (r) => w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h);
    return room ? { kind: "room", id: room.id } : null;
  }

  // ---- snapping ------------------------------------------------------------- //
  const grid = (v) => { const s = px(cam.z * floor().scale_px_per_m > 170 ? FINE : STEP); return Math.round(v / s) * s; };
  function nearWall(v, axis, skip) {
    let best = null, tol = 12 / cam.z;
    const consider = (e) => { if (Math.abs(e - v) < tol) { best = e; tol = Math.abs(e - v); } };
    [floor(), neighbor()].filter(Boolean).forEach((f) => Plan.segments(f).forEach((s) => {
      if (s.id === skip) return;
      if (axis === "x") { consider(s.x1); consider(s.x2); } else { consider(s.y1); consider(s.y2); }
    }));
    return best;
  }
  function snap(v, axis, skip) {
    const near = nearWall(v, axis, skip);
    if (near != null) { guides.push([axis, near]); return near; }
    return grid(v);
  }
  // Moving something wide: let either side catch a wall.
  function snapSpan(start, size, axis, skip) {
    const a = nearWall(start, axis, skip), b = nearWall(start + size, axis, skip);
    const da = a == null ? Infinity : Math.abs(a - start), db = b == null ? Infinity : Math.abs(b - start - size);
    if (da === Infinity && db === Infinity) return grid(start);
    guides.push([axis, da <= db ? a : b]);
    return da <= db ? a : b - size;
  }
  const snapPoint = (w, skip) => ({ x: snap(w.x, "x", skip), y: snap(w.y, "y", skip) });

  // Put an opening on the wall closest to w. Returns null when none is near.
  function onWall(w, width, tolPx = 26) {
    let best = null;
    Plan.segments(floor()).forEach((s) => {
      const { f, d } = toSegment(w, s);
      if (d * cam.z <= tolPx && (!best || d < best.d)) best = { s, f, d };
    });
    if (!best) return null;
    const { s, f } = best, len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1), size = Math.min(width, len);
    const d = clamp(Math.round((f * len) / px(FINE)) * px(FINE), size / 2, len - size / 2);
    let a = (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI;
    if (a <= -90) a += 180; else if (a > 90) a -= 180;
    return { x: s.x1 + ((s.x2 - s.x1) * d) / len, y: s.y1 + ((s.y2 - s.y1) * d) / len, a, w: size };
  }

  // ---- making items --------------------------------------------------------- //
  function nextRoomName() {
    const taken = (n) => floor().rooms.some((r) => r.name === t("Room {n}", { n }));
    let n = floor().rooms.length + 1;
    while (taken(n)) n++;
    return t("Room {n}", { n });
  }
  const paintAll = (m, r) => Object.fromEntries(Plan.SIDES.map((s) => [s, { m, r }]));
  function make(type, w) {
    const kind = kindOf(type), id = uid(type);
    if (kind === "room") {
      const rw = px(4), rh = px(3);
      return { kind, ok: true, item: { id, name: nextRoomName(), x: snapSpan(w.x - rw / 2, rw, "x"), y: snapSpan(w.y - rh / 2, rh, "y"), w: rw, h: rh, walls: paintAll(material, 0) } };
    }
    if (kind === "wall") {
      const p = snapPoint({ x: w.x - px(1), y: w.y });
      return { kind, ok: true, item: { id, x1: p.x, y1: p.y, x2: p.x + px(2), y2: p.y, m: material, r: nextRank() } };
    }
    if (kind === "opening") {
      const spot = onWall(w, px(OPENINGS[type]));
      return { kind, ok: !!spot, item: { id, type, flip: 0, x: w.x, y: w.y, a: 0, w: px(OPENINGS[type]), ...spot } };
    }
    return { kind, ok: true, item: { id, type, label: t(LABEL[type]), x: w.x, y: w.y } };
  }
  function stretch(type, from, w) {
    const p = snapPoint(w), g = make(type, w);
    if (type === "room") Object.assign(g.item, { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) });
    else Object.assign(g.item, { x1: from.x, y1: from.y, x2: p.x, y2: p.y });
    return g;
  }
  function place(g) {
    ghost = null; guides = [];
    if (!g.ok) { UI.toast(t("Doors, windows and passages go on a wall. Drop it on one.")); cam.redraw(); return; }
    floor()[LISTS[g.kind]].push(g.item);
    setTool(null);
    commit();
    select({ kind: g.kind, id: g.item.id });
    const name = $("prop-name");
    if (g.kind === "room" && name) { name.focus(); name.select(); }
  }

  // ---- pointer on the grid -------------------------------------------------- //
  function hover(p) {
    hovering = p;
    guides = [];
    if (tool) {
      ghost = kindOf(tool) === "room" || kindOf(tool) === "wall" ? null : make(tool, cam.toWorld(p));
      $("ed-canvas").style.cursor = "crosshair";
      cam.redraw();
      return;
    }
    const h = hit(p);
    let cursor = "grab";
    if (h && h.handle) cursor = h.handle.type !== "resize" ? "pointer" : (h.handle.sides[0] === "left") === (h.handle.sides[1] === "top") ? "nwse-resize" : "nesw-resize";
    else if (h && h.side) cursor = h.side === "left" || h.side === "right" ? "ew-resize" : "ns-resize";
    else if (h) cursor = "move";
    $("ed-canvas").style.cursor = cursor;
  }

  function down(p) {
    const w = cam.toWorld(p);
    guides = [];
    if (tool) { act = { type: "draw", tool, p0: p, from: snapPoint(w), fixed: [] }; return true; }
    const h = hit(p);
    if (!h) return false;
    if (!sel || sel.id !== h.id || (h.side || null) !== (sel.side || null)) if (!h.handle) select({ kind: h.kind, id: h.id, side: h.side });
    const item = find(h);
    act = { type: "move", p0: p, from: w, item, orig: structuredClone(item), moved: false, kind: h.kind };
    if (h.handle) Object.assign(act, h.handle);          // resize, end or width
    else if (h.side) Object.assign(act, { type: "resize", sides: [h.side] });
    act.fixed = attached(h);
    return true;
  }

  function move(p) {
    if (!act.moved && Math.hypot(p.x - act.p0.x, p.y - act.p0.y) < 4) return;
    act.moved = true;
    guides = [];
    const w = cam.toWorld(p), { item, orig } = act, dx = w.x - act.from.x, dy = w.y - act.from.y;
    if (act.type === "draw") {
      const kind = kindOf(act.tool);
      ghost = kind === "room" || kind === "wall" ? stretch(act.tool, act.from, w) : make(act.tool, w);
      const g = ghost.item;
      if (kind === "room") tip(`${show(meters(g.w))} × ${show(meters(g.h))} m`);
      if (kind === "wall") tip(`${show(meters(Math.hypot(g.x2 - g.x1, g.y2 - g.y1)))} m`);
    } else if (act.type === "resize") {
      resize(item, orig, act.sides, w);
    } else if (act.type === "end") {
      const e = snapPoint(w, item.id), other = act.n === 1 ? { x: item.x2, y: item.y2 } : { x: item.x1, y: item.y1 };
      if (Math.hypot(e.x - other.x, e.y - other.y) >= px(FINE)) { item[`x${act.n}`] = e.x; item[`y${act.n}`] = e.y; }
    } else if (act.type === "width") {
      widen(item, orig, w);
    } else if (act.kind === "room") {
      item.x = snapSpan(orig.x + dx, orig.w, "x", item.id);
      item.y = snapSpan(orig.y + dy, orig.h, "y", item.id);
    } else if (act.kind === "wall") {
      const e = snapPoint({ x: orig.x1 + dx, y: orig.y1 + dy }, item.id);
      Object.assign(item, { x1: e.x, y1: e.y, x2: orig.x2 + e.x - orig.x1, y2: orig.y2 + e.y - orig.y1 });
    } else if (act.kind === "opening") {
      const spot = onWall({ x: orig.x + dx, y: orig.y + dy }, orig.w, 60);
      if (spot) Object.assign(item, spot);
    } else {
      item.x = orig.x + dx; item.y = orig.y + dy;
    }
    if (act.fixed.length) follow(item, orig, act.fixed);
    syncNumbers(item);
    cam.redraw();
  }

  function up(p) {
    const a = act;
    act = null;
    guides = [];
    tip();
    if (a.type === "draw") {
      const kind = kindOf(a.tool), w = cam.toWorld(p);
      let g = ghost;
      const small = !a.moved || !g || (kind === "room" ? Math.min(g.item.w, g.item.h) < px(MIN_ROOM) : kind === "wall" && Math.hypot(g.item.x2 - g.item.x1, g.item.y2 - g.item.y1) < px(STEP));
      if (small && a.moved && (kind === "room" || kind === "wall")) { ghost = null; cam.redraw(); return; }   // a stray drag
      if (small) g = make(a.tool, w);                                       // a click places the usual size
      place(g);
      return;
    }
    if (a.moved) commit();
    cam.redraw();
  }

  function resize(item, orig, sides, w) {
    const x2 = orig.x + orig.w, y2 = orig.y + orig.h, min = px(MIN_ROOM);
    if (sides.includes("left")) { item.x = Math.min(snap(w.x, "x", item.id), x2 - min); item.w = x2 - item.x; }
    if (sides.includes("right")) item.w = Math.max(snap(w.x, "x", item.id), orig.x + min) - orig.x;
    if (sides.includes("top")) { item.y = Math.min(snap(w.y, "y", item.id), y2 - min); item.h = y2 - item.y; }
    if (sides.includes("bottom")) item.h = Math.max(snap(w.y, "y", item.id), orig.y + min) - orig.y;
  }
  // Drag one end of a door or window; the other end stays put.
  function widen(item, orig, w) {
    const a = (orig.a * Math.PI) / 180, dir = act.n ? 1 : -1, ux = Math.cos(a) * dir, uy = Math.sin(a) * dir;
    const still = ends(orig)[act.n ? 0 : 1], tol = Plan.tolerance(floor());
    const s = Plan.segments(floor()).find((q) => Plan.along(orig, q, tol) != null);
    let max = Infinity;
    if (s) max = Math.max((s.x1 - still.x) * ux + (s.y1 - still.y) * uy, (s.x2 - still.x) * ux + (s.y2 - still.y) * uy);
    const size = clamp(Math.round(((w.x - still.x) * ux + (w.y - still.y) * uy) / px(FINE)) * px(FINE), Math.min(px(MIN_OPENING), max), max);
    Object.assign(item, { w: size, x: still.x + (ux * size) / 2, y: still.y + (uy * size) / 2 });
  }

  // Openings that belong only to this room or wall move along with it.
  function attached(s) {
    if (s.kind !== "room" && s.kind !== "wall") return [];
    const tol = Plan.tolerance(floor()), segs = Plan.segments(floor());
    return floor().openings.flatMap((o) => {
      const on = segs.filter((q) => Plan.along(o, q, tol) != null);
      if (!on.length || on.some((q) => q.id !== s.id)) return [];
      return [{ o, was: { ...o }, side: on[0].side }];
    });
  }
  function follow(item, orig, list) {
    const line = (i, side) => (side ? Plan.sideOf(i, side) : [i.x1, i.y1, i.x2, i.y2]);
    const slid = !!list[0].side && item.w === orig.w && item.h === orig.h;        // moved, not resized
    list.forEach(({ o, was, side }) => {
      const [ax, ay, bx, by] = line(orig, side), [cx, cy, dx, dy] = line(item, side);
      const l0 = Math.hypot(bx - ax, by - ay), l1 = Math.hypot(dx - cx, dy - cy), ux = (dx - cx) / l1, uy = (dy - cy) / l1;
      let d = Math.hypot(was.x - ax, was.y - ay);
      if (side && !slid) d += (ax - cx) * ux + (ay - cy) * uy;                    // stay where it was in the house
      if (!side) d *= l1 / l0;
      const w = Math.min(was.w, l1);
      d = clamp(d, w / 2, l1 - w / 2);
      let a = (Math.atan2(uy, ux) * 180) / Math.PI;
      if (a <= -90) a += 180; else if (a > 90) a -= 180;
      Object.assign(o, { x: cx + ux * d, y: cy + uy * d, w, a });
    });
  }

  // ---- drag and drop from the panel ----------------------------------------- //
  let carry = null;            // { type, x, y, moved }
  function startCarry(e, type) {
    if (e.button) return;
    e.preventDefault();
    carry = { type, x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
  }
  const overGrid = (e) => {
    const r = $("ed-canvas").getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
    return p.x >= 0 && p.y >= 0 && p.x <= r.width && p.y <= r.height ? p : null;
  };
  window.addEventListener("pointermove", (e) => {
    if (!carry || e.pointerId !== carry.id) return;
    if (!carry.moved && Math.hypot(e.clientX - carry.x, e.clientY - carry.y) < 5) return;
    if (!carry.moved) { carry.moved = true; setTool(null); select(null); document.body.classList.add("is-carrying"); }
    const p = overGrid(e), chip = $("ed-chip");
    guides = [];
    ghost = p ? make(carry.type, cam.toWorld(p)) : null;
    const loose = !p || !ghost.ok;
    if (ghost && !ghost.ok) ghost = null;                // not over a wall yet: the chip shows instead
    chip.hidden = !loose;
    chip.textContent = p ? t("Drop it on a wall") : t(LABEL[carry.type]);
    chip.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`;
    cam.redraw();
  });
  function endCarry(e) {
    if (!carry || e.pointerId !== carry.id) return;
    const { type, moved } = carry, p = overGrid(e);
    carry = null;
    document.body.classList.remove("is-carrying");
    $("ed-chip").hidden = true;
    ghost = null; guides = [];
    if (e.type === "pointercancel") { cam.redraw(); return; }
    if (!moved) return;                                   // a plain click, handled by the button
    if (p) place(make(type, cam.toWorld(p)));
    cam.redraw();
  }
  window.addEventListener("pointerup", endCarry);
  window.addEventListener("pointercancel", endCarry);

  function setTool(type) {
    tool = type;
    ghost = null; guides = [];
    document.querySelectorAll("#ed-tools [data-item]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.item === type));
    if (type) select(null);
    $("ed-canvas").style.cursor = "";
    tip();
    cam.redraw();
  }
  function tip(text) {
    const kind = tool && kindOf(tool);
    const help = { room: "Drag on the grid to draw a room", wall: "Drag on the grid to draw a wall", opening: "Click a wall to place it", device: "Click on the plan to place it" };
    const shown = text || (tool && !isEmpty(floor()) ? t(help[kind]) : "");
    $("ed-tip").textContent = shown;
    $("ed-tip").hidden = !shown;
  }

  // ---- selection and its panel ---------------------------------------------- //
  function select(s) {
    sel = s;
    renderProps();
    cam.redraw();
  }
  // What you see on a wall, which may come from the room next door.
  function shownMaterial(room, side) {
    const [x1, y1, x2, y2] = Plan.sideOf(room, side), mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const run = Plan.runs(floor()).filter((s) => (s.x1 === s.x2) === (x1 === x2)).map((s) => ({ s, d: toSegment(mid, s).d })).sort((a, b) => a.d - b.d)[0];
    return run && run.d <= Plan.tolerance(floor()) ? run.s.m : Plan.wallOf(room, side).m;
  }

  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter(Boolean));
    return n;
  }
  const field = (label, control) => el("label", { className: "field" }, el("span", { textContent: label }), control);
  function textBox(id, value, onInput) {
    const i = el("input", { id, type: "text", value, className: "input", autocomplete: "off", maxLength: 60 });
    i.addEventListener("input", () => { onInput(i.value); cam.redraw(); });
    i.addEventListener("change", commit);
    i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); });
    return i;
  }
  function numberBox(id, value, min, apply) {
    const i = el("input", { id, type: "number", value: show(value), min, step: STEP, className: "input" });
    i.addEventListener("change", () => {
      const n = parseFloat(i.value);
      if (n > 0) { apply(Math.max(min, Math.min(500, n))); commit(); }
      renderProps(); cam.redraw();
    });
    i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); });
    return i;
  }
  function button(text, className, onClick) {
    const b = el("button", { type: "button", className, textContent: text });
    b.addEventListener("click", onClick);
    return b;
  }

  function materialPicker(current, pick) {
    const host = el("div", { className: "materials" });
    host.setAttribute("role", "group");
    host.setAttribute("aria-label", t("Material"));
    Plan.ORDER.forEach((m) => {
      const def = Plan.MATERIALS[m], c = el("canvas", { width: 128, height: 40 });
      const s = 100, f = Plan.blank({ walls: [{ id: "s", x1: -50, y1: 20, x2: 200, y2: 20, m, r: 0 }] });
      Plan.drawWalls(c.getContext("2d"), { x: 0, y: 0, z: 1, w: 128, h: 40, k: 2.3, s }, f, theme);
      const b = el("button", { type: "button", className: "material" }, c, el("strong", { textContent: t(def.label) }), el("span", { textContent: t(def.effect) }));
      b.setAttribute("aria-pressed", current === m);
      b.dataset.material = m;
      b.addEventListener("click", () => { pick(m); commit(); renderProps(); cam.redraw(); });
      host.append(b);
    });
    return host;
  }

  function renderProps() {
    const host = $("ed-props"), item = find(sel);
    host.replaceChildren();
    if (!item) { sel = null; floorProps(host); return; }
    const title = (s) => el("h2", { textContent: s });
    const remove = (s) => button(t(s), "btn btn--quiet-danger", removeSelected);

    if (sel.kind === "room") {
      const apply = (key) => (m) => { const orig = structuredClone(item), fixed = attached(sel); item[key] = px(m); if (fixed.length) follow(item, orig, fixed); };
      const side = sel.side || "all";
      const sides = [["all", "All"], ["top", "Top"], ["right", "Right"], ["bottom", "Bottom"], ["left", "Left"]];
      const seg = el("div", { className: "seg" }, ...sides.map(([v, name]) => {
        const r = el("input", { type: "radio", name: "wall-side", value: v, checked: v === side });
        r.addEventListener("change", () => { select({ ...sel, side: v }); document.querySelector(`#ed-props [name=wall-side][value=${v}]`).focus(); });
        return el("label", {}, r, el("span", { textContent: t(name) }));
      }));
      seg.setAttribute("role", "radiogroup");
      seg.setAttribute("aria-label", t("Walls"));
      const now = side === "all" ? Plan.SIDES.map((s) => shownMaterial(item, s)) : [shownMaterial(item, side)];
      host.append(title(t("Selected room")), field(t("Name"), textBox("prop-name", item.name, (v) => { item.name = v; })),
        el("div", { className: "pair" }, field(t("Width (m)"), numberBox("prop-w", meters(item.w), MIN_ROOM, apply("w"))), field(t("Length (m)"), numberBox("prop-h", meters(item.h), MIN_ROOM, apply("h")))),
        el("h3", { textContent: t("Walls") }), seg,
        materialPicker(now.every((m) => m === now[0]) ? now[0] : null, (m) => {
          const r = nextRank();
          if (side === "all") { item.walls = paintAll(m, r); material = m; } else item.walls = { ...paintAll("drywall", 0), ...item.walls, [side]: { m, r } };
        }),
        remove("Delete room"));
    } else if (sel.kind === "wall") {
      const len = Math.hypot(item.x2 - item.x1, item.y2 - item.y1);
      host.append(title(t("Selected wall")),
        field(t("Length (m)"), numberBox("prop-len", meters(len), FINE, (m) => { const f = px(m) / len; item.x2 = item.x1 + (item.x2 - item.x1) * f; item.y2 = item.y1 + (item.y2 - item.y1) * f; })),
        button(t("Turn 90°"), "btn", () => {
          const orig = structuredClone(item), fixed = attached(sel), cx = grid((item.x1 + item.x2) / 2), cy = grid((item.y1 + item.y2) / 2), dx = (item.x2 - item.x1) / 2, dy = (item.y2 - item.y1) / 2;
          Object.assign(item, { x1: cx + dy, y1: cy - dx, x2: cx - dy, y2: cy + dx });
          if (fixed.length) follow(item, orig, fixed);
          commit(); cam.redraw();
        }),
        el("h3", { textContent: t("Material") }), materialPicker(item.m, (m) => { item.m = m; item.r = nextRank(); material = m; }), remove("Delete wall"));
    } else if (sel.kind === "opening") {
      host.append(title(t({ door: "Selected door", window: "Selected window", passage: "Selected passage" }[item.type])),
        field(t("Width (m)"), numberBox("prop-w", meters(item.w), MIN_OPENING, (m) => Object.assign(item, onWall(item, px(m)) || {}))));
      if (item.type === "door") {
        const flip = (bit) => () => { item.flip ^= bit; commit(); cam.redraw(); };
        host.append(el("div", { className: "pair" }, button(t("Switch hinge"), "btn", flip(1)), button(t("Switch side"), "btn", flip(2))));
      }
      host.append(remove({ door: "Delete door", window: "Delete window", passage: "Delete passage" }[item.type]));
    } else {
      host.append(title(t("Selected device")), field(t("Name"), textBox("prop-name", item.label, (v) => { item.label = v; })), remove("Delete device"));
    }
  }

  // Nothing selected: settings of the floor itself.
  function floorProps(host) {
    const f = floor();
    if (!f) return;
    host.append(el("h2", { textContent: t("This floor") }), field(t("Name"), textBox("prop-name", f.name, (v) => { f.name = v; renderFloors(); })));
    if (f.image) {
      host.append(field(t("Image width in meters"), numberBox("prop-scale", f.image.width / f.scale_px_per_m, 1, (m) => { f.scale_px_per_m = f.image.width / m; })),
        el("p", { className: "muted", textContent: t("Set the real width so new rooms and the grid match the image.") }),
        button(t("Remove image"), "btn", () => { f.image = null; commit(); renderProps(); cam.redraw(); }));
    }
    const from = floors[at - 1] || floors[at + 1];
    if (isEmpty(f) && from && !from.image && from.rooms.length + from.walls.length) {
      host.append(button(t("Copy walls from {floor}", { floor: from.name }), "btn", () => {
        const copy = structuredClone(from);
        Object.assign(f, { rooms: copy.rooms, walls: copy.walls, openings: copy.openings, scale_px_per_m: copy.scale_px_per_m });
        setTool(null); commit(); renderProps(); cam.home(true);
      }));
    }
    if (floors.length > 1) host.append(button(t("Delete this floor"), "btn btn--quiet-danger", deleteFloor));
  }

  // Keep size fields current while dragging.
  function syncNumbers(item) {
    if (!item) return;
    const set = (id, v) => { if ($(id)) $(id).value = show(meters(v)); };
    if (item.w) set("prop-w", item.w);
    if (item.h) set("prop-h", item.h);
    if (item.x2 != null) set("prop-len", Math.hypot(item.x2 - item.x1, item.y2 - item.y1));
  }

  function removeSelected() {
    if (!find(sel)) return;
    const gone = new Set([sel.id, ...attached(sel).map((a) => a.o.id)]);
    ["rooms", "walls", "openings", "devices"].forEach((list) => { floor()[list] = floor()[list].filter((i) => !gone.has(i.id)); });
    select(null);
    commit();
  }

  // ---- floors ---------------------------------------------------------------- //
  function insertFloor(above) {
    const f = floor(), taken = (name) => floors.some((o) => o.name === name);
    let name;
    if (above) { let n = floors.length + 1; do name = t("Floor {n}", { n: n++ }); while (taken(name)); }
    else { let n = 1; do { name = n === 1 ? t("Basement") : t("Basement {n}", { n }); n++; } while (taken(name)); }
    const made = Plan.blank({ id: uid("floor"), name, scale_px_per_m: f.image ? 100 : f.scale_px_per_m });
    at = above ? floors.length : 0;
    floors.splice(at, 0, made);
  }
  function addFloor(above) {
    insertFloor(above);
    sel = null;
    commit();
    setTool("room");
    cam.home(true);
  }
  function goFloor(i) {
    if (i === at) return;
    at = i;
    sel = null;
    setTool(isEmpty(floor()) ? "room" : null);
    refresh();
    cam.home();
  }
  async function deleteFloor() {
    const f = floor(), n = readingsOn(f.id).length;
    if (n || !isEmpty(f)) {
      const ok = await UI.confirm({
        title: t("Delete “{name}”?", { name: f.name }), danger: true, action: t("Delete floor"),
        body: n ? t("This floor has {readings}. They will be deleted when you save.", { readings: I18N.readings(n) }) : t("You can undo this until you save."),
      });
      if (!ok || !isOpen_) return;
    }
    floors.splice(floors.indexOf(f), 1);
    at = clamp(at, 0, floors.length - 1);
    sel = null;
    setTool(null);
    commit();
    cam.home();
  }
  const renderFloors = () => UI.floorStack($("ed-floors"), floors, at, goFloor, addFloor);

  // ---- undo, save ------------------------------------------------------------ //
  function commit() {
    const now = snapshot();
    if (now !== history[step]) { history = history.slice(0, step + 1); history.push(now); step++; }
    refresh();
  }
  function restore(json) {
    const id = floor() && floor().id;
    floors = JSON.parse(json);
    at = Math.max(0, floors.findIndex((f) => f.id === id));
    if (!find(sel)) sel = null;
    refresh();
  }
  function travel(by) {
    if (act || !history[step + by]) return;
    step += by;
    restore(history[step]);
  }
  function refresh() {
    $("ed-undo").disabled = step === 0;
    $("ed-redo").disabled = step >= history.length - 1;
    $("ed-save").disabled = floors.every(isEmpty);
    $("ed-hint").hidden = !isEmpty(floor());
    renderFloors();
    if (!$("ed-props").contains(document.activeElement)) renderProps();
    tip();
    cam.redraw();
  }

  function status(text, isError = true) {
    $("ed-status").textContent = text;
    $("ed-status").style.color = isError ? "" : "var(--ink-2)";
  }
  async function save() {
    $("ed-save").disabled = true;
    status(t("Saving"), false);
    try {
      if (!scan.id) scan = { ...(await hooks.createScan()), points: [] };      // new scans are only created once there is a plan to keep
      const deleted = JSON.parse(original).map((f) => f.id).filter((id) => !floors.some((f) => f.id === id));
      const res = await fetch("/api/floors", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ floors, deleted }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t("The server returned an error ({code}).", { code: res.status }));
      const shown = at;
      close();
      hooks.onSave(data.scan, shown);
    } catch (err) {
      status(t("Not saved. {error}", { error: err.message }));
      $("ed-save").disabled = false;
    }
  }

  // ---- panel buttons, keyboard ----------------------------------------------- //
  // Each button shows the real drawing of what it adds.
  function paintTools() {
    document.querySelectorAll("#ed-tools [data-item]").forEach((b) => {
      const type = b.dataset.item, c = b.querySelector("canvas"), ctx = c.getContext("2d"), v = { x: 0, y: 0, z: 1, w: 88, h: 64, k: 1.6 };
      ctx.clearRect(0, 0, c.width, c.height);
      const wall = (y) => [{ id: "w", x1: -20, y1: y, x2: 108, y2: y, m: "drywall", r: 0 }];
      if (kindOf(type) === "device") Plan.deviceIcon(ctx, type, 44, 32, 25, theme);
      else if (type === "room") Plan.drawWalls(ctx, v, Plan.blank({ rooms: [{ id: "r", x: 16, y: 10, w: 56, h: 44 }] }), theme);
      else if (type === "wall") Plan.drawWalls(ctx, v, Plan.blank({ walls: [{ id: "w", x1: 12, y1: 32, x2: 76, y2: 32, m: "brick", r: 0 }] }), theme);
      else Plan.drawWalls(ctx, v, Plan.blank({ walls: wall(type === "door" ? 52 : 32), openings: [{ id: "o", type, x: 44, y: type === "door" ? 52 : 32, w: 40, a: 0, flip: 0 }] }), theme);
    });
  }
  document.querySelectorAll("#ed-tools [data-item]").forEach((b) => {
    b.addEventListener("pointerdown", (e) => startCarry(e, b.dataset.item));
    b.addEventListener("click", (e) => {
      const r = b.getBoundingClientRect(), inside = !e.detail || (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
      if (inside && !document.body.classList.contains("is-carrying")) setTool(tool === b.dataset.item ? null : b.dataset.item);
    });
  });
  $("ed-undo").addEventListener("click", () => travel(-1));
  $("ed-redo").addEventListener("click", () => travel(1));
  $("ed-cancel").addEventListener("click", requestClose);
  $("ed-save").addEventListener("click", save);
  $("ed-canvas").addEventListener("pointerleave", () => { if (tool && !act && ghost) { ghost = null; cam.redraw(); } });
  document.addEventListener("keydown", (e) => {
    if (!isOpen_ || document.querySelector("dialog[open]") || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
    const key = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey) {
      if (key === "z") { e.preventDefault(); travel(e.shiftKey ? 1 : -1); }
      if (key === "y") { e.preventDefault(); travel(1); }
      return;
    }
    if (act || carry || e.altKey) return;
    if ((key === "delete" || key === "backspace") && sel) { e.preventDefault(); removeSelected(); }
    else if (key === "escape") { if (tool) setTool(null); else select(null); }
    else if (KEYS[key]) { setTool(KEYS[key]); if (hovering) hover(hovering); }
  });

  return { open, close, requestClose, isOpen: () => isOpen_ };
})();
