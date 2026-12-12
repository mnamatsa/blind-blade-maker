// Joint planning and parameters: a port of blade.py (make_plan / plan_joints).
export const INCH = 25.4;

export const DEFAULTS = {
  W: 25.4, t: 0.8, crown: 1.75, Ls: 30, collar: 2, c: 0.2, ts: 1.2, gap: 0.3,
  hole_l: 6, hole_w: 3, slit: 0.4, slit_ang: 45, slit_y: 0, wt: 5, tslit: 0.6,
  hook: 0.4, hook_len: 3, ty0: -8, Lt: 11, rib_h: 0.8, rib_w: 1.2, rib_pitch: 32,
  fence_gap: 0.2, fence_x: 0.3,
};

export function params(over = {}) {
  const P = { ...DEFAULTS };
  for (const [k, v] of Object.entries(over)) if (k in DEFAULTS && Number.isFinite(+v)) P[k] = +v;
  P.R = (P.W * P.W / 4 + P.crown * P.crown) / (2 * P.crown);
  P.zc = P.crown - P.R;
  P.hx = P.Ls / 2 - P.wt / 2 + 0.5;
  P.hy1 = P.ty0 + P.Lt - P.wt / 2 - 0.3;
  P.hy0 = P.hy1 - 3;
  P.slit_jog = P.hole_w / 2 + P.W / 2 + P.slit_y + P.slit;
  P.end_len = P.rib_w;
  const rin = P.R - P.c - P.ts, rout = P.R + P.t + P.c + P.ts;
  P.sleeve_thick = rout - Math.sqrt(rin * rin - P.W * P.W / 4);
  const rr = P.R - P.rib_h;
  P.slat_thick = (P.R + P.t) - Math.sqrt(rr * rr - P.W * P.W / 4);
  return P;
}

export function maxPieceLength(bed, margin, diagonal, thick) {
  const X = bed[0] - 2 * margin, Y = bed[1] - 2 * margin;
  let best = Math.max(X, Y);
  if (diagonal) {
    for (let i = 1; i < 90; i++) {
      const th = i * Math.PI / 180;
      const l1 = (X - thick * Math.sin(th)) / Math.cos(th);
      const l2 = (Y - thick * Math.cos(th)) / Math.sin(th);
      best = Math.max(best, Math.min(l1, l2));
    }
  }
  return best;
}

export const cordPositions = (L, s, n) => Array.from({ length: n }, (_, i) => L / 2 + (i - (n - 1) / 2) * s);

export function autoCordCount(L, s, minEnd = INCH) {
  if (s <= 0) return 1;
  return Math.max(1, Math.floor((L - 2 * minEnd) / s + 1e-9) + 1);
}

function pieceLengths(L, J, P) {
  const n = J.length + 1, out = [];
  for (let k = 0; k < n; k++) {
    const a = k === 0 ? 0 : J[k - 1] - P.Ls;
    const b = k === n - 1 ? L : J[k] - P.gap;
    out.push(b - a);
  }
  return out;
}

function forbidden(slots, P) {
  return slots.map((xs) => [xs - P.hole_w / 2 - 4 - P.collar - 4, xs + P.slit_jog + 4 + P.Ls + P.gap + 4]);
}

