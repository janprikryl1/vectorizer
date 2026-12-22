// The whole raster -> vector pipeline, wired together.

import {
  colorPalette, exactPalette, flatMask, grayPalette, otsuPalette, repairPalette,
} from "./quantize.js";
import {
  bilateralFilter, components, despeckle, labelPixels, medianFilter, TRANSPARENT,
} from "./segment.js";
import { trace } from "./trace.js";
import { prepareChains } from "./fit.js";
import { makeVertexShift } from "./subpixel.js";
import { buildSVG } from "./svg.js";

export const DEFAULTS = {
  mode: "color",       // "color" | "gray" | "mono"
  maxColors: 16,
  detail: 0.45,        // 0 = coarse shapes, 1 = follow every pixel
  smoothing: 0.75,     // 0 = polygons, 1 = fully rounded curves
  despeckle: 8,        // minimum region area in source pixels
  denoise: 1,          // 3x3 median passes before quantizing
  keepTransparency: true,
  alphaCut: 128,
  seamFix: true,
  subpixel: true,      // place edges inside the pixel using the source anti-aliasing
  maxRegions: 60000,   // above this, despeckle is raised automatically
  maxBoundary: 1.5e6,  // same for total boundary length (~15 B of SVG each)
};

const MAX_AUTO_DESPECKLE = 4096;

/** Number of pixel edges between differently labeled pixels. */
function boundaryLength(labels, w, h) {
  let n = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (x + 1 < w && labels[i] !== labels[i + 1]) n++;
      if (y + 1 < h && labels[i] !== labels[i + w]) n++;
    }
  }
  return n;
}

const SOFT_FULL = 6;    // Lab dE at or below which a boundary is fully "soft"
const SOFT_NONE = 20;   // Lab dE from which a boundary is a real edge

/** 0 for a real edge, 1 for a boundary between two nearly equal colors. */
function makeSoftness(palette) {
  const lab = palette.lab;
  return (chain) => {
    const a = chain.labelA, b = chain.labelB;
    if (a < 0 || b < 0) return 0;          // transparency or image border
    const dl = lab[a * 3] - lab[b * 3];
    const da = lab[a * 3 + 1] - lab[b * 3 + 1];
    const db = lab[a * 3 + 2] - lab[b * 3 + 2];
    const de = Math.sqrt(dl * dl + da * da + db * db);
    return Math.min(1, Math.max(0, (SOFT_NONE - de) / (SOFT_NONE - SOFT_FULL)));
  };
}

/** Detail slider -> RDP tolerance in pixels (0.1 px up to 3 px). */
export function toleranceFor(detail) {
  const d = Math.min(1, Math.max(0, detail));
  return 0.1 * Math.pow(30, 1 - d);
}

/** Smoothing slider -> corner threshold in degrees (right angles stay sharp). */
export function cornerAngleFor(smoothing) {
  const s = Math.min(1, Math.max(0, smoothing));
  return 20 + 55 * s;
}

