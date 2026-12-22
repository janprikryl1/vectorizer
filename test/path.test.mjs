// Checks the emitted path data itself: every subpath has to come back to its
// own starting point, otherwise the implicit Z draws a stray line across the
// artwork. Anti-aliased input is used on purpose - that is where the chain
// topology gets complicated.
// Run with: node test/path.test.mjs

import { cornerAngleFor, toleranceFor, vectorize } from "../src/lib/pipeline.js";
import { colorPalette, exactPalette } from "../src/lib/quantize.js";
import { components, despeckle, labelPixels } from "../src/lib/segment.js";
import { trace } from "../src/lib/trace.js";
import { prepareChains } from "../src/lib/fit.js";
import { makeVertexShift } from "../src/lib/subpixel.js";

let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log("  ok   " + name);
  else { failures++; console.log("  FAIL " + name + (detail ? " -> " + detail : "")); }
}

/** Minimal absolute-coordinate path parser for the subset we emit. */
function subpaths(d) {
  const out = [];
  const tokens = d.match(/[MLCZ]|-?\d*\.?\d+/g) ?? [];
  let i = 0, cur = null, x = 0, y = 0;
  while (i < tokens.length) {
    const t = tokens[i++];
    if (t === "M") {
      x = +tokens[i++]; y = +tokens[i++];
      cur = { start: [x, y], points: [[x, y]] };
      out.push(cur);
    } else if (t === "L") {
      x = +tokens[i++]; y = +tokens[i++];
      cur.points.push([x, y]);
    } else if (t === "C") {
      i += 4;
      x = +tokens[i++]; y = +tokens[i++];
      cur.points.push([x, y]);
    } else if (t === "Z") {
      cur.closed = true;
    }
  }
  return out;
}

function auditSvg(name, svg) {
  const paths = [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  let open = 0, tiny = 0, total = 0;
  let worst = 0;
  for (const d of paths) {
    for (const sub of subpaths(d)) {
      total++;
      const last = sub.points[sub.points.length - 1];
      const gap = Math.hypot(last[0] - sub.start[0], last[1] - sub.start[1]);
      if (gap > 0.05) { open++; worst = Math.max(worst, gap); }
      if (sub.points.length < 3) tiny++;
    }
  }
  check(name + ": every subpath closes on its start", open === 0,
    open + " of " + total + " open, largest gap " + worst.toFixed(2) + " px");
  check(name + ": no degenerate subpaths", tiny === 0, tiny + " of " + total);
  return total;
}

/**
 * Re-runs the pipeline stages directly so the chain sequence of every contour
 * can be inspected: run k has to end exactly where run k+1 starts, and the
 * last one has to come back to the first. A mismatch is the stray-line bug.
 */
function auditChains(name, rgba, w, h, options = {}) {
  const opts = { maxColors: 8, despeckle: 8, detail: 0.45, smoothing: 0.75, ...options };
  const pixels = w * h;
  const palette = exactPalette(rgba, pixels, 128, opts.maxColors)
    ?? colorPalette(rgba, pixels, 128, opts.maxColors);
  const labels = labelPixels(rgba, w, h, palette, 128);
  despeckle(labels, w, h, opts.despeckle);
  const cc = components(labels, w, h);
  const { chains, regions } = trace(cc.comp, cc, w, h);
  prepareChains(chains, {
    tolerance: toleranceFor(opts.detail),
    smoothing: opts.smoothing,
    cornerAngle: cornerAngleFor(opts.smoothing),
    // With sub-pixel placement on, this is also the check that shared
    // boundaries still land on identical geometry for both their regions.
    shift: makeVertexShift(rgba, w, h, labels, palette),
  });

  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  let breaks = 0, contours = 0, worst = 0;

  for (const region of regions) {
    for (const runs of region.contours) {
      contours++;
      const startOf = (r) => (r.rev ? chains[r.chain].startRev : chains[r.chain].startFwd);
      const endOf = (r) => (r.rev ? chains[r.chain].endRev : chains[r.chain].endFwd);
      let cursor = endOf(runs[0]);
      for (let k = 1; k < runs.length; k++) {
        const s = startOf(runs[k]);
        if (!same(cursor, s)) {
          breaks++;
          worst = Math.max(worst, Math.hypot(cursor[0] - s[0], cursor[1] - s[1]));
        }
        cursor = endOf(runs[k]);
      }
      if (!same(cursor, startOf(runs[0]))) {
        breaks++;
        worst = Math.max(worst, Math.hypot(cursor[0] - startOf(runs[0])[0], cursor[1] - startOf(runs[0])[1]));
      }
    }
  }
  check(name + ": chain runs connect end to start", breaks === 0,
    breaks + " breaks over " + contours + " contours, worst jump " + worst.toFixed(1) + " px");
}

function blank(w, h, r, g, b) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** Draws a disc with analytic coverage, i.e. with a real anti-aliased edge. */
function disc(rgba, w, h, cx, cy, radius, color) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hits = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4 - cx;
          const py = y + (sy + 0.5) / 4 - cy;
          if (px * px + py * py <= radius * radius) hits++;
        }
      }
      if (!hits) continue;
      const a = hits / 16;
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) rgba[p + c] = rgba[p + c] * (1 - a) + color[c] * a;
    }
  }
}

