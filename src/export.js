// In-browser outputs: STL, plain 3MF plates, STEP and a zip of everything (port of export.py).
import { exportSTEP, measureVolume } from "replicad";
import { buildPiece, toPrint } from "./geometry.js";

const enc = new TextEncoder();

// ------------------------------------------------------------------ zip (store or deflate)

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function zip(files) {   // files: [[name, Uint8Array | string]]
  const parts = [], central = [];
  let off = 0;
  for (const [name, data0] of files) {
    const data = typeof data0 === "string" ? enc.encode(data0) : data0;
    const nm = enc.encode(name), crc = crc32(data);
    const def = await deflate(data);
    const useDef = def && def.length < data.length;
    const body = useDef ? def : data, method = useDef ? 8 : 0;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, method, true);
    h.setUint32(14, crc, true); h.setUint32(18, body.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, body);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(10, method, true);
    c.setUint32(16, crc, true); c.setUint32(20, body.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true);
    c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + body.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)]);
}

// ------------------------------------------------------------------ meshes

export function meshOf(shape, tolerance = 0.01, angularTolerance = 0.1) {
  const m = shape.mesh({ tolerance, angularTolerance });
  return { vertices: Float32Array.from(m.vertices), triangles: Uint32Array.from(m.triangles) };
}

