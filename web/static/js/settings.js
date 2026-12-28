/* User settings: saved in this browser, applied immediately. */

const Settings = (() => {
  "use strict";

  const DEFAULTS = {
    theme: "night", lang: "en", motion: true, startup: "home", logBar: true, logOpen: false,
    metric: "rssi", labels: true, names: true, devices: true, strength: 85, markers: "m",
    palette: "standard", grid: true, wheel: "pan", reach: "all", signalUnit: "dbm", cutFair: -75, cutGood: -67, cutExcellent: -55,
    confirm: true, openAfter: true, sound: true, pings: "10",
    speedOn: false, speedServer: "", speedSeconds: "10", adapter: "",
    band: "auto", aiProvider: "claude", claudeModel: "claude-opus-5-6", deepseekModel: "deepseek-flash",
    exportStyle: "light", exportSize: "1", exportFrame: true,
    lastScan: "",
  };
  const KEY = "hmh.settings";
  const listeners = [];
  let values = { ...DEFAULTS };

  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    if (saved) {
      // Ignore anything that no longer matches a known setting.
      Object.keys(DEFAULTS).forEach((k) => { if (typeof saved[k] === typeof DEFAULTS[k]) values[k] = saved[k]; });
    } else {
      // Carry over the speed test choice from the previous version.
      values.speedOn = localStorage.getItem("hmh.speedOn") === "1";
      values.speedServer = localStorage.getItem("hmh.speedServer") || "";
    }
  } catch { /* storage blocked: settings last until reload */ }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* storage blocked */ }
  }
  function set(key, value) {
    if (values[key] === value) return;
    values[key] = value;
    save();
    listeners.forEach((fn) => fn(key));
  }
  function reset() {
    const keep = values.lastScan;
    values = { ...DEFAULTS, lastScan: keep };
    save();
    listeners.forEach((fn) => fn(null));
  }

  return { get: (key) => values[key], set, reset, onChange: (fn) => listeners.push(fn) };
})();
