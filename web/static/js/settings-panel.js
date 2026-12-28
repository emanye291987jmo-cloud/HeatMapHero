/* The settings drawer. Each option is one line in TABS; controls are built from it. */

const SettingsPanel = (() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const S = Settings;
  let tab = "appearance";
  let info = { adapters: [], data_dir: "", default_interface: "" };
  let providers = null;           // which AI models are connected

  const seconds = (n) => [String(n), t("{n} seconds", { n })];
  const TABS = [
    ["appearance", "Appearance", () => [
      { type: "themes", key: "theme", label: "Theme" },
      { type: "seg", key: "lang", label: "Language", options: [["en", "English"], ["es", "Español"]], raw: true },
      { type: "switch", key: "motion", label: "Animations" },
      { type: "switch", key: "logBar", label: "Log bar", help: "Shows the technical log under the map. Click it to expand." },
      { type: "seg", key: "startup", label: "When the app opens", options: [["home", "Show all scans"], ["last", "Open the last scan"]] },
    ]],
    ["map", "Map", () => [
      { type: "range", key: "strength", label: "Color strength", min: 10, max: 100 },
      { type: "seg", key: "palette", label: "Colors", options: [["standard", "Red to green"], ["safe", "Color-blind safe"]] },
      { type: "seg", key: "reach", label: "Colored area", options: [["all", "Whole plan"], ["near", "Near readings"]], help: "Near readings leaves unmeasured areas blank instead of estimating them." },
      { type: "switch", key: "labels", label: "Values on the map" },
      { type: "switch", key: "grid", label: "Grid", help: "One square is one meter. It gets finer as you zoom in." },
      { type: "seg", key: "wheel", label: "Scrolling", options: [["pan", "Moves the plan"], ["zoom", "Zooms"]], help: "Pinching, or holding Ctrl or ⌘ while scrolling, always zooms." },
      { type: "seg", key: "markers", label: "Marker size", options: [["s", "Small"], ["m", "Medium"], ["l", "Large"]] },
      { type: "switch", key: "names", label: "Room names" },
      { type: "switch", key: "devices", label: "Routers and devices", help: "Room names and devices appear on plans drawn here." },
      { type: "seg", key: "signalUnit", label: "Signal unit", options: [["dbm", "dBm"], ["percent", "Percent"]] },
      { type: "cuts", label: "Signal ratings (dBm)" },
      { type: "select", key: "metric", label: "First view", help: "What the map shows when the app opens.",
        options: [...HeatMap.MAIN_METRICS, ...HeatMap.MORE_METRICS].map((k) => [k, HeatMap.METRICS[k].label]) },
    ]],
    ["measuring", "Measuring", () => [
      { type: "switch", key: "speedOn", label: "Test speed with every reading" },
      ...(S.get("speedOn") ? [
        { type: "text", key: "speedServer", label: "Speed test server", placeholder: "192.168.1.10", help: "Run iperf3 -s on another computer on your network, then enter its address." },
        { type: "select", key: "speedSeconds", label: "Speed test length", options: [seconds(5), seconds(10), seconds(20)], raw: true, help: "Runs twice: once for speed, once for data loss." },
      ] : []),
      { type: "select", key: "pings", label: "Latency test", options: [["5", "Quick (5 pings)"], ["10", "Normal (10 pings)"], ["20", "Thorough (20 pings)"]] },
      { type: "switch", key: "confirm", label: "Ask before measuring", help: "When off, one click on the plan starts measuring." },
      { type: "switch", key: "openAfter", label: "Open each new reading" },
      { type: "switch", key: "sound", label: "Sound when finished", help: "Helps when you are not looking at the screen." },
      { type: "select", key: "adapter", label: "WiFi adapter", options: info.adapters.map((a) => [a, a]), raw: true, value: adapter() },
    ]],
    ["optimize", "Optimize", () => [
      { type: "select", key: "band", label: "WiFi band to plan for", options: [["auto", "The one your readings use"], ["2.4", "2.4 GHz"], ["5", "5 GHz"], ["6", "6 GHz"]], help: "Higher bands are faster but lose more signal through walls." },
      { type: "ai", provider: "claude", key: "claudeModel", label: "Claude", names: { "claude-opus-5-6": "Claude Opus 5.6", "claude-sonnet-5-6": "Claude Sonnet 5.6", "claude-haiku-5-5": "Claude Haiku 5.5" },
        help: "Create a key at platform.claude.com, or sign in from the terminal with: ant auth login" },
      { type: "ai", provider: "deepseek", key: "deepseekModel", label: "DeepSeek", names: { "deepseek-flash": "DeepSeek Flash", "deepseek-v4-pro": "DeepSeek V4 Pro" },
        help: "Create a key at platform.deepseek.com" },
    ]],
    ["data", "Export and data", () => [
      { type: "seg", key: "exportStyle", label: "Image style", options: [["light", "Light, good for printing"], ["theme", "Same as my theme"]] },
      { type: "seg", key: "exportSize", label: "Image size", options: [["1", "Standard"], ["2", "Double"]] },
      { type: "switch", key: "exportFrame", label: "Title and scale" },
      { type: "path", label: "Scan files", value: info.data_dir },
      { type: "reset" },
    ]],
  ];

  // The saved adapter if it still exists, otherwise the one the system uses.
  function adapter() {
    return [S.get("adapter"), info.default_interface].find((a) => info.adapters.includes(a)) || info.adapters[0] || "";
  }

  function el(tag, props = {}, ...children) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...children.filter(Boolean));
    return n;
  }

  let ids = 0;
  function build(o) {
    const id = `opt-${o.key || o.type}-${ids++}`;
    const text = (s) => (o.raw ? s : t(s));
    const label = (value) => el("label", { className: "opt__label", htmlFor: id, textContent: t(o.label) }, value);
    const help = o.help && el("p", { className: "opt__help", textContent: t(o.help) });
    const wrap = (...kids) => el("div", { className: "opt" }, ...kids);
    const group = (cls, name, kids) => {
      const g = el("div", { className: cls }, ...kids);
      g.setAttribute("role", "radiogroup");
      g.setAttribute("aria-label", t(name));
      return g;
    };
    const radio = (value) => {
      const r = el("input", { type: "radio", name: id, value, checked: S.get(o.key) === value });
      r.addEventListener("change", () => S.set(o.key, value));
      return r;
    };

    if (o.type === "switch") {
      const input = el("input", { type: "checkbox", id, checked: S.get(o.key) });
      input.setAttribute("role", "switch");
      input.addEventListener("change", () => S.set(o.key, input.checked));
      const row = wrap(label(), el("span", { className: "switch" }, input), help);
      row.classList.add("opt--inline");
      return row;
    }
    if (o.type === "seg") {
      return wrap(el("span", { className: "opt__label", textContent: t(o.label) }),
        group("seg", o.label, o.options.map(([v, name]) => el("label", {}, radio(v), el("span", { textContent: text(name) })))), help);
    }
    if (o.type === "themes") {
      return wrap(el("span", { className: "opt__label", textContent: t(o.label) }),
        group("themes", o.label, Object.entries(Theme.THEMES).map(([v, th]) => el("label", {}, radio(v), themeCard(th), t(th.name)))));
    }
    if (o.type === "range") {
      const out = el("span", { className: "opt__value", textContent: ` ${S.get(o.key)}%` });
      const input = el("input", { type: "range", id, min: o.min, max: o.max, value: S.get(o.key) });
      input.addEventListener("input", () => { out.textContent = ` ${input.value}%`; S.set(o.key, Number(input.value)); });
      return wrap(label(out), input);
    }
    if (o.type === "select") {
      const input = el("select", { className: "input", id }, ...o.options.map(([v, name]) => el("option", { value: v, textContent: text(name) })));
      input.value = o.value || S.get(o.key);
      input.addEventListener("change", () => S.set(o.key, input.value));
      return wrap(label(), input, help);
    }
    if (o.type === "text") {
      const input = el("input", { type: "text", className: "input", id, value: S.get(o.key), placeholder: o.placeholder, autocomplete: "off", spellcheck: false });
      input.addEventListener("input", () => S.set(o.key, input.value.trim()));
      return wrap(label(), input, help);
    }
    if (o.type === "cuts") {
      const keys = [["cutFair", "Fair from"], ["cutGood", "Good from"], ["cutExcellent", "Excellent from"]];
      const note = el("p", { className: "opt__help", textContent: t("Use values between −100 and −20, each higher than the last.") });
      const inputs = keys.map(([key]) => el("input", { type: "number", className: "input", min: -100, max: -20, value: S.get(key) }));
      const check = () => {
        const v = inputs.map((i) => Number(i.value));
        const ok = v.every((n) => Number.isInteger(n) && n >= -100 && n <= -20) && v[0] < v[1] && v[1] < v[2];
        note.classList.toggle("is-error", !ok);
        if (ok) keys.forEach(([key], i) => S.set(key, v[i]));
      };
      inputs.forEach((i) => i.addEventListener("change", check));
      return wrap(el("span", { className: "opt__label", textContent: t(o.label) }),
        el("div", { className: "trio" }, ...inputs.map((i, n) => el("label", { className: "field" }, el("span", { textContent: t(keys[n][1]) }), i))), note);
    }
    if (o.type === "ai") return aiCard(o, id);
    if (o.type === "path") return wrap(el("span", { className: "opt__label", textContent: t(o.label) }), el("p", { className: "opt__path", textContent: o.value }));

    const reset = el("button", { type: "button", className: "btn btn--quiet-danger", textContent: t("Reset all settings") });
    reset.addEventListener("click", async () => {
      if (await UI.confirm({ title: t("Reset all settings?"), body: t("Your scans are not affected."), action: t("Reset settings") })) S.reset();
    });
    return wrap(reset);
  }

  // Connect one AI provider. The key goes to the local server and never comes back.
  function aiCard(o, id) {
    const have = providers && providers[o.provider], source = have && have.source;
    const status = el("p", { className: "opt__help", textContent: t(!providers ? "Checking" : source === "saved" ? "Connected with your key" : source ? "Connected from this computer" : "Not connected") });
    const wrap = el("div", { className: "opt" }, el("span", { className: "opt__label", textContent: o.label }), status);
    status.setAttribute("role", "status");
    const send = async (key, button) => {
      button.disabled = true;
      status.textContent = t("Checking");
      try {
        const res = await fetch("/api/ai/key", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: o.provider, key }) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        providers = data.providers;
        Layouts.setProviders(providers);
        render();
      } catch (err) {
        status.textContent = t(err.message);
        status.classList.add("is-error");
        button.disabled = false;
      }
    };
    if (source) {
      const model = el("select", { className: "input", id }, ...have.models.map((m) => el("option", { value: m, textContent: o.names[m] || m })));
      model.setAttribute("aria-label", t("Model"));
      model.value = have.models.includes(S.get(o.key)) ? S.get(o.key) : have.models[0];
      model.addEventListener("change", () => S.set(o.key, model.value));
      wrap.append(model);
    }
    if (source === "saved") {
      const remove = el("button", { type: "button", className: "btn btn--quiet-danger", textContent: t("Remove key") });
      remove.addEventListener("click", () => send("", remove));
      wrap.append(remove);
    } else if (providers && !source) {
      const input = el("input", { type: "password", className: "input", placeholder: t("API key"), autocomplete: "off", spellcheck: false });
      input.setAttribute("aria-label", `${t("API key")}, ${o.label}`);
      const connect = el("button", { type: "submit", className: "btn", textContent: t("Connect") });
      const form = el("form", { className: "keyrow" }, input, connect);
      form.addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) send(input.value.trim(), connect); else input.focus(); });
      wrap.append(form, el("p", { className: "opt__help", textContent: t(o.help) }));
    }
    return wrap;
  }
  async function loadProviders() {
    try { providers = (await (await fetch("/api/ai")).json()).providers; } catch { return; }
    if ($("settings").open && tab === "optimize") render();
  }

  // A tiny map drawn with the theme's real colors.
  function themeCard(theme) {
    const c = el("canvas", { width: 240, height: 180 }), ctx = c.getContext("2d");
    const side = (m) => ({ m, r: 1 }), floor = Plan.blank({
      scale_px_per_m: 34, rooms: [{ id: "a", x: 30, y: 30, w: 105, h: 70 }, { id: "b", x: 135, y: 30, w: 75, h: 120 }, { id: "c", x: 30, y: 100, w: 105, h: 50, walls: { bottom: side("brick") } }],
    });
    const points = [[70, 60, -42], [180, 130, -80], [60, 135, -66]].map(([x, y, rssi]) => ({ x, y, source: "", metrics: { rssi } }));
    MapView.paint(ctx, { x: 0, y: 0, z: 1, w: 240, h: 180, k: 1 }, floor, points, { theme, metric: "rssi", strength: 0.8, reach: "all", grid: true });
    return c;
  }

  function render() {
    $("settings-tabs").replaceChildren(...TABS.map(([id, name]) => {
      const b = el("button", { type: "button", textContent: t(name) });
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", id === tab);
      b.addEventListener("click", () => open(id));
      return b;
    }));
    $("settings-body").replaceChildren(...TABS.find(([id]) => id === tab)[2]().map(build));
  }

  function open(which) {
    if (which) tab = which;
    render();
    if (!$("settings").open) $("settings").showModal();
    if (tab === "optimize") loadProviders();
    $("settings-body").scrollTop = 0;
  }

  $("settings-close").addEventListener("click", () => $("settings").close());
  $("settings").addEventListener("click", (e) => { if (e.target === $("settings")) $("settings").close(); });   // backdrop
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-settings]");
    if (b) open(b.dataset.settings);
  });
  S.onChange((key) => {
    // Rebuild only when the panel's own content changes.
    if ($("settings").open && (key === null || key === "lang" || key === "speedOn" || key === "palette")) render();
  });

  return { open, adapter, setInfo: (data) => { info = data; if ($("settings").open) render(); } };
})();