export function planJoints(L, slots, Lmax, P) {
  const over = P.Ls - P.gap;
  const minMid = P.Ls + P.gap + P.collar + 20;
  const loJ = P.Ls + P.gap + P.end_len + 10, hiJ = L - P.collar - P.end_len - 10;
  if (L <= Lmax) return [];
  if (Lmax <= over) throw new Error("Print bed is too small for the joint overlap.");
  const n0 = Math.max(2, Math.ceil((L - over) / (Lmax - over) - 1e-9));
  const g0 = Math.ceil(loJ), M = Math.max(0, Math.floor(hiJ) - g0 + 1);
  const grid = Float64Array.from({ length: M }, (_, i) => g0 + i);
  const ok = new Uint8Array(M).fill(1);
  for (const [a, b] of forbidden(slots, P)) for (let i = 0; i < M; i++) if (grid[i] > a && grid[i] < b) ok[i] = 0;
  const INF = 1e18;
  const dmin = Math.ceil(minMid), dmax = Math.floor(Lmax - P.Ls + P.gap);
  for (let nn = n0; nn < n0 + 8; nn++) {
    const m = nn - 1, target = (L + m * over) / nn;
    let cost = new Float64Array(M);
    for (let i = 0; i < M; i++) {
      const l1 = grid[i] - P.gap;
      cost[i] = ok[i] && l1 <= Lmax ? (l1 - target) ** 2 : INF;
    }
    const backs = [];
    for (let s = 0; s < m - 1; s++) {
      const nw = new Float64Array(M).fill(INF), arg = new Int32Array(M).fill(-1);
      for (let d = dmin; d <= dmax && d < M; d++) {
        const step = (d + P.Ls - P.gap - target) ** 2;
        for (let i = d; i < M; i++) {
          const c = cost[i - d] + step;
          if (c < nw[i]) { nw[i] = c; arg[i] = i - d; }
        }
      }
      for (let i = 0; i < M; i++) if (!ok[i]) nw[i] = INF;
      cost = nw;
      backs.push(arg);
    }
    let bi = -1, bv = INF;
    for (let i = 0; i < M; i++) {
      const last = L - grid[i] + P.Ls;
      if (last > Lmax || cost[i] >= INF) continue;
      const v = cost[i] + (last - target) ** 2;
      if (v < bv) { bv = v; bi = i; }
    }
    if (bi < 0) continue;
    const idx = [bi];
    for (let s = backs.length - 1; s >= 0; s--) idx.push(backs[s][idx[idx.length - 1]]);
    return idx.reverse().map((i) => grid[i]);
  }
  throw new Error("No joint layout fits: try a bigger bed, the diagonal, or fewer guide-string slots near joints.");
}

export function makePlan(req) {
  const P = params(req.params || {});
  const L = +req.length, bed = req.bed.map(Number);
  const margin = +(req.margin ?? 6), diagonal = !!req.diagonal, spacing = +req.spacing;
  // custom: positions from the left end (uneven spacing); otherwise evenly spaced, centred
  const custom = Array.isArray(req.positions) && req.positions.length;
  const xs = custom ? req.positions.map(Number).sort((a, b) => a - b)
    : cordPositions(L, spacing, (+req.count | 0) || autoCordCount(L, spacing));
  const count = xs.length;
  const guides = [...(req.guides || []), ...Array(count).fill(true)].slice(0, count);
  const warnings = [], errors = [];
  if (!(L > 0) || !(custom || spacing > 0) || bed.some((v) => !(v > 0))) errors.push("Enter a length, a cord spacing and the print volume.");
  if (xs.some((x) => !Number.isFinite(x))) errors.push("Every cord needs a distance.");
  for (let i = 1; i < count; i++) if (xs[i] - xs[i - 1] < 20) errors.push(`Cords ${i} and ${i + 1} are closer than 20 mm.`);
  if (bed[2] < P.W) errors.push(`Print height ${bed[2].toFixed(0)} mm is less than the blade width ${P.W.toFixed(1)} mm (pieces print on edge).`);
  const thick = Math.max(P.sleeve_thick, P.slat_thick);
  const Lmax = maxPieceLength(bed, margin, diagonal, thick);
  const slots = xs.filter((_, i) => guides[i]);
  const endMin = P.end_len + 4 + P.hole_w / 2 + 4;
  for (const x of xs) if (x < endMin || x > L - P.slit_jog - 8) errors.push(`Cord at ${x.toFixed(1)} mm is too close to an end of the blade.`);
  let J = [];
  if (!errors.length) {
    try {
      J = req.joints?.length ? [...req.joints].map(Number).sort((a, b) => a - b) : planJoints(L, slots, Lmax, P);
    } catch (e) { errors.push(e.message); }
  }
  const lengths = errors.length ? [] : pieceLengths(L, J, P);
  lengths.forEach((ln, i) => { if (ln > Lmax + 1e-6) errors.push(`Piece ${i + 1} is ${ln.toFixed(1)} mm, longer than the ${Lmax.toFixed(1)} mm the bed allows.`); });
  for (const [a, b] of forbidden(slots, P)) for (const j of J) if (a < j && j < b) errors.push(`Joint at ${j.toFixed(1)} mm overlaps a cord slot.`);
  const pieces = lengths.map((ln, k) => {
    const x0 = k === 0 ? 0 : J[k - 1] - P.Ls, x1 = k === lengths.length - 1 ? L : J[k] - P.gap;
    return { index: k + 1, x0, x1, length: ln, slots: slots.filter((x) => x0 <= x && x <= x1), sleeve: k > 0, plug: k < lengths.length - 1 };
  });
  return {
    length: L, bed, margin, diagonal, Lmax, spacing, count, custom: !!custom, cords: xs, guides, joints: J, pieces,
    blades: Math.max(1, +req.blades | 0), plate_gap: +(req.plate_gap ?? 2), params: P, warnings, errors,
  };
}

