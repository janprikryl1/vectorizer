// Polyline simplification (Ramer-Douglas-Peucker) and curve fitting.
// Every chain is processed exactly once, so the two regions that share it get
// byte-identical path data.

/** RDP over pts[from..to] (inclusive, stride 2); pushes kept indices to out. */
function rdp(pts, from, to, tol2, out) {
  const stack = [from, to];
  const keep = new Uint8Array((to - from) / 2 + 1);
  keep[0] = 1;
  keep[keep.length - 1] = 1;

  while (stack.length) {
    const b = stack.pop(), a = stack.pop();
    if (b - a <= 2) continue;
    const ax = pts[a], ay = pts[a + 1];
    const bx = pts[b], by = pts[b + 1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1, worstD = -1;

    for (let i = a + 2; i < b; i += 2) {
      const px = pts[i] - ax, py = pts[i + 1] - ay;
      let d;
      if (len2 === 0) {
        d = px * px + py * py;
      } else {
        let t = (px * dx + py * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - t * dx, ey = py - t * dy;
        d = ex * ex + ey * ey;
      }
      if (d > worstD) { worstD = d; worst = i; }
    }

    if (worstD > tol2) {
      keep[(worst - from) / 2] = 1;
      stack.push(a, worst, worst, b);
    }
  }

  for (let i = 0; i < keep.length; i++) if (keep[i]) out.push(from + i * 2);
}

function simplifyOpen(pts, tol) {
  const kept = [];
  rdp(pts, 0, pts.length - 2, tol * tol, kept);
  return gather(pts, kept);
}

function simplifyClosed(pts, tol) {
  const n = pts.length / 2;
  if (n < 4) return Float64Array.from(pts);
  // Two anchors (an arbitrary point and the one farthest from it) split the
  // loop into two open polylines that RDP can handle.
  let far = 0, farD = -1;
  for (let i = 1; i < n; i++) {
    const dx = pts[i * 2] - pts[0], dy = pts[i * 2 + 1] - pts[1];
    const d = dx * dx + dy * dy;
    if (d > farD) { farD = d; far = i; }
  }
  const rolled = new Float64Array(pts.length + 2);
  rolled.set(pts);
  rolled[pts.length] = pts[0];
  rolled[pts.length + 1] = pts[1];

  const kept = [];
  rdp(rolled, 0, far * 2, tol * tol, kept);
  const kept2 = [];
  rdp(rolled, far * 2, pts.length, tol * tol, kept2);
  kept.pop();                 // shared anchor
  kept.push(...kept2);
  kept.pop();                 // duplicated first point
  const out = gather(rolled, kept);
  return out.length >= 6 ? out : Float64Array.from(pts);
}

function gather(pts, idx) {
  const out = new Float64Array(idx.length * 2);
  for (let i = 0; i < idx.length; i++) {
    out[i * 2] = pts[idx[i]];
    out[i * 2 + 1] = pts[idx[i] + 1];
  }
  return out;
}

/**
 * Marks points whose turn is sharper than cornerAngle (degrees).
 *
 * The arms of the turn have to be long enough to count: leftover single-pixel
 * staircase steps also turn by 90 degrees, and treating those as corners is
 * what makes a traced circle come out as a saw blade. Really sharp turns
 * (spikes, letter serifs) are kept whatever their arm length.
 */
const MIN_ARM = 1.6;          // shorter arms are staircase steps, not corners
const SOFT_ARM = 6;           // extra arm length needed on the softest boundary
const SOFT_TOLERANCE = 2;     // softest boundary: three times the tolerance

function findCorners(pts, closed, cornerAngle, minArm = MIN_ARM) {
  const n = pts.length / 2;
  const corner = new Uint8Array(n);
  const limit = Math.cos((cornerAngle * Math.PI) / 180);
  const always = Math.cos((135 * Math.PI) / 180);

  for (let i = 0; i < n; i++) {
    const prev = i === 0 ? (closed ? n - 1 : -1) : i - 1;
    const next = i === n - 1 ? (closed ? 0 : -1) : i + 1;
    if (prev < 0 || next < 0) { corner[i] = 1; continue; }
    const ax = pts[i * 2] - pts[prev * 2], ay = pts[i * 2 + 1] - pts[prev * 2 + 1];
    const bx = pts[next * 2] - pts[i * 2], by = pts[next * 2 + 1] - pts[i * 2 + 1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la === 0 || lb === 0) { corner[i] = 1; continue; }
    const cos = (ax * bx + ay * by) / (la * lb);
    if (cos >= limit) continue;
    if (cos < always || (la >= minArm && lb >= minArm)) corner[i] = 1;
  }
  return corner;
}

function num(v) {
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
}

/**
 * Builds the SVG command string for one chain, starting at its first point.
 * Tangents are centred differences, so reversing the point order produces the
 * very same curve.
 */
function fragment(pts, corner, closed, strength) {
  const n = pts.length / 2;
  const tx = new Float64Array(n), ty = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = i === 0 ? (closed ? n - 1 : 0) : i - 1;
    const next = i === n - 1 ? (closed ? 0 : n - 1) : i + 1;
    let dx = pts[next * 2] - pts[prev * 2];
    let dy = pts[next * 2 + 1] - pts[prev * 2 + 1];
    const l = Math.hypot(dx, dy);
    if (l > 0) { dx /= l; dy /= l; }
    tx[i] = dx; ty[i] = dy;
  }

  let out = "";
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % n;
    const x0 = pts[i * 2], y0 = pts[i * 2 + 1];
    const x1 = pts[j * 2], y1 = pts[j * 2 + 1];
    const sx = x1 - x0, sy = y1 - y0;
    const len = Math.hypot(sx, sy);
    if (len === 0) continue;

    const endI = !closed && i === 0;
    const endJ = !closed && j === n - 1;
    const sharpI = corner[i] || endI;
    const sharpJ = corner[j] || endJ;

    if ((sharpI && sharpJ) || strength <= 0) {
      out += "L" + num(x1) + " " + num(y1);
      continue;
    }
    const d = (len / 3) * strength;
    const o1x = sharpI ? sx / len : tx[i];
    const o1y = sharpI ? sy / len : ty[i];
    const o2x = sharpJ ? sx / len : tx[j];
    const o2y = sharpJ ? sy / len : ty[j];
    out +=
      "C" + num(x0 + o1x * d) + " " + num(y0 + o1y * d) +
      " " + num(x1 - o2x * d) + " " + num(y1 - o2y * d) +
      " " + num(x1) + " " + num(y1);
  }
  if (closed) out += "Z";
  return out;
}

