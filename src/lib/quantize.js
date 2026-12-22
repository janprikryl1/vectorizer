// Palette construction: k-means++ in CIELAB over a subsample of the image,
// plus a merge pass that drops centroids which ended up visually identical.

import { luma, rgbToLab } from "./color.js";

const SAMPLE_TARGET = 40000;

/** Deterministic PRNG, so the same image always yields the same palette. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pixels whose 4-neighbourhood is uniform. An anti-aliased edge is a ramp
 * between two colors, so its pixels fail this test - and keeping them out of
 * the palette search is what stops blend shades from becoming palette entries
 * of their own (which would show up as ragged fringes along every edge).
 */
export function flatMask(rgba, w, h, threshold = 10) {
  const mask = new Uint8Array(w * h);
  const diff = (a, b) => {
    const p = a << 2, q = b << 2;
    return Math.max(
      Math.abs(rgba[p] - rgba[q]),
      Math.abs(rgba[p + 1] - rgba[q + 1]),
      Math.abs(rgba[p + 2] - rgba[q + 2]),
      Math.abs(rgba[p + 3] - rgba[q + 3]),
    );
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x > 0 && diff(i, i - 1) > threshold) continue;
      if (x < w - 1 && diff(i, i + 1) > threshold) continue;
      if (y > 0 && diff(i, i - w) > threshold) continue;
      if (y < h - 1 && diff(i, i + w) > threshold) continue;
      mask[i] = 1;
    }
  }
  return mask;
}

function collectSample(rgba, pixels, alphaCut, mask) {
  let pool = pixels;
  if (mask) {
    pool = 0;
    for (let i = 0; i < pixels; i++) pool += mask[i];
  }
  const stride = Math.max(1, Math.floor(pool / SAMPLE_TARGET));
  const rgb = [];
  let seen = 0;
  for (let i = 0; i < pixels; i++) {
    const p = i << 2;
    if (rgba[p + 3] < alphaCut) continue;
    if (mask && !mask[i]) continue;
    if (seen++ % stride) continue;
    rgb.push(rgba[p], rgba[p + 1], rgba[p + 2]);
  }
  const n = rgb.length / 3;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], lab, i * 3);
  }
  return { lab, rgb: Uint8Array.from(rgb), n };
}

function kmeansPlusPlus(sample, k, rand) {
  const { lab, n } = sample;
  const centers = new Float32Array(k * 3);
  const dist = new Float32Array(n).fill(Infinity);
  const first = Math.floor(rand() * n);
  centers[0] = lab[first * 3];
  centers[1] = lab[first * 3 + 1];
  centers[2] = lab[first * 3 + 2];

  for (let c = 1; c < k; c++) {
    const co = (c - 1) * 3;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const dl = lab[o] - centers[co];
      const da = lab[o + 1] - centers[co + 1];
      const db = lab[o + 2] - centers[co + 2];
      const d = dl * dl + da * da + db * db;
      if (d < dist[i]) dist[i] = d;
      total += dist[i];
    }
    if (total <= 0) return centers.slice(0, c * 3);
    let target = rand() * total;
    let pick = n - 1;
    for (let i = 0; i < n; i++) {
      target -= dist[i];
      if (target <= 0) { pick = i; break; }
    }
    centers[c * 3] = lab[pick * 3];
    centers[c * 3 + 1] = lab[pick * 3 + 1];
    centers[c * 3 + 2] = lab[pick * 3 + 2];
  }
  return centers;
}

/** Lloyd iterations; returns Lab centroids plus the mean sRGB of each cluster. */
function lloyd(sample, centers, iterations) {
  const { lab, rgb, n } = sample;
  const k = centers.length / 3;
  const assign = new Int32Array(n).fill(-1);
  const sumL = new Float64Array(k), sumA = new Float64Array(k), sumB = new Float64Array(k);
  const sumR = new Float64Array(k), sumG = new Float64Array(k), sumBl = new Float64Array(k);
  const count = new Int32Array(k);

  for (let it = 0; it < iterations; it++) {
    sumL.fill(0); sumA.fill(0); sumB.fill(0);
    sumR.fill(0); sumG.fill(0); sumBl.fill(0);
    count.fill(0);
    let moved = 0;

    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const l = lab[o], a = lab[o + 1], b = lab[o + 2];
      let best = 0, bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const co = c * 3;
        const dl = l - centers[co], da = a - centers[co + 1], db = b - centers[co + 2];
        const d = dl * dl + da * da + db * db;
        if (d < bestD) { bestD = d; best = c; }
      }
      if (assign[i] !== best) { assign[i] = best; moved++; }
      sumL[best] += l; sumA[best] += a; sumB[best] += b;
      sumR[best] += rgb[o]; sumG[best] += rgb[o + 1]; sumBl[best] += rgb[o + 2];
      count[best]++;
    }

    for (let c = 0; c < k; c++) {
      if (!count[c]) continue;
      const co = c * 3;
      centers[co] = sumL[c] / count[c];
      centers[co + 1] = sumA[c] / count[c];
      centers[co + 2] = sumB[c] / count[c];
    }
    if (it > 0 && moved / n < 0.001) break;
  }

  // Drop empty clusters and build the sRGB representative of each one.
  const outLab = [], outRgb = [], weight = [];
  for (let c = 0; c < k; c++) {
    if (!count[c]) continue;
    outLab.push(centers[c * 3], centers[c * 3 + 1], centers[c * 3 + 2]);
    outRgb.push(
      Math.round(sumR[c] / count[c]),
      Math.round(sumG[c] / count[c]),
      Math.round(sumBl[c] / count[c]),
    );
    weight.push(count[c]);
  }
  return { lab: Float32Array.from(outLab), rgb: Uint8Array.from(outRgb), weight };
}

