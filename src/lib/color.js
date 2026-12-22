// Color space helpers. Clustering happens in CIELAB so that color distance
// roughly matches what the eye perceives; output colors stay in sRGB.

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const EPS = 216 / 24389;
const KAPPA = 24389 / 27;

function labTransfer(t) {
  return t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116;
}

/** sRGB bytes -> CIELAB (D65), written into out[o..o+2]. */
export function rgbToLab(r, g, b, out, o = 0) {
  const rl = LIN[r], gl = LIN[g], bl = LIN[b];
  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl;
  const z = (0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl) / 1.08883;
  const fx = labTransfer(x), fy = labTransfer(y), fz = labTransfer(z);
  out[o] = 116 * fy - 16;
  out[o + 1] = 500 * (fx - fy);
  out[o + 2] = 200 * (fy - fz);
  return out;
}

const HEX = [];
for (let i = 0; i < 256; i++) HEX.push(i.toString(16).padStart(2, "0"));

export function toHex(r, g, b) {
  return "#" + HEX[r] + HEX[g] + HEX[b];
}

/** Perceived luminance (0..255), used by the grayscale and two-color modes. */
export function luma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
