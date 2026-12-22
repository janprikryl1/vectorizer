// Sub-pixel edge placement.
//
// Tracing works on the lattice between pixels, so a boundary can only ever
// land on a whole-pixel line - a traced circle carries roughly a third of a
// pixel of staircase error that no amount of smoothing can remove, because
// the information simply is not in the outline any more.
//
// An anti-aliased source still has it. A pixel that is 30 % covered by the
// foreground sits 30 % of the way along the color ramp between the two
// regions, so the ramp read across an edge says where inside the pixel that
// edge really runs. Treating the ramp as a field with the boundary at its
// half-way value, each lattice vertex is moved onto that iso-line: take the
// field value at the vertex and its gradient from the four pixels around it,
// then step along the gradient by however far it is to 0.5.
//
// The shift depends on the vertex alone - never on which region or which
// chain is asking - so shared boundaries and junctions stay welded exactly as
// they were. Vertices where more than two regions meet, and vertices on the
// image border, are left alone: the first are genuine corners, and the second
// must not be pushed across the edge of the artwork.

import { TRANSPARENT } from "./labels.js";

const LIMIT = 1;          // never move a vertex further than this (px)
const OFF_AXIS = 0.09;    // max squared distance from the A->B color axis
const EDGE = 0.08;        // a ramp value this far from 0 and 1 is a blend

const blended = (t) => t > EDGE && t < 1 - EDGE;

export function makeVertexShift(rgba, w, h, labels, palette) {
  const rgb = palette.rgb;

  // Ramp position of pixel `i` between regions `la` and `lb`: 0 is pure A,
  // 1 is pure B, NaN means some third color that does not belong on this edge.
  const ramp = (i, la, lb) => {
    const p = i << 2;
    if (la === TRANSPARENT || lb === TRANSPARENT) {
      const a = rgba[p + 3] / 255;
      return la === TRANSPARENT ? a : 1 - a;
    }
    const ar = rgb[la * 3], ag = rgb[la * 3 + 1], ab = rgb[la * 3 + 2];
    const dr = rgb[lb * 3] - ar, dg = rgb[lb * 3 + 1] - ag, db = rgb[lb * 3 + 2] - ab;
    const len2 = dr * dr + dg * dg + db * db;
    if (len2 < 1) return NaN;
    const pr = rgba[p] - ar, pg = rgba[p + 1] - ag, pb = rgba[p + 2] - ab;
    const t = (pr * dr + pg * dg + pb * db) / len2;
    const er = pr - t * dr, eg = pg - t * dg, eb = pb - t * db;
    if (er * er + eg * eg + eb * eb > len2 * OFF_AXIS) return NaN;
    return t < 0 ? 0 : t > 1 ? 1 : t;
  };

  return (x, y, out) => {
    out[0] = 0;
    out[1] = 0;
    if (x <= 0 || y <= 0 || x >= w || y >= h) return out;

    const i00 = (y - 1) * w + (x - 1), i10 = i00 + 1;
    const i01 = i00 + w, i11 = i01 + 1;
    const l00 = labels[i00], l10 = labels[i10], l01 = labels[i01], l11 = labels[i11];

    // Exactly two regions around the vertex, or there is nothing to solve for.
    const la = l00;
    let lb = -2;
    for (const l of [l10, l01, l11]) {
      if (l === la) continue;
      if (lb === -2) lb = l;
      else if (l !== lb) return out;
    }
    if (lb === -2) return out;

    const t00 = ramp(i00, la, lb), t10 = ramp(i10, la, lb);
    const t01 = ramp(i01, la, lb), t11 = ramp(i11, la, lb);
    if (Number.isNaN(t00) || Number.isNaN(t10) || Number.isNaN(t01) || Number.isNaN(t11)) {
      return out;
    }

    // Without a partially covered pixel nearby there is no sub-pixel
    // information to read: a hard-edged source (pixel art, an already
    // posterised image) keeps its edges exactly on the pixel grid.
    if (!blended(t00) && !blended(t10) && !blended(t01) && !blended(t11)) return out;

    // Bilinear field around the vertex: value at its centre, plus gradient.
    const value = (t00 + t10 + t01 + t11) / 4;
    const gx = (t10 + t11 - t00 - t01) / 2;
    const gy = (t01 + t11 - t00 - t10) / 2;
    const g2 = gx * gx + gy * gy;
    if (g2 < 1e-4) return out;

    const step = -(value - 0.5) / g2;
    let dx = step * gx, dy = step * gy;
    const len = Math.hypot(dx, dy);
    if (len > LIMIT) { dx = (dx / len) * LIMIT; dy = (dy / len) * LIMIT; }
    out[0] = dx;
    out[1] = dy;
    return out;
  };
}
