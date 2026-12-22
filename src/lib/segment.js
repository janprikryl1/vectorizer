// Turns pixels into a map of flat regions: denoise -> nearest-palette labels
// -> connected components -> despeckle (tiny blobs get absorbed by neighbors).

import { rgbToLab } from "./color.js";
import { TRANSPARENT } from "./labels.js";

export { TRANSPARENT };

function med3(a, b, c) {
  return a > b ? (b > c ? b : a > c ? c : a) : (a > c ? a : b > c ? c : b);
}

/**
 * Multistage 3x3 median filter on the color channels (Arce & Foster).
 *
 * A plain 3x3 median wipes out any line thinner than two pixels - the line
 * holds only 3 of the 9 samples - which turned text and handwriting into
 * scattered dots. Here the median is taken along each of the four directions
 * through the pixel first, so a structure that runs along any of them keeps
 * its value, while an isolated speck (alone in every direction) is removed.
 */
export function medianFilter(rgba, w, h, passes) {
  let src = rgba;
  for (let pass = 0; pass < passes; pass++) {
    const dst = new Uint8ClampedArray(src.length);
    dst.set(src);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) << 2;
        const up = i - (w << 2), dn = i + (w << 2);
        for (let c = 0; c < 3; c++) {
          const x0 = src[i + c];
          const hz = med3(src[i - 4 + c], x0, src[i + 4 + c]);
          const vt = med3(src[up + c], x0, src[dn + c]);
          const d1 = med3(src[up - 4 + c], x0, src[dn + 4 + c]);
          const d2 = med3(src[up + 4 + c], x0, src[dn - 4 + c]);
          dst[i + c] = med3(med3(hz, vt, x0), med3(d1, d2, x0), x0);
        }
      }
    }
    src = dst;
  }
  return src;
}

/**
 * Edge-preserving smoothing (bilateral filter, 5x5).
 *
 * In a smooth gradient - a sky, a shaded wall - the line between two palette
 * bands runs wherever the pixel noise happens to tip the balance, so the
 * bands come out blotchy. Averaging each pixel with neighbors of a similar
 * color removes that noise and lets band edges follow the gradient itself,
 * while neighbors across a real edge (too different in color) are ignored,
 * which keeps outlines, thin lines and anti-aliasing intact.
 */
export function bilateralFilter(rgba, w, h, sigmaRange = 12) {
  const R = 2;
  const spatial = new Float32Array((2 * R + 1) * (2 * R + 1));
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      spatial[(dy + R) * (2 * R + 1) + dx + R] = Math.exp(-(dx * dx + dy * dy) / (2 * 1.5 * 1.5));
    }
  }
  // Range weight by squared RGB distance, tabulated (max 3 * 255^2).
  const inv = 1 / (2 * sigmaRange * sigmaRange);
  const cutoff2 = Math.ceil(9 * sigmaRange * sigmaRange * 2);   // weight < e^-9
  const range = new Float32Array(cutoff2 + 1);
  // (the centre pixel always has d2 = 0, so sw is never zero)
  for (let d = 0; d <= cutoff2; d++) range[d] = Math.exp(-d * inv);

  const dst = new Uint8ClampedArray(rgba.length);
  dst.set(rgba);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) << 2;
      const r0 = rgba[i], g0 = rgba[i + 1], b0 = rgba[i + 2], a0 = rgba[i + 3];
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = (yy * w + xx) << 2;
          // Alpha counts too: transparent pixels carry meaningless (usually
          // black) color that must not bleed into the opaque ones.
          const dr = rgba[j] - r0, dg = rgba[j + 1] - g0, db = rgba[j + 2] - b0, da = rgba[j + 3] - a0;
          const d2 = dr * dr + dg * dg + db * db + da * da;
          if (d2 > cutoff2) continue;
          const wgt = spatial[(dy + R) * (2 * R + 1) + dx + R] * range[d2];
          sr += rgba[j] * wgt; sg += rgba[j + 1] * wgt; sb += rgba[j + 2] * wgt; sw += wgt;
        }
      }
      dst[i] = Math.round(sr / sw);
      dst[i + 1] = Math.round(sg / sw);
      dst[i + 2] = Math.round(sb / sw);
    }
  }
  return dst;
}

// Blend handling (see resolveBlends).
const BLEND_MAX_COLORS = 16;   // pair search is O(k^2); photos do not need it
const NEAR2 = 5 * 5;           // Lab dE this close to an entry: just take it
const TUBE = 0.02;             // max (off-axis distance / segment length)^2
const MIN_PAIR2 = 40 * 40;     // pairs closer than this in sRGB are no edge
const BLOCK2 = 15 * 15;        // an entry this close to a pair's line splits it
const INK_BIAS = 0.44;         // ramp position from which a blend counts as ink

/**
 * Palette entry for every pixel; transparent pixels get -1.
 * Pixels are first matched to the nearest entry in Lab; with a small palette
 * the anti-aliased ones are then corrected by resolveBlends.
 */
