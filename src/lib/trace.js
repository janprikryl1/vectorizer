// Contour tracing on the pixel "crack" grid (the lattice of lines between
// pixels), done in a way that neighbouring regions end up sharing the exact
// same boundary geometry:
//
//   1. every crack between two different regions is collected,
//   2. cracks are grouped into chains that run from one junction (a lattice
//      vertex where 3+ regions meet) to the next,
//   3. each region's outline is then expressed as an ordered list of chains.
//
// Because a chain is simplified and smoothed only once and both regions on
// its sides reference that same result, the finished SVG has no hairline
// seams and no overlaps between adjacent shapes.

import { OUTSIDE, TRANSPARENT } from "./labels.js";

export { OUTSIDE };

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

export function trace(comp, compInfo, w, h) {
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : comp[y * w + x]);

  const hStride = w;              // horizontal crack (x,y) spans vertex (x,y)->(x+1,y)
  const vStride = w + 1;          // vertical crack (x,y) spans vertex (x,y)->(x,y+1)
  const chainH = new Int32Array(w * (h + 1)).fill(-1);
  const chainV = new Int32Array((w + 1) * h).fill(-1);

  const hasH = (x, y) => x >= 0 && x < w && y >= 0 && y <= h && at(x, y - 1) !== at(x, y);
  const hasV = (x, y) => y >= 0 && y < h && x >= 0 && x <= w && at(x - 1, y) !== at(x, y);

  // --- lattice vertices -----------------------------------------------------
  const degree = (x, y) => {
    let d = 0;
    if (hasV(x, y - 1)) d++;
    if (hasV(x, y)) d++;
    if (hasH(x - 1, y)) d++;
    if (hasH(x, y)) d++;
    return d;
  };
  const isCorner = (x, y) => (x === 0 || x === w) && (y === 0 || y === h);
  // Image corners are forced junctions so they never get rounded off.
  const isJunction = (x, y) => isCorner(x, y) || degree(x, y) !== 2;

  /** Cracks meeting at a vertex, as [type, x, y] triples (type 0 = H, 1 = V). */
  const incident = (x, y, out) => {
    let n = 0;
    if (hasV(x, y - 1)) { out[n++] = 1; out[n++] = x; out[n++] = y - 1; }
    if (hasV(x, y)) { out[n++] = 1; out[n++] = x; out[n++] = y; }
    if (hasH(x - 1, y)) { out[n++] = 0; out[n++] = x - 1; out[n++] = y; }
    if (hasH(x, y)) { out[n++] = 0; out[n++] = x; out[n++] = y; }
    return n / 3;
  };

  const chainIdOf = (type, x, y) => (type === 0 ? chainH[x + y * hStride] : chainV[x + y * vStride]);
  const setChainId = (type, x, y, id) => {
    if (type === 0) chainH[x + y * hStride] = id;
    else chainV[x + y * vStride] = id;
  };
  /** The endpoint of a crack that is not (fromX,fromY). */
  const otherEnd = (type, cx, cy, fromX, fromY) => {
    if (type === 0) return fromX === cx ? [cx + 1, cy] : [cx, cy];
    return fromY === cy ? [cx, cy + 1] : [cx, cy];
  };

  // --- step 1 + 2: build chains --------------------------------------------
  const chains = [];
  const buf = new Int32Array(12);

  const walkChain = (type0, cx0, cy0, startX, startY, stopAtStart) => {
    // Own scratch buffer: the caller is iterating over its own incident list.
    const local = new Int32Array(12);
    const pts = [startX, startY];
    let type = type0, cx = cx0, cy = cy0;
    let [vx, vy] = otherEnd(type, cx, cy, startX, startY);
    setChainId(type, cx, cy, chains.length);
    pts.push(vx, vy);

    for (;;) {
      if (stopAtStart ? vx === startX && vy === startY : isJunction(vx, vy)) break;
      const n = incident(vx, vy, local);
      let nextType = -1, nx = 0, ny = 0;
      for (let i = 0; i < n; i++) {
        const t = local[i * 3], bx = local[i * 3 + 1], by = local[i * 3 + 2];
        if (t === type && bx === cx && by === cy) continue;
        nextType = t; nx = bx; ny = by;
        break;
      }
      if (nextType === -1) break;
      type = nextType; cx = nx; cy = ny;
      if (chainIdOf(type, cx, cy) !== -1) break; // safety net against loops
      setChainId(type, cx, cy, chains.length);
      [vx, vy] = otherEnd(type, cx, cy, vx, vy);
      pts.push(vx, vy);
    }

    if (stopAtStart) pts.length -= 2; // closed chains keep no duplicate endpoint
    // The two components a chain separates are the same along its whole
    // length (it ends where a third one joins); -1 is outside the image.
    const sideA = type0 === 0 ? at(cx0, cy0 - 1) : at(cx0 - 1, cy0);
    const sideB = at(cx0, cy0);
    chains.push({
      pts: Float64Array.from(pts),
      closed: stopAtStart,
      labelA: sideA < 0 ? OUTSIDE : compInfo.compLabel[sideA],
      labelB: sideB < 0 ? OUTSIDE : compInfo.compLabel[sideB],
    });
  };

  // Chains that start and end at junctions.
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x <= w; x++) {
      if (!isJunction(x, y)) continue;
      const n = incident(x, y, buf);
      for (let i = 0; i < n; i++) {
        const t = buf[i * 3], cx = buf[i * 3 + 1], cy = buf[i * 3 + 2];
        if (chainIdOf(t, cx, cy) === -1) walkChain(t, cx, cy, x, y, false);
      }
    }
  }
  // Whatever is left forms closed loops without a single junction on them.
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x < w; x++) {
      if (hasH(x, y) && chainH[x + y * hStride] === -1) walkChain(0, x, y, x, y, true);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x <= w; x++) {
      if (hasV(x, y) && chainV[x + y * vStride] === -1) walkChain(1, x, y, x, y, true);
    }
  }

  // --- step 3: outline of every region as a chain sequence ------------------
  const visH = new Uint8Array(w * (h + 1));
  const visV = new Uint8Array((w + 1) * h);

  const stepCrack = (x, y, d) => {
    switch (d) {
      case 0: return [0, x, y];
      case 1: return [1, x, y];
      case 2: return [0, x - 1, y];
      default: return [1, x, y - 1];
    }
  };
  const seen = (x, y, d) => {
    const [t, cx, cy] = stepCrack(x, y, d);
    const bit = d === 0 || d === 1 ? 1 : 2;
    return t === 0 ? (visH[cx + cy * hStride] & bit) !== 0 : (visV[cx + cy * vStride] & bit) !== 0;
  };
  const mark = (x, y, d) => {
    const [t, cx, cy] = stepCrack(x, y, d);
    const bit = d === 0 || d === 1 ? 1 : 2;
    if (t === 0) visH[cx + cy * hStride] |= bit;
    else visV[cx + cy * vStride] |= bit;
  };

  // Pixel diagonally ahead-right / ahead-left of a walk arriving at (x,y).
  const aheadRight = (x, y, d) => {
    switch (d) {
      case 0: return at(x, y);
      case 1: return at(x - 1, y);
      case 2: return at(x - 1, y - 1);
      default: return at(x, y - 1);
    }
  };
  const aheadLeft = (x, y, d) => {
    switch (d) {
      case 0: return at(x, y - 1);
      case 1: return at(x, y);
      case 2: return at(x - 1, y);
      default: return at(x - 1, y - 1);
    }
  };

  const contourOf = (sx, sy, sd, id) => {
    const verts = [];
    const stepChains = [];
    let x = sx, y = sy, d = sd;
    do {
      mark(x, y, d);
      const [t, cx, cy] = stepCrack(x, y, d);
      stepChains.push(t === 0 ? chainH[cx + cy * hStride] : chainV[cx + cy * vStride]);
      verts.push(x, y);
      x += DX[d]; y += DY[d];
      // Keep the region on the right: turn right when it falls away, left when
      // it wraps around, otherwise carry straight on.
      if (aheadRight(x, y, d) !== id) d = (d + 1) & 3;
      else if (aheadLeft(x, y, d) === id) d = (d + 3) & 3;
    } while (!(x === sx && y === sy && d === sd));

    return buildContour(verts, stepChains, chains);
  };

  const regions = [];
  for (let c = 0; c < compInfo.count; c++) {
    if (compInfo.compLabel[c] === TRANSPARENT) continue;
    const from = compInfo.compStart[c], to = compInfo.compStart[c + 1];
    const contours = [];
    for (let k = from; k < to; k++) {
      const i = compInfo.compPixels[k];
      const x = i % w, y = (i - x) / w;
      if (at(x, y - 1) !== c && !seen(x, y, 0)) contours.push(contourOf(x, y, 0, c));
      if (at(x, y + 1) !== c && !seen(x + 1, y + 1, 2)) contours.push(contourOf(x + 1, y + 1, 2, c));
    }
    if (contours.length) {
      regions.push({
        label: compInfo.compLabel[c],
        size: compInfo.compSize[c],
        contours,
      });
    }
  }

  return { chains, regions };
}

