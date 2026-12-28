/* ============================================================================
   How WiFi spreads through a plan, and where the equipment should go.

   Signal = strength at 1 meter - distance - every wall, door, window and floor
   on the way. Readings taken in the same place correct the result, because real
   routers and real walls differ from the typical values used here.

   Everything in this file is in meters. A spot is { x, y, f } with f the index
   of the floor; a device adds { id, type, wired, locked }.
   ========================================================================== */

const Radio = (() => {
  "use strict";

  // Typical loss in dB by band, for one crossing.
  const LOSS = {
    drywall: [3, 4, 5], wood: [4, 6, 7], glass: [3, 6, 7], brick: [6, 10, 12], block: [8, 14, 17],
    concrete: [12, 20, 24], metal: [20, 28, 32], door: [3, 5, 6], window: [3, 6, 7], slab: [14, 20, 24],
  };
  const BANDS = { "2.4": { i: 0, at1m: -30 }, "5": { i: 1, at1m: -35 }, "6": { i: 2, at1m: -36 } };
  const STOREY = 2.8;                          // meters between floors
  const EXTENDS = { mesh: 2, repeater: 6 };    // dB of usable signal lost by relaying over WiFi
  const LINK_GAIN = 4;                         // relays have better antennas than a laptop
  const emits = (d) => d.type !== "modem";

  // ---- the place ------------------------------------------------------------ //
  // floors: plan floors. points: readings and other spots that must count as inside, per floor index.
  function site(floors, band, inside = []) {
    const list = floors.map((floor, f) => {
      const walls = Plan.barriers(floor), k = 1 / floor.scale_px_per_m;
      const lines = new Float64Array(walls.length * 4);
      walls.forEach((w, i) => lines.set([w.x1, w.y1, w.x2 - w.x1, w.y2 - w.y1], i * 4));
      const loss = [0, 1, 2].map((i) => Float64Array.from(walls, (w) => LOSS[w.m][i]));
      return { walls, lines, loss, areas: areasOf(floor, k, inside.filter((p) => p.f === f)) };
    });
    // Without walls the distance has to stand in for them.
    const walled = list.some((l) => l.walls.length);
    return { floors: list, band: BANDS[band] ? band : "5", exponent: walled ? 2.2 : 3, walled, offset: 0, slope: 0 };
  }

  // Rectangles that count as living space.
  function areasOf(floor, k, inside) {
    const rooms = floor.rooms.map((r) => ({ x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }));
    const covered = (p) => rooms.some((r) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h);
    if (rooms.length && (!floor.image || inside.every(covered))) return rooms;
    const xs = inside.map((p) => p.x), ys = inside.map((p) => p.y);
    rooms.forEach((r) => { xs.push(r.x, r.x + r.w); ys.push(r.y, r.y + r.h); });
    floor.walls.forEach((w) => { xs.push(w.x1 * k, w.x2 * k); ys.push(w.y1 * k, w.y2 * k); });
    const image = floor.image && { x: 0, y: 0, w: floor.image.width * k, h: floor.image.height * k };
    if (image && xs.length < 3) return [image];
    if (!xs.length) return [];
    let x = Math.min(...xs) - 1, y = Math.min(...ys) - 1, x2 = Math.max(...xs) + 1, y2 = Math.max(...ys) + 1;
    if (image) { x = Math.max(0, x); y = Math.max(0, y); x2 = Math.min(image.w, x2); y2 = Math.min(image.h, y2); }
    return x2 > x && y2 > y ? [{ x, y, w: x2 - x, h: y2 - y }] : [];
  }
  const isInside = (s, p) => s.floors[p.f].areas.some((r) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h);

  // Evenly spaced spots over the living space, about `count` in total.
  function spread(s, count, finest, edge) {
    const area = s.floors.reduce((sum, l) => sum + l.areas.reduce((a, r) => a + r.w * r.h, 0), 0);
    const step = Math.max(finest, Math.sqrt(area / count)), out = [], seen = new Set();
    s.floors.forEach((l, f) => l.areas.forEach((r) => {
      const nx = Math.max(1, Math.round((r.w - edge * 2) / step)), ny = Math.max(1, Math.round((r.h - edge * 2) / step));
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        const p = { x: r.x + edge + ((i + 0.5) * (r.w - edge * 2)) / nx, y: r.y + edge + ((j + 0.5) * (r.h - edge * 2)) / ny, f };
        const key = `${f}:${Math.round(p.x / step * 2)}:${Math.round(p.y / step * 2)}`;      // rooms may overlap
        if (!seen.has(key)) { seen.add(key); out.push(p); }
      }
    }));
    return { spots: out, step };
  }

  // ---- signal --------------------------------------------------------------- //
  function through(l, bandIndex, ax, ay, bx, by) {
    const { lines } = l, loss = l.loss[bandIndex], dx = bx - ax, dy = by - ay;
    let sum = 0;
    for (let i = 0, n = 0; n < loss.length; i += 4, n++) {
      const ex = lines[i + 2], ey = lines[i + 3], den = dx * ey - dy * ex;
      if (den > -1e-9 && den < 1e-9) continue;
      const qx = lines[i] - ax, qy = lines[i + 1] - ay, a = (qx * ey - qy * ex) / den, b = (qx * dy - qy * dx) / den;
      if (a > 0 && a < 1 && b >= 0 && b < 1) sum += loss[n];
    }
    return sum;
  }
  const far = (a, b) => 10 * Math.log10(Math.max(1, Math.hypot(a.x - b.x, a.y - b.y, (a.f - b.f) * STOREY)));
  function signal(s, a, b, band = s.band) {
    const { i, at1m } = BANDS[band], levels = Math.abs(a.f - b.f);
    const walls = levels
      ? (through(s.floors[a.f], i, a.x, a.y, b.x, b.y) + through(s.floors[b.f], i, a.x, a.y, b.x, b.y)) / 2 + levels * LOSS.slab[i]
      : through(s.floors[a.f], i, a.x, a.y, b.x, b.y);
    return at1m + s.offset - (s.exponent + s.slope) * far(a, b) - Math.min(70, walls);
  }
  function strongest(s, devices, p, band) {
    let best = -120;
    devices.forEach((d) => { if (emits(d)) best = Math.max(best, signal(s, d, p, band)); });
    return best;
  }

  // Fit the overall level and how fast it drops to real readings.
  // samples: [{ x, y, f, band, rssi, devices }]. Few readings only nudge the typical values.
  function calibrate(s, samples) {
    const rows = samples.map((p) => {
      let best = null;
      p.devices.filter(emits).forEach((d) => { const v = signal(s, d, p, p.band); if (!best || v > best.v) best = { v, d }; });
      return best && { e: p.rssi - best.v, u: -far(best.d, p) };
    }).filter(Boolean);
    const solve = (list) => {
      let n = 0.6, su = 0, suu = 60, se = 0, sue = 0;                 // starting weights pull towards no change
      list.forEach(({ e, u }) => { n++; su += u; suu += u * u; se += e; sue += u * e; });
      const det = n * suu - su * su;
      return { offset: (suu * se - su * sue) / det, slope: (n * sue - su * se) / det };
    };
    const limit = (r) => ({ offset: Math.max(-25, Math.min(25, r.offset)), slope: Math.max(-0.8, Math.min(2, r.slope)) });
    if (!rows.length) return { count: 0, error: null };
    Object.assign(s, limit(solve(rows)));
    // How far off it is on readings it has not seen.
    let error = null;
    if (rows.length >= 4) {
      const off = rows.map((r, i) => { const m = limit(solve(rows.filter((_, n) => n !== i))); return Math.abs(r.e - m.offset - m.slope * r.u); });
      error = off.reduce((a, b) => a + b, 0) / off.length;
    }
    return { count: rows.length, error };
  }

  // ---- scoring -------------------------------------------------------------- //
  // A relay is never better than its own link back to the router.
  function limits(s, devices, link = (a, b) => signal(s, a, b)) {
    const on = devices.map(emits), roots = devices.map((d, i) => on[i] && (d.type === "router" || d.wired));
    const cap = devices.map((d, i) => (roots[i] ? Infinity : -Infinity));
    if (!roots.some(Boolean)) return devices.map((d, i) => (on[i] ? Infinity : -Infinity));
    for (let round = 0; round < devices.length; round++) devices.forEach((d, i) => {
      if (!on[i] || roots[i]) return;
      devices.forEach((up, j) => {
        if (j === i || !on[j] || (up.type === "repeater" && !roots[j])) return;
        cap[i] = Math.max(cap[i], Math.min(cap[j], link(devices[j], devices[i], j, i) + LINK_GAIN - EXTENDS[d.type]));
      });
    });
    return cap;
  }

  // places: [{ x, y, f, weight }]. quality(dBm) -> 0..1.
  function judge(s, { places = [], quality, count = 420 }) {
    const { spots } = spread(s, count, 0.4, 0), all = [...spots, ...places], n = spots.length;
    const table = Float64Array.from({ length: 241 }, (_, i) => { const q = quality(-120 + i / 2); return 1 - (1 - q) ** 2; });      // weak spots cost more
    const value = (v) => table[Math.max(0, Math.min(240, Math.round((v + 120) * 2)))];
    const weights = places.reduce((sum, p) => sum + p.weight, 0);
    const row = (d) => { const r = new Float64Array(all.length); for (let j = 0; j < r.length; j++) r[j] = signal(s, d, all[j]); return r; };

    function points(rows, caps) {
      let area = 0, sum = 0, low = 1;
      for (let j = 0; j < all.length; j++) {
        let best = -120;
        for (let i = 0; i < rows.length; i++) { const r = rows[i]; if (r) { const v = r[j] < caps[i] ? r[j] : caps[i]; if (v > best) best = v; } }
        const u = value(best);
        if (j < n) area += u; else { const w = places[j - n].weight; sum += u * w; if (u < low) low = u; }
      }
      area = n ? area / n : 0;
      if (!places.length) return area;
      const mine = 0.6 * (sum / weights) + 0.4 * low;
      return n ? 0.4 * area + 0.6 * mine : mine;
    }
    function report(devices) {
      const rows = devices.map((d) => (emits(d) ? row(d) : null)), caps = limits(s, devices);
      const best = all.map((_, j) => rows.reduce((m, r) => (r && r[j] > m ? r[j] : m), -120)), home = best.slice(0, n);
      return {
        score: Math.round(points(rows, caps) * 100),
        average: home.length ? home.reduce((a, b) => a + b, 0) / home.length : null,
        good: home.length ? home.filter((v) => quality(v) >= 0.55 - 1e-9).length / home.length : null,
        places: best.slice(n),
        weak: devices.map((d, i) => emits(d) && isFinite(caps[i]) && quality(caps[i]) < 0.3 ? d.id : null).filter(Boolean),
      };
    }
    return { points, row, report, spots };
  }

  // ---- finding better places ------------------------------------------------- //
  // Moves every device that is not locked. Tries all spots for one device at a time
  // until nothing improves, from several starting layouts, then fine-tunes.
  function optimize(s, devices, options) {
    const judgeIt = judge(s, options), { spots, step } = spread(s, 320, 0.3, 0.3);
    const free = devices.map((d, i) => i).filter((i) => emits(devices[i]) && !devices[i].locked);
    if (!free.length || !spots.length) return null;
    const pool = [...spots, ...devices.map(({ x, y, f }) => ({ x, y, f }))], own = (i) => spots.length + i;
    const rows = pool.map((p) => judgeIt.row(p));
    const links = new Map(), link = (at) => (a, b, j, i) => {
      const key = at[j] * pool.length + at[i];
      if (!links.has(key)) links.set(key, signal(s, pool[at[j]], pool[at[i]]));
      return links.get(key);
    };
    const trip = (d, p) => Math.hypot(d.x - p.x, d.y - p.y) + (d.f === p.f ? 0 : 4);
    const cost = (list) => devices.reduce((sum, d, i) => sum + trip(d, list[i]), 0) * 0.0015;        // do not move things for nothing
    const allowed = (i, p) => devices[i].type !== "router" || p.f === devices[i].f;
    const total = (at) => judgeIt.points(devices.map((d, i) => (emits(d) ? rows[at[i]] : null)), limits(s, devices, link(at))) - cost(at.map((n) => pool[n]));

    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;       // same input, same answer
    let best = null;
    const starts = free.length === 1 ? 1 : 10;
    for (let run = 0; run < starts; run++) {
      const at = devices.map((d, i) => own(i));
      if (run) free.forEach((i) => { let n; do n = Math.floor(random() * spots.length); while (!allowed(i, pool[n]) && random() > 0.001); if (allowed(i, pool[n])) at[i] = n; });
      let now = total(at);
      for (let round = 0, better = true; better && round < 8; round++) {
        better = false;
        free.forEach((i) => {
          let pick = at[i];
          for (let n = 0; n < pool.length; n++) {
            if (n === pick || !allowed(i, pool[n])) continue;
            const was = at[i];
            at[i] = n;
            const v = total(at);
            if (v > now + 1e-6) { now = v; pick = n; better = true; }
            at[i] = was;
          }
          at[i] = pick;
        });
      }
      if (!best || now > best.value) best = { value: now, at: [...at] };
    }

    // Fine-tune around the winner.
    const placed = devices.map((d, i) => ({ ...d, ...pool[best.at[i]] }));
    const fine = placed.map((d) => (emits(d) ? judgeIt.row(d) : null));
    const measure = () => judgeIt.points(fine, limits(s, placed)) - cost(placed);
    let value = measure();
    for (let size = step / 2; size > 0.08; size /= 2) free.forEach((i) => {
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
        const was = { ...placed[i] }, row = fine[i], next = { x: was.x + dx * size, y: was.y + dy * size, f: was.f };
        if (!isInside(s, next)) return;
        Object.assign(placed[i], next);
        fine[i] = judgeIt.row(placed[i]);
        const v = measure();
        if (v > value + 1e-6) value = v; else { Object.assign(placed[i], was); fine[i] = row; }
      });
    });

    // Identical devices may trade places if that means less moving.
    free.forEach((i) => free.forEach((j) => {
      const a = devices[i], b = devices[j];
      if (i >= j || a.type !== b.type || !!a.wired !== !!b.wired || a.type === "router") return;
      if (trip(a, placed[j]) + trip(b, placed[i]) + 0.01 < trip(a, placed[i]) + trip(b, placed[j])) {
        const { x, y, f } = placed[i];
        Object.assign(placed[i], { x: placed[j].x, y: placed[j].y, f: placed[j].f });
        Object.assign(placed[j], { x, y, f });
      }
    }));
    return placed.map((d) => ({ ...d, x: Math.round(d.x * 20) / 20, y: Math.round(d.y * 20) / 20 }));
  }

  return { LOSS, BANDS, emits, site, signal, strongest, calibrate, limits, judge, optimize, isInside };
})();
