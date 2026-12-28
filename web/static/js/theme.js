/* Themes. CSS (html[data-theme]) styles the interface; the values here color
   everything drawn on canvas: plans, heat, markers and the plan editor. */

const Theme = (() => {
  "use strict";

  const VIVID = [
    [0.00, [255, 64, 84]], [0.30, [255, 138, 56]], [0.55, [255, 214, 66]], [0.82, [112, 224, 104]], [1.00, [0, 214, 150]],
  ];
  const MUTED = [
    [0.00, [209, 60, 48]], [0.30, [238, 138, 52]], [0.55, [242, 206, 70]], [0.82, [118, 188, 84]], [1.00, [28, 146, 88]],
  ];
  // Orange to blue: readable with red-green color blindness.
  const SAFE = [
    [0.00, [214, 72, 12]], [0.30, [242, 145, 62]], [0.55, [246, 226, 170]], [0.82, [98, 172, 232]], [1.00, [32, 104, 214]],
  ];

  const THEMES = {
    night: {
      name: "Night", dark: true, accent: "#4f8cff", ramp: VIVID, sheet: "#12151f",
      plan: { outside: "#000000", floor: "#0e111a", wall: "#eef1fb" },
      text: "#f4f6fc", soft: "#a3abc0",
      label: "#0b0d13", labelInk: "#ffffff", labelEdge: "rgba(255,255,255,0.3)", ring: "#ffffff", ringEdge: "#0b0d13",
      device: "#f4f6fc", glyph: "#0b0d13", halo: "rgba(11,13,19,0.92)",
      grid: { ground: "#12151f", minor: "#1f2433", major: "#343c52" }, room: "#1b2030",
    },
    light: {
      name: "Light", dark: false, accent: "#1650b8", ramp: MUTED, sheet: "#ffffff",
      plan: { outside: "#eef1f4", floor: "#ffffff", wall: "#2b3946" },
      text: "#17222d", soft: "#52616e",
      label: "#ffffff", labelInk: "#17222d", labelEdge: "rgba(23,34,45,0.35)", ring: "#ffffff", ringEdge: "#2b3946",
      device: "#2b3946", glyph: "#ffffff", halo: "rgba(255,255,255,0.9)",
      grid: { ground: "#eef1f4", minor: "#d5dde3", major: "#b4c0ca" }, room: "#ffffff",
    },
    blueprint: {
      name: "Blueprint", dark: true, accent: "#5fd0e6", ramp: VIVID, sheet: "#0b2230",
      plan: { outside: "#000000", floor: "#04141d", wall: "#7fe0f2" },
      text: "#d4ecf3", soft: "#9cc0cd",
      label: "#061520", labelInk: "#d4ecf3", labelEdge: "rgba(95,208,230,0.5)", ring: "#d4ecf3", ringEdge: "#061520",
      device: "#5fd0e6", glyph: "#061520", halo: "rgba(6,21,32,0.92)",
      grid: { ground: "#0b2230", minor: "#123546", major: "#1f5468" }, room: "#0f3040",
    },
  };

  const get = (id) => THEMES[id] || THEMES.night;
  const current = () => get(Settings.get("theme"));
  const rampFor = (theme) => (Settings.get("palette") === "safe" ? SAFE : theme.ramp);

  function apply() {
    const root = document.documentElement;
    root.dataset.theme = THEMES[Settings.get("theme")] ? Settings.get("theme") : "night";
    root.dataset.motion = Settings.get("motion") ? "on" : "off";
  }
  apply();   // before first paint

  return { THEMES, get, current, rampFor, apply };
})();
