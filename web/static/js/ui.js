/* Small shared UI helpers: confirmation dialog, toast messages, menus. */

const UI = (() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // Ask before a destructive or lossy action. Resolves true only on confirm.
  function confirm({ title, body, action, danger = false }) {
    const dlg = $("confirm");
    $("confirm-title").textContent = title;
    $("confirm-body").textContent = body;
    const ok = $("confirm-ok");
    ok.textContent = action;
    ok.className = danger ? "btn btn--danger" : "btn btn--primary";
    dlg.returnValue = "";
    dlg.showModal();
    return new Promise((resolve) => {
      dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true });
    });
  }

  let toastTimer;
  function toast(text, { error = false, action = null, onAction = null } = {}) {
    const box = $("toast");
    $("toast-text").textContent = text;
    box.classList.toggle("is-error", error);
    const btn = $("toast-action");
    btn.hidden = !action;
    btn.textContent = action || "";
    btn.onclick = () => { hideToast(); if (onAction) onAction(); };
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, error ? 9000 : 4500);
  }
  function hideToast() { $("toast").hidden = true; }

  // Two short tones: rising when a reading is saved, falling when it failed.
  function chime(good) {
    if (!Settings.get("sound")) return;
    try {
      const audio = new AudioContext();
      (good ? [660, 990] : [440, 294]).forEach((hz, i) => {
        const osc = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime + i * 0.14;
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
        osc.connect(gain).connect(audio.destination);
        osc.start(at); osc.stop(at + 0.24);
      });
      setTimeout(() => audio.close(), 800);
    } catch { /* no audio device */ }
  }

  // <details class="menu"> closes on outside click, Escape, or choosing an item.
  document.addEventListener("click", (e) => {
    document.querySelectorAll("details.menu[open]").forEach((m) => {
      if (!m.contains(e.target) || e.target.closest("[data-closes]")) m.open = false;
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    document.querySelectorAll("details.menu[open]").forEach((m) => {
      m.open = false;
      m.querySelector("summary").focus();
      e.stopImmediatePropagation();
    });
  });

    // Space the floating controls take around a map, set in CSS as its padding.
  function padding(el) {
    const s = getComputedStyle(el);
    return ["Top", "Right", "Bottom", "Left"].map((d) => parseFloat(s[`padding${d}`]));
  }

  // Floors stacked like the building: highest first. add(above) is optional.
  function floorStack(host, floors, current, pick, add) {
    const button = (text, label, onClick) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = text;
      if (label) { b.setAttribute("aria-label", label); b.title = label; b.className = "floors__add"; }
      b.addEventListener("click", onClick);
      return b;
    };
    const list = floors.map((f, i) => {
      const b = button(f.name || "\u00a0", "", () => pick(i));
      b.setAttribute("aria-pressed", i === current);
      return b;
    }).reverse();
    if (add) { list.unshift(button("+", t("Add a floor above"), () => add(true))); list.push(button("+", t("Add a floor below"), () => add(false))); }
    host.hidden = !add && floors.length < 2;
    host.replaceChildren(...list);
  }

  return { confirm, toast, hideToast, chime, padding, floorStack };
})();
