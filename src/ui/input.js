// Getting an image in: file picker, drag & drop, paste, samples, and reset.

import { toast, ui } from "./dom.js";
import { state } from "./state.js";
import { selectPreset } from "./options.js";
import { clearResult } from "./results.js";
import { cancelRun, run } from "./runner.js";
import { fitView } from "./viewer.js";
import { SAMPLES, rasterize } from "../samples.js";

const MAX_SIDE = 2400;          // longest edge actually traced

async function loadFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    toast("Tohle není obrázek.");
    return;
  }
  try {
    const bitmap = await createImageBitmap(file);
    setSource(bitmap, file.name);
  } catch {
    toast("Obrázek se nepodařilo dekódovat.");
  }
}

function setSource(bitmap, name) {
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  ui.raster.width = w;
  ui.raster.height = h;
  const ctx = ui.raster.getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);

  state.source = {
    rgba: data.data,
    width: w,
    height: h,
    outWidth: bitmap.width,
    outHeight: bitmap.height,
    name: (name || "obrazek").replace(/\.[^.]+$/, ""),
  };
  bitmap.close?.();

  ui.stage.style.width = w + "px";
  ui.stage.style.height = h + "px";
  clearResult();

  ui.intro.hidden = true;
  ui.workspace.hidden = false;
  ui.fresh.hidden = false;
  if (scale < 1) {
    toast("Obrázek zmenšen na " + w + " × " + h + " px pro výpočet; SVG se uloží v původní velikosti.");
  }
  fitView();
  run();
}

function reset() {
  cancelRun();
  state.source = null;
  clearResult();
  ui.workspace.hidden = true;
  ui.intro.hidden = false;
  ui.fresh.hidden = true;
}

function renderSamples() {
  ui.sampleList.replaceChildren(
    ...SAMPLES.map((sample) => {
      const btn = document.createElement("button");
      btn.className = "sample";
      btn.title = sample.name;
      btn.innerHTML = sample.svg;
      btn.addEventListener("click", async () => {
        try {
          const bitmap = await rasterize(sample);
          selectPreset(sample.preset);
          setSource(bitmap, "ukazka-" + sample.id);
        } catch (error) {
          toast(String(error.message ?? error));
        }
      });
      return btn;
    }),
  );
}

export function bindInput() {
  ui.pick.addEventListener("click", () => ui.file.click());
  ui.file.addEventListener("change", () => {
    if (ui.file.files?.[0]) loadFile(ui.file.files[0]);
    ui.file.value = "";
  });
  ui.fresh.addEventListener("click", reset);

  for (const type of ["dragenter", "dragover"]) {
    window.addEventListener(type, (e) => {
      e.preventDefault();
      ui.dropzone.classList.add("is-over");
    });
  }
  for (const type of ["dragleave", "dragend"]) {
    window.addEventListener(type, () => ui.dropzone.classList.remove("is-over"));
  }
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    ui.dropzone.classList.remove("is-over");
    const file = e.dataTransfer?.files?.[0];
    if (file) loadFile(file);
  });
  window.addEventListener("paste", (e) => {
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
    if (item) loadFile(item.getAsFile());
  });

  renderSamples();
}