export const MATERIALS = { PLA: 1.24, PETG: 1.27, ABS: 1.04 };   // g/cm3
export const FIL_AREA = Math.PI * 0.875 ** 2;                    // 1.75 mm filament, mm2

// Area of the arc band between radii r1 < r2, cut by the vertical lines y = -w/2 and y = w/2
function bandArea(r1, r2, w) {
  const G = (r, y) => (y * Math.sqrt(r * r - y * y) + r * r * Math.asin(y / r)) / 2;
  return 2 * (G(r2, w / 2) - G(r1, w / 2));
}

// Approximate solid volume of one blade (mm3) from the plan, before any CAD is built
export function estimateVolume(plan) {
  const P = plan.params, R = P.R, W = P.W, n = plan.pieces.length;
  if (!n) return 0;
  const slat = bandArea(R, R + P.t, W);
  const plugTrim = bandArea(R, R + P.t, W) - bandArea(R, R + P.t, 2 * (W / 2 - P.ts - P.c));
  const outer = bandArea(R - P.c - P.ts, R + P.t + P.c + P.ts, W);
  const chan = bandArea(R - P.c, R + P.t + P.c, W - 2 * P.ts);
  const rib = bandArea(R - P.rib_h, R, W);
  const fence = (bandArea(R, R + P.t, W) - bandArea(R, R + P.t, 2 * (W / 2 - P.ts - P.c + P.fence_gap))) / 2;
  let v = slat * (plan.length - (n - 1) * P.gap);
  v += (n - 1) * ((outer - chan) * P.Ls + outer * P.collar - slat * P.collar - plugTrim * (P.Ls + P.gap) + fence * (P.Ls - P.fence_x));
  for (let k = 0; k < n; k++) v += rib * P.rib_w * ribPositions(plan, k).length;
  return v;
}

export function ribPositions(plan, k) {
  const P = plan.params, L = plan.length, J = plan.joints, n = plan.pieces.length;
  const a = k === 0 ? P.end_len : J[k - 1] + P.collar;
  const b = k === n - 1 ? L - P.end_len : J[k] - P.Ls - P.gap;
  const cuts = plan.pieces[k].slots.map((xs) => [xs - P.hole_w / 2, xs + P.slit_jog]).sort((p, q) => p[0] - q[0]);
  const segs = [];
  let cur = a;
  for (const [lo, hi] of cuts) { segs.push([cur, lo]); cur = hi; }
  segs.push([cur, b]);
  const out = [];
  for (const [lo0, hi0] of segs) {
    const lo = lo0 + 4, ln = hi0 - 4 - lo;
    if (ln < P.rib_w + 2) continue;
    const N = Math.max(1, Math.round(ln / P.rib_pitch) - 1);
    for (let i = 1; i <= N; i++) out.push(lo + ln * i / (N + 1) - P.rib_w / 2);
  }
  if (k === 0) out.push(0);
  if (k === n - 1) out.push(L - P.rib_w);
  return out.sort((p, q) => p - q);
}
