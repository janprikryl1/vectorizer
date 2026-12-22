// The finished result: vector preview, stats, palette and export buttons.

import { el, formatBytes, nf, toast, ui } from "./dom.js";
import { state } from "./state.js";

const EXPORT_BUTTONS = ["btn-svg", "btn-copy", "btn-png"];
const STAT_FIELDS = ["st-size", "st-colors", "st-regions", "st-paths", "st-bytes", "st-ms"];

/** Forgets the current result, so nothing stale can be exported or shown. */
export function clearResult() {
  state.result = null;
  ui.vector.innerHTML = "";
  ui.palette.replaceChildren();
  for (const id of STAT_FIELDS) el(id).textContent = "—";
  updateExportButtons();
}

export function updateExportButtons() {
  for (const id of EXPORT_BUTTONS) el(id).disabled = !state.result;
}

export function showResult(svg, stats) {
  state.result = { svg, stats };
  updateExportButtons();
  ui.vector.innerHTML = svg;
  if (stats.despeckleRaised) {
    toast("Obrázek je hodně členitý – drobné plochy pod " + stats.despeckleUsed + " px byly sloučeny.");
  }

  el("st-size").textContent = stats.outWidth + " × " + stats.outHeight;
  el("st-colors").textContent = String(stats.colors);
  el("st-regions").textContent = nf.format(stats.regions);
  el("st-paths").textContent = String(stats.paths);
  el("st-bytes").textContent = formatBytes(stats.bytes);
  el("st-ms").textContent = nf.format(stats.ms) + " ms";

  ui.palette.replaceChildren(
    ...stats.palette.map((c) => {
      const sw = document.createElement("span");
      sw.className = "swatch";
      sw.style.background = c.hex;
      sw.title = c.hex;
      return sw;
    }),
  );
}
