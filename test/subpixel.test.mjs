// Measures what sub-pixel placement actually buys: the distance of the traced
// outline from the shape it was drawn from. Lattice tracing alone can only be
// right to half a pixel; reading the anti-aliased ramp should do much better.
// Run with: node test/subpixel.test.mjs

import { colorPalette } from "../src/lib/quantize.js";
import { components, labelPixels } from "../src/lib/segment.js";
import { trace } from "../src/lib/trace.js";
import { makeVertexShift } from "../src/lib/subpixel.js";
import { vectorize } from "../src/lib/pipeline.js";

let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log("  ok   " + name + (detail ? " (" + detail + ")" : ""));
  else { failures++; console.log("  FAIL " + name + (detail ? " -> " + detail : "")); }
}

function canvas(w, h, r, g, b) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** Disc with 8x8 analytic coverage, i.e. a properly anti-aliased edge. */
function disc(rgba, w, h, cx, cy, radius, color, aa = true) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hits = 0;
      const n = aa ? 8 : 1;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const px = x + (sx + 0.5) / n - cx;
          const py = y + (sy + 0.5) / n - cy;
          if (px * px + py * py <= radius * radius) hits++;
        }
      }
      if (!hits) continue;
      const a = hits / (n * n);
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) rgba[p + c] = rgba[p + c] * (1 - a) + color[c] * a;
    }
  }
}

/** Traces an image and returns the outline points of its smallest region. */
function outline(rgba, w, h, colors = 2) {
  const palette = colorPalette(rgba, w * h, 128, colors);
  const labels = labelPixels(rgba, w, h, palette, 128);
  const cc = components(labels, w, h);
  const { chains, regions } = trace(cc.comp, cc, w, h);
  regions.sort((a, b) => a.size - b.size);
  const region = regions[0];
  const pts = [];
  for (const run of region.contours[0]) {
    const chain = chains[run.chain];
    for (let i = 0; i < chain.pts.length; i += 2) pts.push([chain.pts[i], chain.pts[i + 1]]);
  }
  return { pts, shift: makeVertexShift(rgba, w, h, labels, palette) };
}

function radialError(pts, cx, cy, r, shift) {
  const out = [0, 0];
  let sum = 0, worst = 0;
  for (const [x, y] of pts) {
    let px = x, py = y;
    if (shift) { shift(x, y, out); px += out[0]; py += out[1]; }
    const e = Math.abs(Math.hypot(px - cx, py - cy) - r);
    sum += e * e;
    worst = Math.max(worst, e);
  }
  return { rms: Math.sqrt(sum / pts.length), worst };
}

// --- anti-aliased circle ---------------------------------------------------
{
  console.log("\nanti-aliased circle (r = 40)");
  const w = 128, h = 128, cx = 64.3, cy = 63.7, r = 40;
  const rgba = canvas(w, h, 255, 255, 255);
  disc(rgba, w, h, cx, cy, r, [20, 20, 20]);

  const { pts, shift } = outline(rgba, w, h);
  const before = radialError(pts, cx, cy, r, null);
  const after = radialError(pts, cx, cy, r, shift);

  console.log("       lattice  rms " + before.rms.toFixed(3) + " px, worst " + before.worst.toFixed(3));
  console.log("       subpixel rms " + after.rms.toFixed(3) + " px, worst " + after.worst.toFixed(3));
  check("sub-pixel halves the error at least", after.rms < before.rms / 2,
    before.rms.toFixed(3) + " -> " + after.rms.toFixed(3));
  check("mean error below a tenth of a pixel", after.rms < 0.1, after.rms.toFixed(3));
  check("no vertex moved more than one pixel", after.worst < before.worst,
    after.worst.toFixed(3) + " vs " + before.worst.toFixed(3));
}

// --- hard edge: nothing to correct, nothing should move --------------------
{
  console.log("\nhard-edged circle (no anti-aliasing)");
  const w = 128, h = 128, cx = 64.5, cy = 64.5, r = 40;
  const rgba = canvas(w, h, 255, 255, 255);
  disc(rgba, w, h, cx, cy, r, [20, 20, 20], false);

  const { pts, shift } = outline(rgba, w, h);
  const out = [0, 0];
  let moved = 0;
  for (const [x, y] of pts) {
    shift(x, y, out);
    if (Math.hypot(out[0], out[1]) > 0.02) moved++;
  }
  check("a crisp edge stays where it is", moved === 0, moved + " of " + pts.length + " vertices moved");
}

// --- shapes touching the border must not grow past it ----------------------
{
  console.log("\nshape running off the edge");
  const w = 96, h = 96;
  const rgba = canvas(w, h, 255, 255, 255);
  disc(rgba, w, h, 10, 48, 36, [200, 40, 40]);

  const { svg, stats } = vectorize({ rgba, width: w, height: h }, { denoise: 0, maxColors: 4 });
  const coords = [...svg.matchAll(/ d="([^"]+)"/g)]
    .flatMap((m) => m[1].match(/-?\d*\.?\d+/g) ?? [])
    .map(Number);
  const outside = coords.filter((v) => v < -0.001 || v > Math.max(w, h) + 0.001);
  check("every coordinate stays inside the viewBox", outside.length === 0,
    outside.slice(0, 5).join(", "));
  check("still produced shapes", stats.regions > 0, String(stats.regions));
}

// --- the option is honoured ------------------------------------------------
{
  console.log("\ntoggle");
  const w = 120, h = 120, cx = 60.4, cy = 59.6;
  const rgba = canvas(w, h, 250, 250, 250);
  disc(rgba, w, h, cx, cy, 38, [30, 60, 160]);

  const on = vectorize({ rgba: rgba.slice(), width: w, height: h }, { denoise: 0, subpixel: true });
  const off = vectorize({ rgba: rgba.slice(), width: w, height: h }, { denoise: 0, subpixel: false });
  check("switching it off changes the output", on.svg !== off.svg);
  check("both stay valid documents",
    on.svg.endsWith("</svg>") && off.svg.endsWith("</svg>"));
  console.log("       on " + on.stats.bytes + " B / " + on.stats.ms + " ms, " +
    "off " + off.stats.bytes + " B / " + off.stats.ms + " ms");
}

console.log("\n" + (failures ? failures + " check(s) failed" : "all checks passed"));
process.exit(failures ? 1 : 0);
