// End-to-end checks on synthetic images.
// Run with: node test/pipeline.test.mjs

import { vectorize } from "../src/lib/pipeline.js";
import { medianFilter } from "../src/lib/segment.js";

let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log("  ok   " + name);
  else { failures++; console.log("  FAIL " + name + (detail ? " -> " + detail : "")); }
}

function blank(w, h, r, g, b, a = 255) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = a;
  }
  return rgba;
}

function put(rgba, w, x, y, r, g, b, a = 255) {
  const p = (y * w + x) * 4;
  rgba[p] = r; rgba[p + 1] = g; rgba[p + 2] = b; rgba[p + 3] = a;
}

function balancedTags(svg) {
  const open = (svg.match(/<[a-z]/g) ?? []).length;
  const close = (svg.match(/\/>/g) ?? []).length + (svg.match(/<\//g) ?? []).length;
  return open === close;
}

// --- flat artwork: exact colors, no approximation --------------------------
{
  console.log("\nflat artwork (circle + square on white)");
  const w = 240, h = 180;
  const rgba = blank(w, h, 255, 255, 255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - 70, dy = y - 90;
      if (dx * dx + dy * dy < 50 * 50) put(rgba, w, x, y, 220, 38, 38);
      if (x > 140 && x < 215 && y > 50 && y < 130) put(rgba, w, x, y, 37, 99, 235);
    }
  }
  const { svg, stats } = vectorize({ rgba, width: w, height: h }, { denoise: 0 });
  check("three colors", stats.colors === 3, String(stats.colors));
  check("one path per non-background color + rect", stats.paths === 3, String(stats.paths));
  check("palette is exact red", stats.palette.some((c) => c.hex === "#dc2626"));
  check("palette is exact blue", stats.palette.some((c) => c.hex === "#2563eb"));
  check("viewBox matches source", svg.includes('viewBox="0 0 240 180"'));
  check("tags balanced", balancedTags(svg));
  check("curves present", svg.includes("C"));
  console.log("       " + stats.bytes + " B, " + stats.regions + " regions, " + stats.ms + " ms");
}

// --- despeckle removes single-pixel noise ----------------------------------
{
  console.log("\nnoisy artwork");
  const w = 200, h = 200;
  const rgba = blank(w, h, 240, 240, 240);
  for (let y = 40; y < 160; y++) for (let x = 40; x < 160; x++) put(rgba, w, x, y, 30, 30, 30);
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 1500; i++) {
    const x = Math.floor(rand() * w), y = Math.floor(rand() * h);
    put(rgba, w, x, y, rand() > 0.5 ? 255 : 0, 128, 128);
  }
  const noisy = vectorize({ rgba: rgba.slice(), width: w, height: h }, { denoise: 0, despeckle: 1, maxColors: 4 });
  const clean = vectorize({ rgba: rgba.slice(), width: w, height: h }, { denoise: 1, despeckle: 40, maxColors: 4 });
  check("despeckle cuts the region count hard", clean.stats.regions * 8 < noisy.stats.regions,
    noisy.stats.regions + " -> " + clean.stats.regions);
  check("despeckle shrinks the file", clean.stats.bytes < noisy.stats.bytes,
    noisy.stats.bytes + " -> " + clean.stats.bytes);
}

// --- photo-like gradient: palette is capped --------------------------------
{
  console.log("\ngradient (photo-like)");
  const w = 320, h = 240;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      put(rgba, w, x, y, (x * 255 / w) | 0, (y * 255 / h) | 0, 128);
    }
  }
  const { stats } = vectorize({ rgba, width: w, height: h }, { maxColors: 12 });
  check("palette respects the cap", stats.colors <= 12, String(stats.colors));
  check("palette is not degenerate", stats.colors >= 6, String(stats.colors));
  console.log("       " + stats.colors + " colors, " + stats.bytes + " B, " + stats.ms + " ms");
}

// --- transparency ----------------------------------------------------------
{
  console.log("\ntransparency");
  const w = 100, h = 100;
  const rgba = blank(w, h, 0, 0, 0, 0);
  for (let y = 20; y < 80; y++) for (let x = 20; x < 80; x++) put(rgba, w, x, y, 16, 185, 129);
  const { svg, stats } = vectorize({ rgba, width: w, height: h }, { denoise: 0 });
  check("no background rect over transparency", !svg.includes("<rect"));
  check("single color", stats.colors === 1, String(stats.colors));
  check("transparent pixels counted", stats.transparentPixels === 100 * 100 - 60 * 60,
    String(stats.transparentPixels));
}

// --- smoothing = 0 gives straight polygons ---------------------------------
{
  console.log("\nsmoothing off");
  const w = 120, h = 120;
  const rgba = blank(w, h, 255, 255, 255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - 60, dy = y - 60;
      if (dx * dx + dy * dy < 40 * 40) put(rgba, w, x, y, 0, 0, 0);
    }
  }
  const poly = vectorize({ rgba: rgba.slice(), width: w, height: h }, { denoise: 0, smoothing: 0 });
  const curvy = vectorize({ rgba: rgba.slice(), width: w, height: h }, { denoise: 0, smoothing: 1 });
  check("no curve commands at smoothing 0", !poly.svg.includes("C"));
  check("curve commands at smoothing 1", curvy.svg.includes("C"));
}

// --- speed on a larger image ----------------------------------------------
{
  console.log("\nperformance (1200x900, 16 colors)");
  const w = 1200, h = 900;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = Math.sin(x / 40) * Math.cos(y / 30);
      put(rgba, w, x, y, 128 + v * 120, 90 + v * 60, 200 - v * 90);
    }
  }
  const { stats } = vectorize({ rgba, width: w, height: h });
  check("finishes under 12 s", stats.ms < 12000, stats.ms + " ms");
  console.log("       " + stats.ms + " ms, " + stats.regions + " regions, " +
    (stats.bytes / 1024).toFixed(1) + " KB");
}

// --- denoise keeps thin strokes (text, handwriting) -------------------------
{
  console.log("\ndenoise vs. thin lines");
  const w = 60, h = 60;
  const rgba = blank(w, h, 255, 255, 255);
  for (let i = 5; i < 55; i++) {
    put(rgba, w, i, 10, 0, 0, 0);           // horizontal, 1 px
    put(rgba, w, 10, i, 0, 0, 0);           // vertical, 1 px
    put(rgba, w, i, i, 0, 0, 0);            // diagonal, 1 px
  }
  put(rgba, w, 40, 20, 0, 0, 0);            // isolated speck
  const after = medianFilter(rgba, w, h, 3);
  const dark = (x, y) => after[(y * w + x) * 4] < 128;
  let kept = 0;
  for (let i = 6; i < 54; i++) kept += dark(i, 10) + dark(10, i) + dark(i, i);
  check("1 px lines survive 3 passes", kept === 48 * 3, kept + " / " + 48 * 3);
  check("isolated speck removed", !dark(40, 20));
}

console.log("\n" + (failures ? failures + " check(s) failed" : "all checks passed"));
process.exit(failures ? 1 : 0);