export function stl(mesh, name = "piece") {
  const { vertices: v, triangles: t } = mesh, n = t.length / 3;
  const buf = new ArrayBuffer(84 + 50 * n), dv = new DataView(buf);
  new Uint8Array(buf, 0, 80).set(enc.encode(name).slice(0, 80));
  dv.setUint32(80, n, true);
  let o = 84;
  for (let i = 0; i < n; i++) {
    const a = t[3 * i] * 3, b = t[3 * i + 1] * 3, c = t[3 * i + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const ln = Math.hypot(nx, ny, nz) || 1;
    const vals = [nx / ln, ny / ln, nz / ln, v[a], v[a + 1], v[a + 2], v[b], v[b + 1], v[b + 2], v[c], v[c + 1], v[c + 2]];
    for (const x of vals) { dv.setFloat32(o, x, true); o += 4; }
    o += 2;
  }
  return new Uint8Array(buf);
}

export async function threeMF(meshes, items) {   // meshes: Map key -> {name, mesh}; items: [{piece, theta, x, y}]
  const ids = new Map([...meshes.keys()].map((k, i) => [k, i + 1]));
  const out = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">', ' <resources>'];
  for (const [k, { name, mesh }] of meshes) {
    const v = mesh.vertices, t = mesh.triangles, s = [];
    s.push(`  <object id="${ids.get(k)}" name="${name}" type="model"><mesh><vertices>`);
    for (let i = 0; i < v.length; i += 3) s.push(`<vertex x="${v[i].toFixed(5)}" y="${v[i + 1].toFixed(5)}" z="${v[i + 2].toFixed(5)}"/>`);
    s.push("</vertices><triangles>");
    for (let i = 0; i < t.length; i += 3) s.push(`<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`);
    s.push("</triangles></mesh></object>");
    out.push(s.join("\n"));
  }
  out.push(" </resources>", " <build>");
  for (const it of items) {
    const c = Math.cos(it.theta), s = Math.sin(it.theta);
    out.push(`  <item objectid="${ids.get(it.piece)}" transform="${c.toFixed(9)} ${s.toFixed(9)} 0 ${(-s).toFixed(9)} ${c.toFixed(9)} 0 0 0 1 ${it.x.toFixed(4)} ${it.y.toFixed(4)} 0"/>`);
  }
  out.push(" </build>", "</model>");
  return zip([
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
    ["_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
    ["3D/3dmodel.model", out.join("\n")],
  ]);
}

// ------------------------------------------------------------------ plates

export function layout(items, bed, margin, gap, theta) {
  const X0 = margin, X1 = bed[0] - margin, Y0 = margin, Y1 = bed[1] - margin;
  const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
  const u = [Math.cos(theta), Math.sin(theta)], n = [-u[1], u[0]];
  const dmax = (Math.abs(n[0]) * (X1 - X0) + Math.abs(n[1]) * (Y1 - Y0)) / 2;
  const chord = (d) => {
    let lo = -1e9, hi = 1e9;
    for (const [p, ui, a, b] of [[cx + d * n[0], u[0], X0, X1], [cy + d * n[1], u[1], Y0, Y1]]) {
      if (Math.abs(ui) < 1e-12) { if (p < a - 1e-9 || p > b + 1e-9) return null; continue; }
      const t0 = (a - p) / ui, t1 = (b - p) / ui;
      lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
    }
    return hi > lo ? [lo, hi] : null;
  };
  const left = [...items], plates = [];
  while (left.length) {
    const placed = [];
    let d = -dmax;
    while (left.length && d <= dmax) {
      let hit = null;
      for (const it of left) {
        if (d + it.thick > dmax + 1e-9) continue;
        const c0 = chord(d), c1 = chord(d + it.thick);
        if (c0 && c1) {
          const lo = Math.max(c0[0], c1[0]), hi = Math.min(c0[1], c1[1]);
          if (hi - lo >= it.length) { hit = [it, (lo + hi) / 2]; break; }
        }
      }
      if (!hit) { d += 0.5; continue; }
      const [it, t] = hit, dc = d + it.thick / 2;
      placed.push({ piece: it.piece, theta, x: cx + dc * n[0] + t * u[0], y: cy + dc * n[1] + t * u[1] });
      left.splice(left.indexOf(it), 1);
      d += it.thick + gap;
    }
    if (!placed.length) throw new Error("A piece does not fit on the print bed.");
    plates.push(placed);
  }
  return plates;
}

export function plateAngle(plan) {
  const m = plan.margin, X = plan.bed[0] - 2 * m, Y = plan.bed[1] - 2 * m;
  if (!plan.diagonal) return X >= Y ? 0 : Math.PI / 2;
  const P = plan.params, thick = Math.max(P.sleeve_thick, P.slat_thick);
  const longest = Math.max(...plan.pieces.map((p) => p.length));
  let best = -1, thBest = 0;
  for (let i = 0; i <= 90; i++) {
    const th = i * Math.PI / 180;
    const ln = Math.min((X - thick * Math.sin(th)) / Math.max(Math.cos(th), 1e-9), (Y - thick * Math.cos(th)) / Math.max(Math.sin(th), 1e-9));
    if (ln >= longest) return th;
    if (ln > best) { best = ln; thBest = th; }
  }
  return thBest;
}

// ------------------------------------------------------------------ everything

const COLORS = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2", "#edc948", "#b07aa1", "#ff9da7", "#9c755f", "#bab0ac"];

function readme(plan, info) {
  const L = plan.length, n = info.length;
  const f = (a) => a.map((x) => x.toFixed(1)).join(", ") || "-";
  return `Blind blade - ${(L / 25.4).toFixed(3)} in (${L.toFixed(1)} mm), ${n} pieces per blade, ${plan.blades} blade(s)

Pieces (print length):
${info.map((p) => `  Piece${p.index}: ${p.length.toFixed(1)} mm`).join("\n")}
Joints at ${f(plan.joints)} mm from the left end.
Cords at ${f(plan.cords)} mm; guide-string slots at ${f(plan.cords.filter((_, i) => plan.guides[i]))} mm.

Files
  stl/PieceN.stl      one of each piece, already standing on its edge (print as is)
  plate_N.3mf         full plates with every copy placed (open in Bambu Studio / Orca / Prusa)
  pieces.step         one of each piece in print orientation
  plates.step         all plates side by side
  assembly.step       one assembled blade

Printing: pieces stand on the long edge; the thin strip under each plug is a breakaway
support - snap it off after printing.  0.4 mm nozzle, 2 walls.

Assembly
  1. Lay out pieces 1..${n} left to right, curve facing the same way, slits on the same edge.
  2. Push each plug straight into the next piece's sleeve until the tab clicks into its window.
  3. Press each guide string through its 45 deg slit into the slot.
`;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

export async function generate(plan, progress = () => {}) {
  const n = plan.pieces.length;
  const design = [], local = [], info = [];
  for (let k = 0; k < n; k++) {
    progress(0.03 + 0.55 * k / n, `Building piece ${k + 1} of ${n}`);
    await tick();
    const s = buildPiece(plan, k);
    const pr = toPrint(s, plan, k);
    design.push(s);
    local.push(pr.shape);
    info.push({ index: k + 1, length: pr.length, thick: pr.thick, height: pr.height, volume: measureVolume(s), assembly_matrix: pr.matrix });
  }
  progress(0.6, "Meshing");
  await tick();
  const files = [], meshes = [], previews = [];
  for (let k = 0; k < n; k++) {
    const m = meshOf(local[k]);
    meshes.push(m);
    previews.push(meshOf(local[k], 0.03, 0.2));
    files.push([`stl/Piece${k + 1}.stl`, stl(m, `Piece${k + 1}`)]);
  }
  progress(0.7, "Laying out plates");
  await tick();
  const theta = plateAngle(plan);
  const items = [];
  for (let k = 0; k < n; k++) for (let b = 0; b < plan.blades; b++) items.push({ piece: k, length: info[k].length, thick: info[k].thick });
  const plates = layout(items, plan.bed, plan.margin, plan.plate_gap, theta);
  for (let p = 0; p < plates.length; p++) {
    const used = new Map([...new Set(plates[p].map((it) => it.piece))].sort((a, b) => a - b).map((k) => [k, { name: `Piece${k + 1}`, mesh: meshes[k] }]));
    files.push([`plate_${p + 1}.3mf`, new Uint8Array(await (await threeMF(used, plates[p])).arrayBuffer())]);
  }
  progress(0.8, "Writing STEP files");
  await tick();
  const step = async (cfg) => new Uint8Array(await exportSTEP(cfg, { unit: "mm" }).arrayBuffer());
  let y = 0;
  files.push(["pieces.step", await step(local.map((s, k) => {
    const sh = s.clone().translate([0, y + info[k].thick / 2, 0]);
    y += info[k].thick + 3;
    return { shape: sh, name: `Piece${k + 1}`, color: COLORS[k % COLORS.length] };
  }))]);
  await tick();
  const count = {}, cfg = [];
  plates.forEach((pl, p) => pl.forEach((it) => {
    count[it.piece] = (count[it.piece] || 0) + 1;
    cfg.push({ shape: local[it.piece].clone().rotate(it.theta * 180 / Math.PI, [0, 0, 0], [0, 0, 1]).translate([it.x + p * (plan.bed[0] + 40), it.y, 0]),
      name: `Plate${p + 1}_Piece${it.piece + 1}_${count[it.piece]}`, color: COLORS[it.piece % COLORS.length] });
  }));
  files.push(["plates.step", await step(cfg)]);
  cfg.forEach((c) => c.shape.delete());
  files.push(["assembly.step", await step(design.map((s, k) => ({ shape: s, name: `Piece${k + 1}`, color: COLORS[k % COLORS.length] })))]);
  files.push(["README.txt", readme(plan, info)]);
  progress(0.95, "Packing");
  await tick();
  const order = (f) => [".txt", ".step", ".3mf", ".stl"].findIndex((e) => f.endsWith(e));
  files.sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0], undefined, { numeric: true }));
  const all = await zip(files);
  for (const s of [...design, ...local]) s.delete();
  progress(1, "Done");
  return { info, plates, theta, files, zip: all, previews };
}
