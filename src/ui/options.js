// Settings panel: presets, the mode switch, sliders and checkboxes.

import { el, ui } from "./dom.js";
import { state } from "./state.js";

const PRESETS = {
  photo:   { mode: "color", colors: 24, detail: 55, smooth: 85, despeckle: 14, denoise: 1 },
  artwork: { mode: "color", colors: 16, detail: 45, smooth: 75, despeckle: 8, denoise: 1 },
  logo:    { mode: "color", colors: 8, detail: 35, smooth: 62, despeckle: 24, denoise: 0 },
  sketch:  { mode: "mono", colors: 2, detail: 50, smooth: 70, despeckle: 10, denoise: 1 },
  // Small letters and diacritics are only a few px in area, so despeckle has
  // to stay low; a few spare colors keep colored handwriting.
  document: { mode: "color", colors: 6, detail: 60, smooth: 60, despeckle: 3, denoise: 1 },
};

export function syncOutputs() {
  el("out-colors").value = ui.colors.value;
  el("out-detail").value = ui.detail.value;
  el("out-smooth").value = ui.smooth.value;
  el("out-despeckle").value = ui.despeckle.value;
  el("out-denoise").value = ui.denoise.value;
  ui.fieldColors.hidden = state.mode === "mono";
  ui.fieldColors.querySelector(".field-label").firstChild.nodeValue =
    state.mode === "gray" ? "Počet odstínů " : "Počet barev ";
}

/** Current controls translated to pipeline options. */
export function readOptions() {
  return {
    mode: state.mode,
    maxColors: Number(ui.colors.value),
    detail: Number(ui.detail.value) / 100,
    smoothing: Number(ui.smooth.value) / 100,
    despeckle: Number(ui.despeckle.value),
    denoise: Number(ui.denoise.value),
    keepTransparency: ui.alpha.checked,
    seamFix: ui.seam.checked,
    subpixel: ui.subpixel.checked,
  };
}

/** Writes a preset into the controls and selects it in the dropdown. */
export function selectPreset(name) {
  applyPreset(name);
  ui.preset.value = name;
}

function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  state.silent = true;
  state.mode = p.mode;
  ui.colors.value = p.colors;
  ui.detail.value = p.detail;
  ui.smooth.value = p.smooth;
  ui.despeckle.value = p.despeckle;
  ui.denoise.value = p.denoise;
  document.querySelectorAll("[data-mode]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.mode === p.mode);
  });
  syncOutputs();
  state.silent = false;
}

function markCustom() {
  if (!state.silent) ui.preset.value = "custom";
}

/**
 * Wires the settings controls. `onChange(delay)` is called whenever the
 * options change, with how long to wait before recomputing.
 */
export function bindOptions(onChange) {
  ui.preset.addEventListener("change", () => {
    if (ui.preset.value === "custom") return;
    applyPreset(ui.preset.value);
    onChange(0);
  });

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mode = btn.dataset.mode;
      document.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("is-active", b === btn));
      if (state.mode === "mono") ui.colors.value = "2";
      syncOutputs();
      markCustom();
      onChange(0);
    });
  });

  for (const input of [ui.colors, ui.detail, ui.smooth, ui.despeckle, ui.denoise]) {
    input.addEventListener("input", () => {
      syncOutputs();
      markCustom();
      onChange(260);
    });
  }
  for (const input of [ui.alpha, ui.seam, ui.subpixel]) {
    input.addEventListener("change", () => {
      markCustom();
      onChange(0);
    });
  }
}
