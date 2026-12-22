// DOM lookups and small presentation helpers shared by the UI modules.

export const el = (id) => document.getElementById(id);

export const ui = {
  intro: el("intro"),
  workspace: el("workspace"),
  dropzone: el("dropzone"),
  file: el("file"),
  pick: el("btn-pick"),
  fresh: el("btn-new"),
  sampleList: el("sample-list"),
  viewer: el("viewer"),
  stage: el("stage"),
  raster: el("raster"),
  vector: el("vector"),
  splitHandle: el("split-handle"),
  progress: el("progress"),
  progressBar: el("progress-bar"),
  progressLabel: el("progress-label"),
  preset: el("preset"),
  colors: el("opt-colors"),
  detail: el("opt-detail"),
  smooth: el("opt-smooth"),
  despeckle: el("opt-despeckle"),
  denoise: el("opt-denoise"),
  alpha: el("opt-alpha"),
  seam: el("opt-seam"),
  subpixel: el("opt-subpixel"),
  checker: el("opt-checker"),
  fieldColors: el("field-colors"),
  palette: el("palette"),
  zoomValue: el("zoom-value"),
  toast: el("toast"),
};

let toastTimer = 0;
export function toast(message) {
  ui.toast.textContent = message;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 2600);
}

export function formatBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " kB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
}

export const nf = new Intl.NumberFormat("cs-CZ");
