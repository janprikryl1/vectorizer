// Viewer: zoom, pan, view switching and the comparison split handle.

import { el, ui } from "./dom.js";
import { state } from "./state.js";

function applyTransform() {
  ui.stage.style.transform =
    "translate(" + state.ox.toFixed(1) + "px," + state.oy.toFixed(1) + "px) scale(" + state.zoom + ")";
  ui.zoomValue.textContent = Math.round(state.zoom * 100) + " %";
  ui.stage.classList.toggle("zoomed", state.zoom >= 2);
  if (state.view === "split" && state.source) {
    ui.splitHandle.style.left =
      (state.ox + (state.split / 100) * state.source.width * state.zoom) + "px";
  }
}

export function fitView() {
  if (!state.source) return;
  const box = ui.viewer.getBoundingClientRect();
  const pad = 48;
  const z = Math.min(
    (box.width - pad) / state.source.width,
    (box.height - pad) / state.source.height,
  );
  state.zoom = Math.max(0.02, Math.min(z, 8));
  state.ox = (box.width - state.source.width * state.zoom) / 2;
  state.oy = (box.height - state.source.height * state.zoom) / 2;
  applyTransform();
}

function zoomAt(factor, cx, cy) {
  const next = Math.max(0.05, Math.min(64, state.zoom * factor));
  const box = ui.viewer.getBoundingClientRect();
  const px = (cx ?? box.width / 2) - state.ox;
  const py = (cy ?? box.height / 2) - state.oy;
  const ratio = next / state.zoom;
  state.ox -= px * (ratio - 1);
  state.oy -= py * (ratio - 1);
  state.zoom = next;
  applyTransform();
}

export function setView(view) {
  state.view = view;
  ui.stage.classList.remove("view-original", "view-vector", "view-split");
  ui.stage.classList.add("view-" + view);
  ui.splitHandle.hidden = view !== "split";
  document.querySelectorAll("[data-view]").forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-selected", String(on));
  });
  ui.stage.style.setProperty("--split", state.split + "%");
  applyTransform();
}

export function bindViewer() {
  ui.checker.addEventListener("change", () => {
    ui.stage.classList.toggle("checker", ui.checker.checked);
  });

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => setView(btn.dataset.view));
  });

  el("zoom-in").addEventListener("click", () => zoomAt(1.25));
  el("zoom-out").addEventListener("click", () => zoomAt(1 / 1.25));
  el("zoom-fit").addEventListener("click", fitView);
  ui.zoomValue.addEventListener("click", () => {
    const box = ui.viewer.getBoundingClientRect();
    zoomAt(1 / state.zoom, box.width / 2, box.height / 2);
  });

  ui.viewer.addEventListener("wheel", (e) => {
    e.preventDefault();
    const box = ui.viewer.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX - box.left, e.clientY - box.top);
  }, { passive: false });

  let panning = null;
  ui.viewer.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".split-grip")) return;
    panning = { x: e.clientX, y: e.clientY, ox: state.ox, oy: state.oy, id: e.pointerId };
    ui.viewer.setPointerCapture(e.pointerId);
    ui.viewer.classList.add("is-panning");
  });
  ui.viewer.addEventListener("pointermove", (e) => {
    if (!panning || e.pointerId !== panning.id) return;
    state.ox = panning.ox + (e.clientX - panning.x);
    state.oy = panning.oy + (e.clientY - panning.y);
    applyTransform();
  });
  for (const type of ["pointerup", "pointercancel"]) {
    ui.viewer.addEventListener(type, () => {
      panning = null;
      ui.viewer.classList.remove("is-panning");
    });
  }

  let splitting = false;
  ui.splitHandle.addEventListener("pointerdown", (e) => {
    splitting = true;
    ui.splitHandle.setPointerCapture(e.pointerId);
    e.stopPropagation();
  });
  ui.splitHandle.addEventListener("pointermove", (e) => {
    if (!splitting || !state.source) return;
    const box = ui.viewer.getBoundingClientRect();
    const local = (e.clientX - box.left - state.ox) / state.zoom;
    state.split = Math.max(0, Math.min(100, (local / state.source.width) * 100));
    ui.stage.style.setProperty("--split", state.split + "%");
    applyTransform();
  });
  for (const type of ["pointerup", "pointercancel"]) {
    ui.splitHandle.addEventListener(type, () => { splitting = false; });
  }

  window.addEventListener("keydown", (e) => {
    if (e.target.matches("input, select, textarea")) return;
    if (e.key === "+" || e.key === "=") { zoomAt(1.25); e.preventDefault(); }
    else if (e.key === "-") { zoomAt(1 / 1.25); e.preventDefault(); }
    else if (e.key === "0") { fitView(); e.preventDefault(); }
    else if (e.key === "1") setView("original");
    else if (e.key === "2") setView("vector");
    else if (e.key === "3") setView("split");
  });

  window.addEventListener("resize", () => {
    if (state.source && state.zoom <= 0.02) fitView();
  });
}
