// UI entry point: wires the feature modules together and sets the start state.
//
//   ui/input.js    loading images (file, drop, paste, samples), reset
//   ui/options.js  presets and settings controls
//   ui/runner.js   running the pipeline in a Web Worker
//   ui/results.js  vector preview, stats, palette
//   ui/viewer.js   zoom, pan, view modes, comparison slider
//   ui/export.js   SVG / clipboard / PNG export

import { ui } from "./ui/dom.js";
import { bindInput } from "./ui/input.js";
import { bindOptions, selectPreset, syncOutputs } from "./ui/options.js";
import { requestRun } from "./ui/runner.js";
import { updateExportButtons } from "./ui/results.js";
import { bindViewer, setView } from "./ui/viewer.js";
import { bindExport } from "./ui/export.js";

bindInput();
bindOptions(requestRun);
bindViewer();
bindExport();

selectPreset("artwork");
syncOutputs();
setView("vector");
ui.stage.classList.add("checker");
updateExportButtons();