export function vectorize(input, options = {}, onProgress = () => {}) {
  const opts = { ...DEFAULTS, ...options };
  const { width, height } = input;
  const pixels = width * height;
  const outWidth = input.outWidth ?? width;
  const outHeight = input.outHeight ?? height;
  const t0 = performance.now();

  onProgress(0.05, "Příprava obrázku");
  let rgba = input.rgba;
  const alphaCut = opts.keepTransparency ? opts.alphaCut : 0;

  let hasTransparency = false;
  if (opts.keepTransparency) {
    for (let i = 0; i < pixels; i++) {
      if (rgba[(i << 2) + 3] < opts.alphaCut) { hasTransparency = true; break; }
    }
  }

  if (opts.denoise > 0) {
    onProgress(0.12, "Potlačení šumu");
    rgba = medianFilter(rgba, width, height, Math.min(3, opts.denoise));
    // The median clears specks; the bilateral pass then smooths the fine
    // noise in gradients that would otherwise make palette bands blotchy.
    rgba = bilateralFilter(rgba, width, height);
  }

  onProgress(0.25, "Hledání barevné palety");
  let palette = null;
  if (opts.mode === "mono") {
    palette = otsuPalette(rgba, pixels, alphaCut);
  } else if (opts.mode === "gray") {
    palette = grayPalette(rgba, pixels, alphaCut, opts.maxColors);
  } else {
    // Look for colors in flat areas only, then patch up whatever that missed.
    const flat = flatMask(rgba, width, height);
    let flatCount = 0;
    for (let i = 0; i < pixels; i++) flatCount += flat[i];
    const mask = flatCount > pixels * 0.08 ? flat : null;

    palette = exactPalette(rgba, pixels, alphaCut, opts.maxColors, mask)
      ?? colorPalette(rgba, pixels, alphaCut, opts.maxColors, 2.5, mask);
    if (palette && mask) {
      palette = repairPalette(rgba, pixels, alphaCut, palette, opts.maxColors);
    }
  }
  if (!palette || palette.rgb.length === 0) {
    throw new Error("Obrázek neobsahuje žádné neprůsvitné pixely.");
  }

  onProgress(0.4, "Přiřazování barev");
  const labels = labelPixels(rgba, width, height, palette, alphaCut);

  if (opts.despeckle > 1) {
    onProgress(0.55, "Odstraňování drobných ploch");
    despeckle(labels, width, height, opts.despeckle);
  }

  onProgress(0.65, "Skládání ploch");
  let compInfo = components(labels, width, height);

  // Memory and output size grow with the region count and with the total
  // boundary length, so a noisy image traced at full detail can exhaust the
  // tab. Coarsen the despeckle threshold until both are manageable, or give
  // up cleanly.
  const tooComplex = () =>
    compInfo.count > opts.maxRegions || boundaryLength(labels, width, height) > opts.maxBoundary;
  let minArea = Math.max(1, opts.despeckle);
  const startArea = minArea;
  while (tooComplex() && minArea < MAX_AUTO_DESPECKLE) {
    minArea = Math.min(MAX_AUTO_DESPECKLE, Math.max(2, minArea * 2));
    onProgress(0.65, "Zjednodušování příliš složitého obrázku");
    despeckle(labels, width, height, minArea);
    compInfo = components(labels, width, height);
  }
  if (tooComplex()) {
    throw new Error(
      "Obrázek je na vektorizaci příliš složitý. Zkus zapnout potlačení šumu nebo snížit počet barev.",
    );
  }

  onProgress(0.75, "Trasování obrysů");
  const { chains, regions } = trace(compInfo.comp, compInfo, width, height);

  const shift = opts.subpixel
    ? makeVertexShift(rgba, width, height, labels, palette)
    : null;

  onProgress(0.88, "Vyhlazování křivek");
  prepareChains(chains, {
    tolerance: toleranceFor(opts.detail),
    smoothing: Math.min(1, Math.max(0, opts.smoothing)),
    cornerAngle: cornerAngleFor(opts.smoothing),
    shift,
    softness: makeSoftness(palette),
  });

  onProgress(0.95, "Generování SVG");
  const built = buildSVG({
    width, height, outWidth, outHeight,
    palette, regions, chains,
    hasTransparency,
    seamFix: opts.seamFix,
  });

  let transparentPixels = 0;
  if (hasTransparency) {
    for (let i = 0; i < pixels; i++) if (labels[i] === TRANSPARENT) transparentPixels++;
  }

  onProgress(1, "Hotovo");
  return {
    svg: built.svg,
    stats: {
      width, height, outWidth, outHeight,
      colors: built.colors.length,
      palette: built.colors,
      paths: built.pathCount,
      regions: regions.length,
      chains: chains.length,
      bytes: built.svg.length,
      transparentPixels,
      despeckleUsed: minArea,
      despeckleRaised: minArea > startArea,
      ms: Math.round(performance.now() - t0),
    },
  };
}
