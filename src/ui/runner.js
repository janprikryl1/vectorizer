// Runs the pipeline in a Web Worker. Each run replaces the previous one, so a
// settings change never waits for a stale computation.

import { toast, ui } from "./dom.js";
import { state } from "./state.js";
import { readOptions } from "./options.js";
import { showResult } from "./results.js";

let worker = null;
let jobId = 0;
let debounce = 0;

function stopWorker() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
}

/** Stops the running job and any pending, debounced one. */
export function cancelRun() {
  stopWorker();
  clearTimeout(debounce);
  hideProgress();
}

export function requestRun(delay = 160) {
  clearTimeout(debounce);
  debounce = setTimeout(run, delay);
}

export function run() {
  if (!state.source) return;
  stopWorker();
  const id = ++jobId;
  state.busy = true;
  showProgress(0.02, "Startuji…");

  worker = new Worker(new URL("../worker.js", import.meta.url), { type: "module" });
  worker.onmessage = (event) => {
    const msg = event.data;
    if (msg.id !== jobId) return;
    if (msg.type === "progress") {
      showProgress(msg.value, msg.label);
    } else if (msg.type === "done") {
      state.busy = false;
      hideProgress();
      showResult(msg.svg, msg.stats);
      stopWorker();
    } else if (msg.type === "error") {
      state.busy = false;
      hideProgress();
      toast(msg.message);
      stopWorker();
    }
  };
  worker.onerror = (event) => {
    state.busy = false;
    hideProgress();
    toast("Výpočet selhal: " + (event.message || "neznámá chyba"));
    stopWorker();
  };

  const copy = state.source.rgba.slice();
  worker.postMessage(
    {
      id,
      input: {
        rgba: copy.buffer,
        width: state.source.width,
        height: state.source.height,
        outWidth: state.source.outWidth,
        outHeight: state.source.outHeight,
      },
      options: readOptions(),
    },
    [copy.buffer],
  );
}

function showProgress(value, label) {
  ui.progress.hidden = false;
  ui.progressBar.style.width = Math.round(value * 100) + "%";
  if (label) ui.progressLabel.textContent = label;
}

function hideProgress() {
  ui.progress.hidden = true;
  ui.progressBar.style.width = "0%";
}
