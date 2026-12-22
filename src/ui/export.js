// Export actions: save SVG, copy SVG code, render PNG.

import { el, toast } from "./dom.js";
import { state } from "./state.js";

// Conservative canvas limits that hold across browsers (Safari caps the area
// at 16.7 Mpx, Chrome and Firefox cap each side at 16-32k px).
const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 16_777_216;

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function saveSvg() {
  if (!state.result) return;
  download(new Blob([state.result.svg], { type: "image/svg+xml" }), state.source.name + ".svg");
}

async function copySvg() {
  if (!state.result) return;
  try {
    await navigator.clipboard.writeText(state.result.svg);
    toast("SVG zkopírováno do schránky.");
  } catch {
    toast("Schránka není dostupná.");
  }
}

async function savePng(requested = 2) {
  if (!state.result) return;
  // Snapshot now: a new image may be loaded while the PNG renders.
  const { svg, stats } = state.result;
  const name = state.source.name;
  const { outWidth, outHeight } = stats;
  const multiplier = Math.min(
    requested,
    MAX_CANVAS_SIDE / Math.max(outWidth, outHeight),
    Math.sqrt(MAX_CANVAS_AREA / (outWidth * outHeight)),
  );
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise((ok, fail) => {
      img.onload = ok;
      img.onerror = () => fail(new Error("render"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(outWidth * multiplier));
    canvas.height = Math.max(1, Math.floor(outHeight * multiplier));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise((ok) => canvas.toBlob(ok, "image/png"));
    if (!png) throw new Error("encode");
    const label = multiplier === requested ? requested + "x" : canvas.width + "x" + canvas.height;
    download(png, name + "@" + label + ".png");
    if (multiplier < requested) {
      toast("PNG zmenšeno na " + canvas.width + " × " + canvas.height + " px (limit prohlížeče).");
    }
  } catch {
    toast("PNG se nepodařilo vykreslit.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function bindExport() {
  el("btn-svg").addEventListener("click", saveSvg);
  el("btn-copy").addEventListener("click", copySvg);
  el("btn-png").addEventListener("click", () => savePng(2));
}
