/* An endless surface you can move and zoom. Used by the map and the plan editor.
   World units are the floor's own pixels; z is CSS pixels per world unit.

   createCamera(canvas, {
     scale()            world units per meter
     fit()              { box: {x,y,w,h}, pad: [top, right, bottom, left], max } to center on
     draw()             repaint (called at most once per frame)
     active()           whether keyboard shortcuts apply
     down/move/up/hover/tap(point, event)   optional; down returns true to take over the drag
     cancel()           a second finger landed: drop what down() started
   }) */

function createCamera(canvas, o) {
  "use strict";

  const MIN = 2, MAX = 700;                 // CSS pixels per meter
  const cam = { x: 0, y: 0, z: 1, auto: true };
  const fingers = new Map();
  let mode = null, start = null, before = null, space = false, frame = 0, glide = 0;

  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const limit = (z) => Math.max(MIN, Math.min(MAX, z * o.scale())) / o.scale();
  const visible = () => canvas.clientWidth > 0 && canvas.clientHeight > 0;

  cam.toWorld = (p) => ({ x: cam.x + p.x / cam.z, y: cam.y + p.y / cam.z });
  cam.toScreen = (x, y) => ({ x: (x - cam.x) * cam.z, y: (y - cam.y) * cam.z });
  cam.redraw = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (visible()) o.draw(); });
  };
  // Size the canvas for the screen and describe what part of the world it shows.
  cam.view = (target = canvas) => {
    const k = window.devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k);
    if (target.width !== w || target.height !== h) { target.width = w; target.height = h; }
    return { x: cam.x, y: cam.y, z: cam.z * k, w, h, k };
  };

  function moved() { cancelAnimationFrame(glide); cam.auto = false; cam.redraw(); }
  function pan(dx, dy) { cam.x -= dx / cam.z; cam.y -= dy / cam.z; moved(); }
  function zoomAt(p, factor) {
    const w = cam.toWorld(p);
    cam.z = limit(cam.z * factor);
    cam.x = w.x - p.x / cam.z; cam.y = w.y - p.y / cam.z;
    moved();
  }
  cam.zoom = (factor) => {
    const p = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }, w = cam.toWorld(p), z = limit(cam.z * factor);
    go({ x: w.x - p.x / z, y: w.y - p.y / z, z });
    cam.auto = false;
  };

  // Center everything.
  cam.home = (animate) => {
    if (!visible()) return;
    const { box, pad: [top, right, bottom, left], max = MAX } = o.fit();
    const aw = Math.max(40, canvas.clientWidth - left - right), ah = Math.max(40, canvas.clientHeight - top - bottom);
    const z = limit(Math.min(aw / box.w, ah / box.h, max / o.scale()));
    const to = { z, x: box.x + box.w / 2 - (left + aw / 2) / z, y: box.y + box.h / 2 - (top + ah / 2) / z };
    if (animate) go(to); else { cancelAnimationFrame(glide); Object.assign(cam, to); cam.redraw(); }
    cam.auto = true;
  };
  // Bring a spot into view if it is outside.
  cam.reveal = (x, y) => {
    const p = cam.toScreen(x, y), [top, right, bottom, left] = o.fit().pad;
    if (p.x >= left && p.y >= top && p.x <= canvas.clientWidth - right && p.y <= canvas.clientHeight - bottom) return;
    go({ z: cam.z, x: x - canvas.clientWidth / 2 / cam.z, y: y - canvas.clientHeight / 2 / cam.z });
    cam.auto = false;
  };
  function go(to) {
    cancelAnimationFrame(glide);
    const still = !Settings.get("motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) { Object.assign(cam, to); cam.redraw(); return; }
    const from = { x: cam.x, y: cam.y, z: cam.z }, mid = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }, t0 = performance.now();
    // Interpolate the center and the zoom so the motion looks straight.
    const c0 = { x: from.x + mid.x / from.z, y: from.y + mid.y / from.z }, c1 = { x: to.x + mid.x / to.z, y: to.y + mid.y / to.z };
    const tick = (now) => {
      const t = Math.min(1, Math.max(0, (now - t0) / 260)), e = 1 - (1 - t) ** 3;
      cam.z = from.z * (to.z / from.z) ** e;
      cam.x = c0.x + (c1.x - c0.x) * e - mid.x / cam.z;
      cam.y = c0.y + (c1.y - c0.y) * e - mid.y / cam.z;
      cam.redraw();
      if (t < 1) glide = requestAnimationFrame(tick);
    };
    glide = requestAnimationFrame(tick);
  }

  // ---- mouse, trackpad, touch ---------------------------------------------- //
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) zoomAt(at(e), Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.01));   // pinch on a trackpad
    else if (Settings.get("wheel") === "zoom") zoomAt(at(e), Math.exp(-Math.max(-120, Math.min(120, dy)) * 0.002));
    else if (e.shiftKey && !dx) pan(-dy, 0);
    else pan(-dx, -dy);
  }, { passive: false });
  // Safari and the Mac app report a trackpad pinch this way instead.
  let pinched = 1;
  canvas.addEventListener("gesturestart", (e) => { e.preventDefault(); pinched = 1; });
  canvas.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    if (!fingers.size) zoomAt(at(e), e.scale / pinched);
    pinched = e.scale;
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button > 1) return;
    if (document.activeElement) document.activeElement.blur();
    const p = at(e);
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, p);
    if (fingers.size === 2) {
      if (mode === "item" && o.cancel) o.cancel();
      mode = "pinch";
      return;
    }
    if (fingers.size > 2) return;
    start = before = p;
    if (e.button === 1 || space) { e.preventDefault(); mode = "pan"; canvas.style.cursor = "grabbing"; }
    else mode = o.down && o.down(p, e) ? "item" : "press";
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = at(e);
    if (!fingers.has(e.pointerId)) { if (space) canvas.style.cursor = "grab"; else if (o.hover) o.hover(p, e); return; }
    if (mode === "pinch") {
      const [a, b] = [...fingers.values()], d0 = Math.hypot(a.x - b.x, a.y - b.y), m0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      fingers.set(e.pointerId, p);
      const [c, d] = [...fingers.values()], m1 = { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 };
      pan(m1.x - m0.x, m1.y - m0.y);
      if (d0 > 0) zoomAt(m1, Math.hypot(c.x - d.x, c.y - d.y) / d0);
      return;
    }
    fingers.set(e.pointerId, p);
    if (mode === "item") { o.move(p, e); return; }
    if (mode === "press" && Math.hypot(p.x - start.x, p.y - start.y) > 4) { mode = "pan"; canvas.style.cursor = "grabbing"; }
    if (mode === "pan") { pan(p.x - before.x, p.y - before.y); before = p; }
  });
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    const p = at(e), was = mode;
    if (fingers.size) return;
    mode = null;
    canvas.style.cursor = "";
    if (e.type === "pointercancel") { if (was === "item" && o.cancel) o.cancel(); return; }
    if (was === "item") o.up(p, e);
    else if (was === "press" && o.tap) o.tap(p, e);
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);

  // ---- keyboard and buttons ------------------------------------------------ //
  const typing = () => /^(INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY)$/.test(document.activeElement.tagName);
  document.addEventListener("keydown", (e) => {
    if (!visible() || !o.active() || document.querySelector("dialog[open]") || typing()) return;
    if (e.code === "Space") { e.preventDefault(); space = true; if (!mode) canvas.style.cursor = "grab"; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") cam.zoom(1.3);
    if (e.key === "-") cam.zoom(1 / 1.3);
    if (e.key === "0") cam.home(true);
  });
  document.addEventListener("keyup", (e) => { if (e.code === "Space") { space = false; if (!mode) canvas.style.cursor = ""; } });
  window.addEventListener("blur", () => { space = false; });
  o.controls.querySelectorAll("[data-cam]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.cam === "home") cam.home(true); else cam.zoom(b.dataset.cam === "in" ? 1.4 : 1 / 1.4);
  }));

  // Keep the plan centered when the window changes, unless the person moved it.
  let size = null;
  new ResizeObserver(() => {
    if (!visible()) return;
    const now = { w: canvas.clientWidth, h: canvas.clientHeight };
    if (cam.auto || !size) cam.home();
    else { cam.x -= (now.w - size.w) / 2 / cam.z; cam.y -= (now.h - size.h) / 2 / cam.z; cam.redraw(); }
    size = now;
  }).observe(canvas);

  return cam;
}