/** Merges centroid pairs closer than minDeltaE; the heavier cluster wins. */
function mergeClose(palette, minDeltaE) {
  const { lab, rgb, weight } = palette;
  const k = weight.length;
  const alive = new Array(k).fill(true);
  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => weight[b] - weight[a]);
  const limit = minDeltaE * minDeltaE;

  for (let i = 0; i < order.length; i++) {
    const a = order[i];
    if (!alive[a]) continue;
    for (let j = i + 1; j < order.length; j++) {
      const b = order[j];
      if (!alive[b]) continue;
      const dl = lab[a * 3] - lab[b * 3];
      const da = lab[a * 3 + 1] - lab[b * 3 + 1];
      const db = lab[a * 3 + 2] - lab[b * 3 + 2];
      if (dl * dl + da * da + db * db < limit) alive[b] = false;
    }
  }

  const outLab = [], outRgb = [];
  for (let c = 0; c < k; c++) {
    if (!alive[c]) continue;
    outLab.push(lab[c * 3], lab[c * 3 + 1], lab[c * 3 + 2]);
    outRgb.push(rgb[c * 3], rgb[c * 3 + 1], rgb[c * 3 + 2]);
  }
  return { lab: Float32Array.from(outLab), rgb: Uint8Array.from(outRgb) };
}

/**
 * Returns every distinct opaque color when the image has at most `limit` of
 * them. Flat artwork (logos, clipart, screenshots) is then reproduced exactly
 * instead of being approximated.
 */
export function exactPalette(rgba, pixels, alphaCut, limit, mask = null) {
  const seen = new Map();
  for (let i = 0; i < pixels; i++) {
    const p = i << 2;
    if (rgba[p + 3] < alphaCut) continue;
    if (mask && !mask[i]) continue;
    const key = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
    const hit = seen.get(key);
    if (hit === undefined) {
      if (seen.size >= limit) return null;
      seen.set(key, 1);
    } else {
      seen.set(key, hit + 1);
    }
  }
  if (!seen.size) return null;
  const keys = [...seen.keys()].sort((a, b) => seen.get(b) - seen.get(a));
  const lab = new Float32Array(keys.length * 3);
  const rgb = new Uint8Array(keys.length * 3);
  keys.forEach((key, c) => {
    const r = (key >> 16) & 255, g = (key >> 8) & 255, b = key & 255;
    rgb[c * 3] = r; rgb[c * 3 + 1] = g; rgb[c * 3 + 2] = b;
    rgbToLab(r, g, b, lab, c * 3);
  });
  return { lab, rgb };
}

/** Otsu threshold over the luminance histogram, for the two-color mode. */
export function otsuPalette(rgba, pixels, alphaCut) {
  const hist = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < pixels; i++) {
    const p = i << 2;
    if (rgba[p + 3] < alphaCut) continue;
    hist[Math.round(luma(rgba[p], rgba[p + 1], rgba[p + 2]))]++;
    total++;
  }
  if (!total) return null;

  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let wB = 0, sumB = 0, best = -1, threshold = 127;
  for (let v = 0; v < 256; v++) {
    wB += hist[v];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += v * hist[v];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; threshold = v; }
  }

  // Mean color of each side, so a blue-on-cream drawing stays blue on cream.
  const acc = [[0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < pixels; i++) {
    const p = i << 2;
    if (rgba[p + 3] < alphaCut) continue;
    const side = luma(rgba[p], rgba[p + 1], rgba[p + 2]) > threshold ? 1 : 0;
    acc[side][0] += rgba[p]; acc[side][1] += rgba[p + 1]; acc[side][2] += rgba[p + 2];
    acc[side][3]++;
  }
  const rgb = new Uint8Array(6), lab = new Float32Array(6);
  acc.forEach((a, c) => {
    const n = a[3] || 1;
    const r = Math.round(a[0] / n), g = Math.round(a[1] / n), b = Math.round(a[2] / n);
    rgb[c * 3] = r; rgb[c * 3 + 1] = g; rgb[c * 3 + 2] = b;
    rgbToLab(r, g, b, lab, c * 3);
  });
  return { lab, rgb };
}