export function labelPixels(rgba, w, h, palette, alphaCut) {
  const pixels = w * h;
  const labels = new Int32Array(pixels);
  const k = palette.lab.length / 3;
  const pal = palette.lab;
  const lab = new Float32Array(3);
  const counts = new Float64Array(k);
  let prevKey = -1, prevLabel = 0;

  for (let i = 0; i < pixels; i++) {
    const p = i << 2;
    if (rgba[p + 3] < alphaCut) { labels[i] = TRANSPARENT; continue; }
    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
    const key = (r << 16) | (g << 8) | b;
    if (key === prevKey) { labels[i] = prevLabel; counts[prevLabel]++; continue; }

    rgbToLab(r, g, b, lab, 0);
    let best = 0, bestD = Infinity;
    for (let c = 0; c < k; c++) {
      const co = c * 3;
      const dl = lab[0] - pal[co], da = lab[1] - pal[co + 1], db = lab[2] - pal[co + 2];
      const d = dl * dl + da * da + db * db;
      if (d < bestD) { bestD = d; best = c; }
    }
    labels[i] = best;
    counts[best]++;
    prevKey = key;
    prevLabel = best;
  }

  if (k >= 2 && k <= BLEND_MAX_COLORS) resolveBlends(rgba, pixels, palette, labels, counts);
  return labels;
}

/**
 * An anti-aliased edge pixel is a mix of the two colors it separates - gray
 * between black text and white paper. Matched by plain nearest color it can
 * land on an unrelated third entry that happens to be closer (light-blue
 * fringes around black letters), or on the paper when the stroke is thinner
 * than a pixel (letters falling apart). So a pixel that sits on the straight
 * sRGB line between two entries is given to one of those two, by how far
 * along the line it is - slightly in favor of the rarer color, which is the
 * ink, so that thin strokes keep their continuity.
 */
function resolveBlends(rgba, pixels, palette, labels, counts) {
  const rgb = palette.rgb, pal = palette.lab;
  const k = rgb.length / 3;

  // A pair is an edge only if no other entry sits on the line between them:
  // with black, gray and white in the palette, mid-gray is gray, not a blend.
  const pairs = [];
  for (let a = 0; a < k; a++) {
    for (let b = a + 1; b < k; b++) {
      const dr = rgb[b * 3] - rgb[a * 3], dg = rgb[b * 3 + 1] - rgb[a * 3 + 1], db = rgb[b * 3 + 2] - rgb[a * 3 + 2];
      const len2 = dr * dr + dg * dg + db * db;
      if (len2 < MIN_PAIR2) continue;
      let blocked = false;
      for (let c = 0; c < k && !blocked; c++) {
        if (c === a || c === b) continue;
        const pr = rgb[c * 3] - rgb[a * 3], pg = rgb[c * 3 + 1] - rgb[a * 3 + 1], pb = rgb[c * 3 + 2] - rgb[a * 3 + 2];
        const t = (pr * dr + pg * dg + pb * db) / len2;
        if (t <= 0 || t >= 1) continue;
        const er = pr - t * dr, eg = pg - t * dg, eb = pb - t * db;
        if (er * er + eg * eg + eb * eb <= Math.min(len2 * TUBE, BLOCK2)) blocked = true;
      }
      if (!blocked) pairs.push(a, b, dr, dg, db, len2);
    }
  }
  if (!pairs.length) return;

  const cache = new Map();
  const lab = new Float32Array(3);
  for (let i = 0; i < pixels; i++) {
    const cur = labels[i];
    if (cur === TRANSPARENT) continue;
    const p = i << 2;
    const r = rgba[p], g = rgba[p + 1], bl = rgba[p + 2];
    const key = (r << 16) | (g << 8) | bl;
    let next = cache.get(key);
    if (next === undefined) {
      next = cur;
      rgbToLab(r, g, bl, lab, 0);
      const dl = lab[0] - pal[cur * 3], da = lab[1] - pal[cur * 3 + 1], db = lab[2] - pal[cur * 3 + 2];
      if (dl * dl + da * da + db * db > NEAR2) {
        // The pixel must also be clearly closer to the line than to its own
        // nearest entry, or a real (if off-shade) color would be stolen.
        const nr = r - rgb[cur * 3], ng = g - rgb[cur * 3 + 1], nb = bl - rgb[cur * 3 + 2];
        const own2 = (nr * nr + ng * ng + nb * nb) / 4;
        let bestRatio = TUBE, bestA = -1, bestB = -1, bestT = 0;
        for (let q = 0; q < pairs.length; q += 6) {
          const a = pairs[q];
          const pr = r - rgb[a * 3], pg = g - rgb[a * 3 + 1], pb = bl - rgb[a * 3 + 2];
          const dr = pairs[q + 2], dg = pairs[q + 3], dbb = pairs[q + 4], len2 = pairs[q + 5];
          const t = (pr * dr + pg * dg + pb * dbb) / len2;
          if (t <= 0 || t >= 1) continue;
          const er = pr - t * dr, eg = pg - t * dg, eb = pb - t * dbb;
          const off2 = er * er + eg * eg + eb * eb;
          if (off2 >= own2) continue;
          const ratio = off2 / len2;
          if (ratio < bestRatio) { bestRatio = ratio; bestA = a; bestB = pairs[q + 1]; bestT = t; }
        }
        if (bestA >= 0) {
          const inkIsB = counts[bestB] < counts[bestA];
          const toInk = inkIsB ? bestT : 1 - bestT;
          const ink = inkIsB ? bestB : bestA, paper = inkIsB ? bestA : bestB;
          next = toInk >= INK_BIAS ? ink : paper;
        }
      }
      cache.set(key, next);
    }
    labels[i] = next;
  }
}