/** Splits a traced outline into runs of chains, with traversal direction. */
function buildContour(verts, stepChains, chains) {
  const n = stepChains.length;
  let start = 0;
  for (let i = 0; i < n; i++) {
    if (stepChains[i] !== stepChains[(i - 1 + n) % n]) { start = i; break; }
  }

  const runs = [];
  let i = 0;
  while (i < n) {
    const idx = (start + i) % n;
    const cid = stepChains[idx];
    let len = 1;
    while (len < n && stepChains[(start + i + len) % n] === cid) len++;
    const chain = chains[cid];
    const v0x = verts[idx * 2], v0y = verts[idx * 2 + 1];
    const nIdx = (idx + 1) % n;
    const v1x = verts[nIdx * 2], v1y = verts[nIdx * 2 + 1];
    const p = chain.pts;
    let rev;
    if (chain.closed) {
      // A closed chain can be entered at any of its vertices; orientation is
      // what decides whether this region sees it as an outline or as a hole.
      const m = p.length / 2;
      let k = 0;
      for (let q = 0; q < m; q++) {
        if (p[q * 2] === v0x && p[q * 2 + 1] === v0y) { k = q; break; }
      }
      const nx = p[((k + 1) % m) * 2], ny = p[((k + 1) % m) * 2 + 1];
      rev = !(nx === v1x && ny === v1y);
    } else {
      rev = !(p[0] === v0x && p[1] === v0y && p[2] === v1x && p[3] === v1y);
    }
    runs.push({ chain: cid, rev });
    i += len;
  }
  return runs;
}
