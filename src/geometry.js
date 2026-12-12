// Piece solids with replicad (OpenCascade WASM): a port of build_piece in blade.py.
// Design frame: X along the blade, Y across, Z up through the crown.
import { draw, makeBox, makeCompound } from "replicad";
import { ribPositions } from "./plan.js";

function band(P, r1, r2, y0, y1, x0, x1) {
  const z = (r, y) => Math.sqrt(r * r - y * y) + P.zc;
  const ym = (y0 + y1) / 2;
  return draw([y0, z(r1, y0)])
    .threePointsArcTo([y1, z(r1, y1)], [ym, z(r1, ym)])
    .lineTo([y1, z(r2, y1)])
    .threePointsArcTo([y0, z(r2, y0)], [ym, z(r2, ym)])
    .close().sketchOnPlane("YZ", x0).extrude(x1 - x0);
}

function poly(pts) {
  let pen = draw(pts[0]);
  for (const p of pts.slice(1)) pen = pen.lineTo(p);
  return pen.close();
}

const prismXY = (pts, z0, h) => poly(pts).sketchOnPlane("XY", z0).extrude(h);

function fuse(body, tool) { const r = body.fuse(tool); body.delete(); tool.delete(); return r; }
function cut(body, tool) { const r = body.cut(tool); body.delete(); tool.delete(); return r; }

export function buildPiece(plan, k) {
  const P = plan.params, L = plan.length, J = plan.joints, n = plan.pieces.length;
  const R = P.R, W = P.W;
  const x0 = k === 0 ? 0 : J[k - 1], x1 = k === n - 1 ? L : J[k] - P.gap;
  let body = band(P, R, R + P.t, -W / 2, W / 2, x0, x1);
  let fence = null;
  if (k > 0) {                                   // closed sleeve with collar
    const j = J[k - 1];
    const outer = band(P, R - P.c - P.ts, R + P.t + P.c + P.ts, -W / 2, W / 2, j - P.Ls, j + P.collar);
    const chan = band(P, R - P.c, R + P.t + P.c, -(W / 2 - P.ts), W / 2 - P.ts, j - P.Ls - 1, j);
    body = fuse(body, cut(outer, chan));
  }
  for (const xr of ribPositions(plan, k)) body = fuse(body, band(P, R - P.rib_h, R + 0.1, -W / 2, W / 2, xr, xr + P.rib_w));
  if (k < n - 1) {                               // narrowed plug with hook window, breakaway fence
    const j = J[k], yi = W / 2 - P.ts - P.c;
    body = cut(body, makeBox([j - P.Ls - P.gap, yi, -10], [j, yi + P.ts + P.c + 1, 10]));
    body = cut(body, makeBox([j - P.Ls - P.gap, -W / 2 - 1, -10], [j, -W / 2 - 1 + P.ts + P.c + 1, 10]));
    body = cut(body, prismXY([
      [j - P.hx - P.hook_len - 0.5, P.hy0 - 0.3], [j - P.hx + 0.3, P.hy0 - 0.3], [j - P.hx + 0.3, P.hy1 + 0.3],
      [j - P.hx - P.hook_len / 2 - 0.1, P.hy1 + 0.3 + (P.hook_len + 0.8) / 2], [j - P.hx - P.hook_len - 0.5, P.hy1 + 0.3],
    ], -10, 20));
    fence = band(P, R, R + P.t, -W / 2, -(W / 2 - P.ts - P.c + P.fence_gap), j - P.Ls - P.gap + P.fence_x, j - P.gap);
  }
  for (const xs of plan.pieces[k].slots) {       // hex slot + 45 deg slit to the -Y edge
    const hw = P.hole_w / 2, hl = P.hole_l / 2;
    body = cut(body, prismXY([[xs - hw, -(hl - hw)], [xs, -hl], [xs + hw, -(hl - hw)], [xs + hw, hl - hw], [xs, hl], [xs - hw, hl - hw]], -10, 20));
    const a = P.slit_ang * Math.PI / 180, s2 = P.slit / 2, e = xs + hw;
    body = cut(body, prismXY([
      [e - 0.9 + s2 * Math.sin(a), P.slit_y + 0.9 * Math.tan(a) + s2 * Math.cos(a)],
      [e + (P.slit_y + s2 / Math.cos(a) + W / 2 + 2) / Math.tan(a), -(W / 2 + 2)],
      [e + (P.slit_y - s2 / Math.cos(a) + W / 2 + 2) / Math.tan(a), -(W / 2 + 2)],
      [e - 0.9 - s2 * Math.sin(a), P.slit_y + 0.9 * Math.tan(a) - s2 * Math.cos(a)],
    ], -10, 20));
  }
  if (k > 0) {                                   // tongue in the sleeve top wall, hook, sloped underside
    const j = J[k - 1], xc = j - P.Ls / 2, a0 = P.ty0, s = P.tslit, r2 = Math.SQRT2, w2 = P.wt / 2;
    body = cut(body, prismXY([
      [xc - w2 - s, a0], [xc - w2, a0], [xc - w2, a0 + P.Lt - w2], [xc, a0 + P.Lt], [xc + w2, a0 + P.Lt - w2],
      [xc + w2, a0], [xc + w2 + s, a0], [xc + w2 + s, a0 + P.Lt - w2 + s * (r2 - 1)], [xc, a0 + P.Lt + s * r2],
      [xc - w2 - s, a0 + P.Lt - w2 + s * (r2 - 1)],
    ], P.crown - P.c / 2, P.t + P.c + P.ts + 2));
    const ztop = P.crown + P.t + P.c + 0.1, zbot = P.crown + P.t - P.hook;
    // XZ plane: local (x, z), normal -Y; offset -hy1 puts it at y = hy1, extrusion runs to hy0
    const hook = poly([[j - P.hx - P.hook_len, ztop], [j - P.hx, ztop], [j - P.hx, zbot], [j - P.hx - 1, zbot]])
      .sketchOnPlane("XZ", -P.hy1).extrude(P.hy1 - P.hy0);
    body = fuse(body, hook);
    const y0 = P.hy0 - 0.01;
    const cham = poly([[y0, P.crown + P.t + P.c - 0.1], [y0, P.crown + P.t - P.hook - 0.1], [y0 + P.c + 0.1 + P.hook, P.crown + P.t - P.hook - 0.1]])
      .sketchOnPlane("YZ", j - P.hx - P.hook_len - 0.1).extrude(P.hook_len + 0.2);
    body = cut(body, cham);
  }
  return fence ? makeCompound([body, fence]) : body;
}

// Design frame -> print frame: standing on the -Y edge, length along +X, centred, z from 0.
// Returns the shape plus the 4x4 (row-major) matrix taking print-local back to design.
export function toPrint(shape, plan, k) {
  const P = plan.params, x0 = plan.pieces[k].x0;
  let s = shape.clone().rotate(90, [0, 0, 0], [1, 0, 0]).translate([-x0, 0, P.W / 2]);   // (x,y,z) -> (x,-z,y)
  const [mn, mx] = s.boundingBox.bounds;
  const bx = -(mn[0] + mx[0]) / 2, by = -(mn[1] + mx[1]) / 2, bz = -mn[2];
  s = s.translate([bx, by, bz]);
  const b = [bx - x0, by, P.W / 2 + bz];
  const matrix = [[1, 0, 0, -b[0]], [0, 0, 1, -b[2]], [0, -1, 0, b[1]], [0, 0, 0, 1]];
  return { shape: s, matrix, length: mx[0] - mn[0], thick: mx[1] - mn[1], height: mx[2] - mn[2] };
}