/**
 * 4-connected components over the label map.
 * Returns the component id per pixel plus per-component label, size and the
 * pixel index lists (compStart/compPixels form a CSR-style index).
 */
export function components(labels, w, h) {
  const pixels = w * h;
  const comp = new Int32Array(pixels).fill(-1);
  const stack = new Int32Array(pixels);
  const compLabel = [];
  const compSize = [];
  let next = 0;

  for (let start = 0; start < pixels; start++) {
    if (comp[start] !== -1) continue;
    const label = labels[start];
    const id = next++;
    let sp = 0, size = 0;
    stack[sp++] = start;
    comp[start] = id;
    while (sp > 0) {
      const i = stack[--sp];
      size++;
      const x = i % w, y = (i - x) / w;
      if (x > 0 && comp[i - 1] === -1 && labels[i - 1] === label) { comp[i - 1] = id; stack[sp++] = i - 1; }
      if (x < w - 1 && comp[i + 1] === -1 && labels[i + 1] === label) { comp[i + 1] = id; stack[sp++] = i + 1; }
      if (y > 0 && comp[i - w] === -1 && labels[i - w] === label) { comp[i - w] = id; stack[sp++] = i - w; }
      if (y < h - 1 && comp[i + w] === -1 && labels[i + w] === label) { comp[i + w] = id; stack[sp++] = i + w; }
    }
    compLabel.push(label);
    compSize.push(size);
  }

  // CSR index of pixels per component.
  const count = next;
  const compStart = new Int32Array(count + 1);
  for (let c = 0; c < count; c++) compStart[c + 1] = compStart[c] + compSize[c];
  const cursor = compStart.slice(0, count);
  const compPixels = new Int32Array(pixels);
  for (let i = 0; i < pixels; i++) compPixels[cursor[comp[i]]++] = i;

  return {
    count,
    comp,
    compLabel: Int32Array.from(compLabel),
    compSize: Int32Array.from(compSize),
    compStart,
    compPixels,
  };
}

/**
 * Absorbs components smaller than minArea into the neighbor they share the
 * longest border with. Runs a few passes, because merging creates bigger
 * components that may in turn absorb more.
 */
export function despeckle(labels, w, h, minArea, maxPasses = 4) {
  if (minArea <= 1) return labels;
  for (let pass = 0; pass < maxPasses; pass++) {
    const cc = components(labels, w, h);
    const order = [];
    for (let c = 0; c < cc.count; c++) {
      if (cc.compSize[c] < minArea && cc.compLabel[c] !== TRANSPARENT) order.push(c);
    }
    if (!order.length) return labels;
    order.sort((a, b) => cc.compSize[a] - cc.compSize[b]);

    const border = new Map();
    let merged = 0;
    for (const c of order) {
      border.clear();
      const from = cc.compStart[c], to = cc.compStart[c + 1];
      for (let k = from; k < to; k++) {
        const i = cc.compPixels[k];
        const x = i % w, y = (i - x) / w;
        if (x > 0) tally(border, labels, cc.comp, i - 1, c);
        if (x < w - 1) tally(border, labels, cc.comp, i + 1, c);
        if (y > 0) tally(border, labels, cc.comp, i - w, c);
        if (y < h - 1) tally(border, labels, cc.comp, i + w, c);
      }
      let bestLabel = -2, bestCount = 0;
      for (const [label, n] of border) {
        if (n > bestCount) { bestCount = n; bestLabel = label; }
      }
      if (bestLabel === -2) continue;
      for (let k = from; k < to; k++) labels[cc.compPixels[k]] = bestLabel;
      merged++;
    }
    if (!merged) return labels;
  }
  return labels;
}

function tally(border, labels, comp, j, selfComp) {
  if (comp[j] === selfComp) return;
  const label = labels[j];
  if (label === TRANSPARENT) return; // never dissolve a shape into transparency
  border.set(label, (border.get(label) ?? 0) + 1);
}