/** Evenly spaced gray levels across the image's own luminance range. */
export function grayPalette(rgba, pixels, alphaCut, levels) {
  let lo = 255, hi = 0, any = false;
  for (let i = 0; i < pixels; i++) {
    const p = i << 2;
    if (rgba[p + 3] < alphaCut) continue;
    const y = luma(rgba[p], rgba[p + 1], rgba[p + 2]);
    if (y < lo) lo = y;
    if (y > hi) hi = y;
    any = true;
  }
  if (!any) return null;
  const k = Math.max(2, levels);
  const rgb = new Uint8Array(k * 3), lab = new Float32Array(k * 3);
  for (let c = 0; c < k; c++) {
    const v = Math.round(lo + ((hi - lo) * c) / (k - 1));
    rgb[c * 3] = v; rgb[c * 3 + 1] = v; rgb[c * 3 + 2] = v;
    rgbToLab(v, v, v, lab, c * 3);
  }
  return { lab, rgb };
}

/** Full-color palette via k-means++ / Lloyd in Lab space. */
export function colorPalette(rgba, pixels, alphaCut, maxColors, minDeltaE = 2.5, mask = null) {
  let sample = collectSample(rgba, pixels, alphaCut, mask);
  if (mask && sample.n < 64) sample = collectSample(rgba, pixels, alphaCut, null);
  if (!sample.n) return null;
  const k = Math.max(1, Math.min(maxColors, sample.n));
  const rand = mulberry32(0x9e3779b9);
  const centers = kmeansPlusPlus(sample, k, rand);
  const palette = lloyd(sample, centers, 24);
  return minDeltaE > 0 ? mergeClose(palette, minDeltaE) : { lab: palette.lab, rgb: palette.rgb };
}

/**
 * A palette built from flat areas alone can miss colors that only ever occur
 * on thin features - a one pixel wide line has no flat interior. This finds
 * pixels that are neither close to a palette entry nor on the straight line
 * between two of them (which is what an anti-aliased blend looks like) and,
 * if there are enough of them, clusters those into extra entries.
 */
export function repairPalette(rgba, pixels, alphaCut, palette, maxColors) {
  const k = palette.rgb.length / 3;
  if (k >= maxColors) return palette;

  const stride = Math.max(1, Math.floor(pixels / 60000));
  const pal = palette.lab;
  const lab = new Float32Array(3);
  const FAR = 9 * 9;          // too far from any single palette color
  const BLEND = 5 * 5;        // close enough to a blend of two of them
  const missing = [];
  let checked = 0;

  for (let i = 0; i < pixels; i += stride) {
    const p = i << 2;
    if (rgba[p + 3] < alphaCut) continue;
    checked++;
    rgbToLab(rgba[p], rgba[p + 1], rgba[p + 2], lab, 0);

    let best = Infinity;
    for (let c = 0; c < k; c++) {
      const co = c * 3;
      const dl = lab[0] - pal[co], da = lab[1] - pal[co + 1], db = lab[2] - pal[co + 2];
      const d = dl * dl + da * da + db * db;
      if (d < best) best = d;
    }
    if (best <= FAR) continue;

    let onBlend = false;
    for (let a = 0; a < k && !onBlend; a++) {
      for (let b = a + 1; b < k; b++) {
        if (segmentDistance2(lab, pal, a * 3, b * 3) <= BLEND) { onBlend = true; break; }
      }
    }
    if (!onBlend) missing.push(rgba[p], rgba[p + 1], rgba[p + 2]);
  }

  if (!checked || missing.length / 3 / checked < 0.003) return palette;

  const extraK = Math.min(maxColors - k, Math.max(1, Math.round(missing.length / 3 / 400)), 8);
  const n = missing.length / 3;
  const extraLab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    rgbToLab(missing[i * 3], missing[i * 3 + 1], missing[i * 3 + 2], extraLab, i * 3);
  }
  const sample = { lab: extraLab, rgb: Uint8Array.from(missing), n };
  const rand = mulberry32(0x5bd1e995);
  const extra = lloyd(sample, kmeansPlusPlus(sample, Math.min(extraK, n), rand), 16);

  const lab2 = new Float32Array(palette.lab.length + extra.lab.length);
  lab2.set(palette.lab);
  lab2.set(extra.lab, palette.lab.length);
  const rgb2 = new Uint8Array(palette.rgb.length + extra.rgb.length);
  rgb2.set(palette.rgb);
  rgb2.set(extra.rgb, palette.rgb.length);
  return { lab: lab2, rgb: rgb2 };
}

/** Squared distance from a Lab color to the segment between two palette entries. */
function segmentDistance2(lab, pal, a, b) {
  const ax = pal[a], ay = pal[a + 1], az = pal[a + 2];
  const bx = pal[b] - ax, by = pal[b + 1] - ay, bz = pal[b + 2] - az;
  const px = lab[0] - ax, py = lab[1] - ay, pz = lab[2] - az;
  const len2 = bx * bx + by * by + bz * bz;
  let t = len2 > 0 ? (px * bx + py * by + pz * bz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = px - t * bx, ey = py - t * by, ez = pz - t * bz;
  return ex * ex + ey * ey + ez * ez;
}