/**
 * Moves every lattice vertex of a chain by its sub-pixel offset. The offset is
 * a function of the vertex, so a chain shared by two regions shifts the same
 * way for both of them and junctions keep meeting exactly.
 */
function shiftPoints(pts, shift, out) {
  const moved = new Float64Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    shift(pts[i], pts[i + 1], out);
    moved[i] = pts[i] + out[0];
    moved[i + 1] = pts[i + 1] + out[1];
  }
  return moved;
}

/**
 * Simplifies and curve-fits every chain once, caching the forward and the
 * reversed command strings.
 */
export function prepareChains(chains, {
  tolerance, smoothing, cornerAngle, shift = null, softness = null,
}) {
  const out = [0, 0];
  for (const chain of chains) {
    // A boundary between two barely different colors (bands in a sky
    // gradient) is drawn by noise, pixel by pixel. Its exact course is
    // invisible, but its staircase is not - so the softer the boundary, the
    // looser the fit and the longer a step must be to count as a corner.
    const soft = softness ? softness(chain) : 0;
    const tol = tolerance * (1 + SOFT_TOLERANCE * soft);
    const src = shift ? shiftPoints(chain.pts, shift, out) : chain.pts;
    const pts = chain.closed
      ? simplifyClosed(src, tol)
      : simplifyOpen(src, tol);
    const corner = findCorners(pts, chain.closed, cornerAngle, MIN_ARM + SOFT_ARM * soft);
    const n = pts.length / 2;
    const rp = new Float64Array(pts.length);
    const rc = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      rp[i * 2] = pts[(n - 1 - i) * 2];
      rp[i * 2 + 1] = pts[(n - 1 - i) * 2 + 1];
      rc[i] = corner[n - 1 - i];
    }
    chain.geom = pts;
    chain.fwd = fragment(pts, corner, chain.closed, smoothing);
    chain.rev = fragment(rp, rc, chain.closed, smoothing);
    chain.startFwd = [pts[0], pts[1]];
    chain.startRev = [rp[0], rp[1]];
    chain.endFwd = chain.closed ? chain.startFwd : [pts[pts.length - 2], pts[pts.length - 1]];
    chain.endRev = chain.closed ? chain.startRev : [rp[rp.length - 2], rp[rp.length - 1]];
  }
  return chains;
}

/** Path data for one region: every contour becomes a closed subpath. */
export function regionPath(region, chains) {
  let d = "";
  for (const runs of region.contours) {
    const first = chains[runs[0].chain];
    const start = runs[0].rev ? first.startRev : first.startFwd;
    d += "M" + num(start[0]) + " " + num(start[1]);
    for (const run of runs) {
      const chain = chains[run.chain];
      d += run.rev ? chain.rev : chain.fwd;
    }
    if (!d.endsWith("Z")) d += "Z";
  }
  return d;
}
