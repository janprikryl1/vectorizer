// Geometry checks for the tracer: the area enclosed by the contours of every
// region must match its pixel count exactly, on hand-made and on random maps.
// Run with: node test/trace.test.mjs

import { components } from "../src/lib/segment.js";
import { trace } from "../src/lib/trace.js";

let failures = 0;

function check(name, ok, detail = "") {
  if (ok) {
    console.log("  ok   " + name);
  } else {
    failures++;
    console.log("  FAIL " + name + (detail ? " -> " + detail : ""));
  }
}

/** Rebuilds the full vertex loop of a contour from the raw crack chains. */
function loopOf(runs, chains) {
  const pts = [];
  for (const run of runs) {
    const chain = chains[run.chain];
    const n = chain.pts.length / 2;
    const order = run.rev
      ? Array.from({ length: n }, (_, i) => n - 1 - i)
      : Array.from({ length: n }, (_, i) => i);
    for (const i of order) {
      const x = chain.pts[i * 2], y = chain.pts[i * 2 + 1];
      const last = pts.length;
      if (last >= 2 && pts[last - 2] === x && pts[last - 1] === y) continue;
      pts.push(x, y);
    }
  }
  // The final vertex repeats the first one when a contour closes on itself.
  if (pts.length >= 4 && pts[pts.length - 2] === pts[0] && pts[pts.length - 1] === pts[1]) {
    pts.length -= 2;
  }
  return pts;
}

function shoelace(pts) {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
  }
  return a / 2;
}

function closedLoops(runs, chains) {
  const pts = loopOf(runs, chains);
  const n = pts.length / 2;
  if (n < 4) return false;
  // Consecutive vertices must be grid neighbours and the loop must close.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = Math.abs(pts[i * 2] - pts[j * 2]);
    const dy = Math.abs(pts[i * 2 + 1] - pts[j * 2 + 1]);
    if (dx + dy !== 1) return false;
  }
  return true;
}

function run(name, labels, w, h) {
  console.log("\n" + name + " (" + w + "x" + h + ")");
  const cc = components(Int32Array.from(labels), w, h);
  const { chains, regions } = trace(cc.comp, cc, w, h);

  let total = 0;
  let areaOk = true;
  let loopsOk = true;
  for (const region of regions) {
    let area = 0;
    for (const runs of region.contours) {
      area += shoelace(loopOf(runs, chains));
      if (!closedLoops(runs, chains)) loopsOk = false;
    }
    if (Math.abs(Math.abs(area) - region.size) > 1e-9) {
      areaOk = false;
      console.log("       region label=" + region.label + " size=" + region.size + " area=" + area);
    }
    total += region.size;
  }

  check("contours are closed grid loops", loopsOk);
  check("contour area equals region pixel count", areaOk);
  check("regions cover every pixel", total === w * h, total + " / " + w * h);
  return { chains, regions };
}

// --- 1. single filled square ------------------------------------------------
{
  const w = 8, h = 8;
  const labels = new Array(w * h).fill(0);
  for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) labels[y * w + x] = 1;
  const { regions } = run("single square", labels, w, h);
  check("two regions", regions.length === 2, String(regions.length));
  const bg = regions.find((r) => r.label === 0);
  check("background has one hole", bg.contours.length === 2, String(bg.contours.length));
}

// --- 2. ring with a dot inside the hole -------------------------------------
{
  const w = 11, h = 11;
  const labels = new Array(w * h).fill(0);
  for (let y = 2; y < 9; y++) for (let x = 2; x < 9; x++) labels[y * w + x] = 1;
  for (let y = 4; y < 7; y++) for (let x = 4; x < 7; x++) labels[y * w + x] = 0;
  labels[5 * w + 5] = 1;
  const { regions } = run("ring with centre dot", labels, w, h);
  check("four regions", regions.length === 4, String(regions.length));
}

// --- 3. checkerboard: diagonal contact must not merge regions ---------------
{
  const w = 9, h = 9;
  const labels = new Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = (x + y) & 1;
  const { regions } = run("checkerboard", labels, w, h);
  check("every cell is its own region", regions.length === w * h, String(regions.length));
}

// --- 4. one-pixel-wide filament --------------------------------------------
{
  const w = 12, h = 7;
  const labels = new Array(w * h).fill(0);
  for (let x = 1; x < 11; x++) labels[3 * w + x] = 1;
  run("thin filament", labels, w, h);
}

// --- 5. random label maps ---------------------------------------------------
{
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (const [w, h, k] of [[17, 13, 3], [31, 29, 5], [40, 40, 8]]) {
    const labels = new Array(w * h);
    for (let i = 0; i < w * h; i++) labels[i] = Math.floor(rand() * k);
    run("random noise k=" + k, labels, w, h);
  }
}

// --- 6. transparency is traced as a boundary but never as a shape -----------
{
  const w = 8, h = 8;
  const labels = new Array(w * h).fill(-1);
  for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) labels[y * w + x] = 0;
  console.log("\ntransparent surround (8x8)");
  const cc = components(Int32Array.from(labels), w, h);
  const { chains, regions } = trace(cc.comp, cc, w, h);
  check("only the opaque square is emitted", regions.length === 1, String(regions.length));
  check("its area is 16", Math.abs(shoelace(loopOf(regions[0].contours[0], chains))) === 16);
}

console.log("\n" + (failures ? failures + " check(s) failed" : "all checks passed"));
process.exit(failures ? 1 : 0);