// --- anti-aliased rings, the shape the logo sample is built from ------------
{
  console.log("\nanti-aliased rings");
  const w = 280, h = 280;
  const rgba = blank(w, h, 253, 246, 232);
  disc(rgba, w, h, 140, 140, 110, [31, 58, 95]);
  disc(rgba, w, h, 140, 140, 84, [253, 246, 232]);
  disc(rgba, w, h, 140, 140, 40, [232, 102, 60]);
  for (const colors of [4, 8, 16]) {
    const { svg } = vectorize({ rgba: rgba.slice(), width: w, height: h }, { maxColors: colors, denoise: 0 });
    auditSvg("ring k=" + colors, svg);
    auditChains("ring k=" + colors, rgba.slice(), w, h, { maxColors: colors });
  }
}

// --- dense random noise: maximum topological nastiness ---------------------
{
  console.log("\nrandom noise");
  let seed = 991;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const w = 160, h = 120;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.floor(rand() * 5) * 60;
    rgba[i * 4] = v; rgba[i * 4 + 1] = 255 - v; rgba[i * 4 + 2] = (v * 3) % 255; rgba[i * 4 + 3] = 255;
  }
  const { svg, stats } = vectorize({ rgba, width: w, height: h }, { denoise: 0, despeckle: 1, maxColors: 8 });
  const total = auditSvg("noise", svg);
  console.log("       " + total + " subpaths, " + stats.regions + " regions");
}

// --- thin strokes and diagonal lines ---------------------------------------
{
  console.log("\nthin strokes");
  const w = 200, h = 200;
  const rgba = blank(w, h, 247, 244, 236);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const onDiag = Math.abs(x - y) < 2 || Math.abs(x + y - 200) < 2;
      const onCross = (x > 40 && x < 160 && Math.abs(y - 100) < 2) ||
                      (y > 40 && y < 160 && Math.abs(x - 100) < 2);
      if (onDiag || onCross) {
        const p = (y * w + x) * 4;
        rgba[p] = 27; rgba[p + 1] = 27; rgba[p + 2] = 27;
      }
    }
  }
  const { svg } = vectorize({ rgba, width: w, height: h }, { denoise: 0, despeckle: 4, maxColors: 6 });
  auditSvg("strokes", svg);
}

// --- transparency plus holes -----------------------------------------------
{
  console.log("\ntransparent holes");
  const w = 160, h = 160;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - 80, dy = y - 80;
      const r = Math.hypot(dx, dy);
      const p = (y * w + x) * 4;
      if (r < 70 && r > 30) {
        rgba[p] = 16; rgba[p + 1] = 185; rgba[p + 2] = 129; rgba[p + 3] = 255;
      }
    }
  }
  const { svg } = vectorize({ rgba, width: w, height: h }, { denoise: 0 });
  auditSvg("ring with alpha", svg);
}

console.log("\n" + (failures ? failures + " check(s) failed" : "all checks passed"));
process.exit(failures ? 1 : 0);
