// Blind Blade Maker, browser-only: plan + CAD (replicad / OpenCascade WASM) + preview + downloads.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { makePlan, estimateVolume, INCH, MATERIALS, FIL_AREA } from "./plan.js";
import { generate } from "./export.js";

const $ = (id) => document.getElementById(id);
const COLORS = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2", "#edc948", "#b07aa1", "#ff9da7", "#9c755f", "#bab0ac"];
let units = "in";
let guides = [];
let gaps = [];          // custom spacing: mm from the left end to cord 1, then cord to cord
let middle = false;     // symmetric mode: a cord exactly in the middle
let guideMid = true;
let plan = null;
let kernelReady = false;
let material = "PLA";
let lastJob = null;     // {volume per blade (mm3, from CAD), blades}

// grams and metres of 1.75 mm filament for a volume in mm3
const filament = (mm3) => ({ g: mm3 / 1000 * MATERIALS[material], m: mm3 / FIL_AREA / 1000 });

$("material").addEventListener("click", (e) => {
  const m = e.target.dataset.m;
  if (!m) return;
  material = m;
  for (const b of $("material").children) b.classList.toggle("on", b.dataset.m === m);
  render();
  showExact();
});

function showExact() {
  if (!lastJob) return;
  const one = filament(lastJob.volume), all = filament(lastJob.volume * lastJob.blades);
  $("exact").textContent = `Filament from the CAD model: ${one.g.toFixed(1)} g ${material} per blade, ` +
    `${all.g.toFixed(0)} g (${all.m.toFixed(1)} m of 1.75 mm) for ${lastJob.blades} blade(s), plus brim and purge.`;
}

// ------------------------------------------------------------------ CAD kernel

async function wasmBytes() {
  const el = document.getElementById("wasm-gz");
  if (el) {                                   // single-file build: gzip + base64 inside the page
    const bin = Uint8Array.from(atob(el.textContent.trim()), (c) => c.charCodeAt(0));
    const s = new Blob([bin]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  const r = await fetch("replicad_single.wasm");
  if (!r.ok) throw new Error(`replicad_single.wasm: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

(async () => {
  try {
    const bytes = await wasmBytes();
    const oc = await opencascade({
      instantiateWasm: (imports, done) => { WebAssembly.instantiate(bytes, imports).then((r) => done(r.instance)); return {}; },
      print: () => {}, printErr: () => {},
    });
    setOC(oc);
    kernelReady = true;
    $("kernel").textContent = "CAD kernel ready. Everything runs on this computer; nothing is uploaded.";
  } catch (e) {
    $("kernel").textContent = `Could not load the CAD kernel: ${e.message}`;
  }
  render();
})();

// ------------------------------------------------------------------ form

const fmt = (mm) => units === "in" ? `${(mm / INCH).toFixed(3)} in` : `${mm.toFixed(1)} mm`;
const toMM = (v) => units === "in" ? v * INCH : v;
const fromMM = (mm) => units === "in" ? +(mm / INCH).toFixed(4) : +mm.toFixed(2);
// Typed lengths: "17.25", "17 1/4", "17-1/4", "3/8" (fractions mainly for inches); NaN if not a number
function parseLen(s) {
  const m = String(s).trim().replace(",", ".").match(/^(?:(\d+(?:\.\d*)?|\.\d+)(?:\s+|-)?)?(?:(\d+)\s*\/\s*(\d+))?$/);
  if (!m || (!m[1] && !m[2])) return NaN;
  const whole = m[1] ? parseFloat(m[1]) : 0;
  const frac = m[2] ? +m[2] / +m[3] : 0;
  return m[3] === "0" ? NaN : whole + frac;
}
const lenOf = (el) => { const v = parseLen(el.value); el.classList.toggle("bad", !Number.isFinite(v)); return v; };
// clicking into a length selects it, so typing replaces the value (the mouseup would otherwise drop the selection)
let justFocused = null;
document.addEventListener("focusin", (e) => { if (e.target.matches?.("input.len")) { e.target.select(); justFocused = e.target; } });
document.addEventListener("mouseup", (e) => { if (e.target === justFocused) e.preventDefault(); justFocused = null; });

const even = () => $("even").checked;
const sym = () => !even() && $("sym").checked;
const lengthMM = () => toMM(parseLen($("length").value));
const leftPositions = () => { let x = 0; return gaps.map((g) => (x += g)); };

function request() {
  const num = (id) => parseFloat($(id).value);
  const params = {};
  for (const k of ["W", "t", "crown", "Ls", "c", "slit", "rib_pitch", "hole_l", "hole_w"]) {
    const v = num(k);
    if (Number.isFinite(v)) params[k] = v;
  }
  const req = {
    length: toMM(lenOf($("length"))), spacing: toMM(lenOf($("spacing"))),
    count: parseInt($("count").value) || 0, guides,
    bed: [num("bx"), num("by"), num("bz")], margin: num("margin"), plate_gap: num("pgap"),
    diagonal: $("diagonal").checked, blades: parseInt($("blades").value) || 1, params,
  };
  if (sym()) {               // left half as entered, optional middle cord, right half mirrored
    const L = lengthMM(), left = leftPositions();
    req.positions = [...left, ...(middle ? [L / 2] : []), ...left.map((x) => L - x).reverse()];
    req.guides = [...guides, ...(middle ? [guideMid] : []), ...[...guides].reverse()];
  } else if (!even()) {
    req.positions = leftPositions();
  }
  return req;
}

$("printer").addEventListener("change", () => {
  const v = $("printer").value;
  if (v !== "custom") [$("bx").value, $("by").value, $("bz").value] = v.split(",");
  replan();
});
for (const id of ["bx", "by", "bz"]) $(id).addEventListener("input", () => { $("printer").value = "custom"; });

$("units").addEventListener("click", (e) => {
  const u = e.target.dataset.u;
  if (!u || u === units) return;
  for (const id of ["length", "spacing"]) {
    const v = parseLen($(id).value);
    if (Number.isFinite(v)) $(id).value = u === "mm" ? +(v * INCH).toFixed(2) : +(v / INCH).toFixed(4);
  }
  units = u;
  for (const b of $("units").children) b.classList.toggle("on", b.dataset.u === u);
  for (const s of document.querySelectorAll(".u")) s.textContent = u;
  buildCordRows();
  render();
});

$("even").addEventListener("change", () => {
  if (!even() && plan?.cords?.length) {       // start the custom list from the current even layout
    gaps = plan.cords.map((x, i) => x - (i ? plan.cords[i - 1] : 0));
  }
  buildCordRows();
  replan();
});

$("sym").addEventListener("change", () => {
  const L = lengthMM(), xs = leftPositions(), gs = [...guides];
  if ($("sym").checked) {              // keep the cords on the left half, remember a middle one
    const keep = xs.map((x, i) => [x, gs[i] ?? true]).filter(([x]) => x < L / 2 - 1);
    const mid = xs.findIndex((x) => Math.abs(x - L / 2) <= 1);
    middle = mid >= 0;
    if (middle) guideMid = gs[mid] ?? true;
    gaps = keep.map(([x], i) => x - (i ? keep[i - 1][0] : 0));
    guides = keep.map(([, g]) => g);
  } else {                             // expand the mirror into a plain custom list
    const full = [...xs, ...(middle ? [L / 2] : []), ...xs.map((x) => L - x).reverse()];
    guides = [...gs, ...(middle ? [guideMid] : []), ...gs.reverse()];
    gaps = full.map((x, i) => x - (i ? full[i - 1] : 0));
  }
  buildCordRows();
  replan();
});

$("addcord").addEventListener("click", () => {
  const L = lengthMM();
  const used = gaps.reduce((a, b) => a + b, 0);
  const room = (sym() ? L / 2 : L) - used;
  gaps.push(Math.max(25.4, Math.min(gaps[gaps.length - 1] || room / 2, room / 2)));
  guides.push(true);
  buildCordRows();
  replan();
});

let timer = 0;
function replan() { clearTimeout(timer); timer = setTimeout(doPlan, 120); }
document.querySelectorAll("input:not(#even):not(#sym)").forEach((el) => el.addEventListener("input", replan));
document.querySelectorAll("input[type=checkbox]:not(#even):not(#sym)").forEach((el) => el.addEventListener("change", replan));

function doPlan() {
  try { plan = makePlan(request()); } catch (e) { plan = { errors: [e.message] }; }
  if (even()) buildCordRows();
  render();
}

// ------------------------------------------------------------------ cords

function buildCordRows() {
  const box = $("cords");
  box.innerHTML = "";
  $("evenrow").hidden = !even();
  $("cordfoot").hidden = even();
  $("symrow").hidden = even();
  $("mirror").hidden = !sym();
  const xs = even() ? (plan?.cords || []) : leftPositions();
  xs.forEach((x, i) => {
    if (guides[i] === undefined) guides[i] = true;
    const row = document.createElement("div");
    row.className = "cord";
    const tick = `<input type="checkbox" title="Guide string through a slot" ${guides[i] ? "checked" : ""}>`;
    if (even()) {
      row.innerHTML = `${tick}<b>Cord ${i + 1}</b><span class="pos">${fmt(x)} from the left end</span><span class="muted">${guides[i] ? "guide string" : "ladder only"}</span>`;
    } else {
      row.classList.add("custom");
      row.innerHTML = `${tick}<b>Cord ${i + 1}</b><span class="pos">at ${fmt(x)}</span><button class="x" title="Remove cord" type="button">&times;</button><span class="gap"><input class="len" type="text" inputmode="decimal" autocomplete="off" value="${fromMM(gaps[i])}"> ${units} from ${i ? `cord ${i}` : "the left end"}</span>`;
      const inp = row.querySelector(".gap input");
      inp.addEventListener("input", () => {
        const v = lenOf(inp);
        if (Number.isFinite(v) && v > 0) { gaps[i] = toMM(v); updateCustomLabels(); replan(); }
      });
      inp.addEventListener("keydown", (e) => {        // Enter moves on to the next distance
        if (e.key !== "Enter") return;
        const all = [...$("cords").querySelectorAll(".gap input")];
        (all[all.indexOf(inp) + 1] || inp).focus();
      });
      row.querySelector(".x").addEventListener("click", () => {
        if (gaps.length <= 1) return;
        if (i + 1 < gaps.length) gaps[i + 1] += gaps[i];   // keep the cords after it in place
        gaps.splice(i, 1); guides.splice(i, 1);
        buildCordRows(); replan();
      });
    }
    row.querySelector("input[type=checkbox]").addEventListener("change", (e) => { guides[i] = e.target.checked; replan(); });
    box.appendChild(row);
  });
  guides.length = xs.length;
  if (sym()) {                         // the optional middle cord
    const row = document.createElement("div");
    row.className = "cord";
    row.innerHTML = `<input type="checkbox" class="mid" title="Cord in the middle" ${middle ? "checked" : ""}><b>Middle cord</b>
      <span class="pos">at ${fmt(lengthMM() / 2)}</span>
      <label class="muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" class="g" ${guideMid ? "checked" : ""} ${middle ? "" : "disabled"}> guide string</label>`;
    row.querySelector(".mid").addEventListener("change", (e) => { middle = e.target.checked; buildCordRows(); replan(); });
    row.querySelector(".g").addEventListener("change", (e) => { guideMid = e.target.checked; replan(); });
    box.appendChild(row);
  }
  updateCustomLabels();
}

function updateCustomLabels() {
  if (even()) return;
  const rows = $("cords").children, L = lengthMM();
  const xs = leftPositions();
  xs.forEach((x, i) => { const p = rows[i]?.querySelector(".pos"); if (p) p.textContent = `at ${fmt(x)}`; });
  const last = xs[xs.length - 1] ?? 0;
  if (sym()) {
    const mp = rows[xs.length]?.querySelector(".pos");
    if (mp) mp.textContent = `at ${fmt(L / 2)}`;
    $("rest").textContent = xs.length ? `${fmt(L / 2 - last)} from cord ${xs.length} to the centre` : "";
    const right = xs.map((x) => L - x).reverse();
    const first = xs.length + (middle ? 1 : 0);
    $("mirror").textContent = right.length
      ? `Mirrored on the right: ${right.map((x, i) => `cord ${first + i + 1} at ${fmt(x)}`).join(", ")}.`
      : "";
  } else {
    $("rest").textContent = xs.length ? `${fmt(L - last)} from cord ${xs.length} to the right end` : "";
  }
}

// ------------------------------------------------------------------ plan view

function render() {
  const p = plan;
  if (!p) return;
  const msgs = $("msgs");
  msgs.innerHTML = "";
  for (const e of p.errors || []) msgs.insertAdjacentHTML("beforeend", `<div class="err">${e}</div>`);
  for (const w of p.warnings || []) msgs.insertAdjacentHTML("beforeend", `<div class="warn">${w}</div>`);
  $("go").disabled = !kernelReady || !!(p.errors && p.errors.length) || !p.pieces || busy;
  if (!p.pieces) return;
  updateCustomLabels();
  const n = p.pieces.length;
  const longest = Math.max(...p.pieces.map((q) => q.length));
  const fil = filament(estimateVolume(p) * p.blades);
  $("stats").innerHTML = [
    [n, "pieces per blade"], [n * p.blades, "pieces in total"],
    [`${longest.toFixed(1)} mm`, "longest piece"], [`${p.Lmax.toFixed(1)} mm`, "longest that fits the bed"],
    [fmt(p.length), "blade length"],
    [`≈ ${fil.g < 100 ? fil.g.toFixed(1) : fil.g.toFixed(0)} g`, `${material}, ${fil.m.toFixed(1)} m of filament`],
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join("");
  drawDiagram(p);
  $("pieces").querySelector("tbody").innerHTML = p.pieces.map((q) => `<tr><td>Piece ${q.index}</td><td>${q.length.toFixed(1)} mm</td>
    <td>${[q.sleeve ? "sleeve" : "", q.plug ? "plug" : ""].filter(Boolean).join(" + ") || "-"}</td>
    <td>${q.slots.length ? q.slots.map(fmt).join(", ") : "-"}</td></tr>`).join("");
}

function drawDiagram(p) {
  const svg = $("diagram");
  const w = svg.clientWidth || 800, pad = 12, L = p.length;
  const sx = (x) => pad + (x / L) * (w - 2 * pad);
  let s = "";
  p.pieces.forEach((q, i) => {
    const y = i % 2 ? 34 : 16;
    s += `<rect x="${sx(q.x0)}" y="${y}" width="${Math.max(1, sx(q.x1) - sx(q.x0))}" height="16" rx="3" fill="${COLORS[i % COLORS.length]}" opacity=".85"/>`;
    s += `<text x="${(sx(q.x0) + sx(q.x1)) / 2}" y="${y + 12}" text-anchor="middle" style="fill:#fff;font-weight:600">${q.index}</text>`;
  });
  (p.cords || []).forEach((x, i) => {
    const g = p.guides[i];
    s += `<line x1="${sx(x)}" x2="${sx(x)}" y1="6" y2="62" stroke="currentColor" stroke-width="${g ? 2 : 1}" stroke-dasharray="${g ? "" : "3 3"}" opacity="${g ? .9 : .5}"/>`;
    if (g) s += `<rect x="${sx(x) - 3}" y="2" width="6" height="8" rx="2" fill="currentColor"/>`;
  });
  s += `<line x1="${pad}" x2="${w - pad}" y1="74" y2="74" stroke="currentColor" opacity=".3"/>`;
  s += `<text x="${pad}" y="90">0</text><text x="${w - pad}" y="90" text-anchor="end">${fmt(L)}</text>`;
  s += `<text x="${w / 2}" y="90" text-anchor="middle">solid lines: guide-string slots, dashed: ladder only</text>`;
  svg.innerHTML = s;
  svg.style.color = getComputedStyle(document.body).color;
}
new ResizeObserver(() => plan && plan.pieces && drawDiagram(plan)).observe($("diagram"));

// ------------------------------------------------------------------ generate

let busy = false;
let urls = [];

$("go").addEventListener("click", async () => {
  if (!plan || plan.errors?.length) return;
  busy = true;
  $("go").disabled = true;
  $("job").hidden = false;
  $("files").innerHTML = "";
  const jobPlan = plan;
  try {
    const r = await generate(jobPlan, (f, m) => setProgress(f, m));
    setProgress(1, `Done: ${jobPlan.pieces.length} pieces per blade, ${r.plates.length} plate(s).`);
    lastJob = { volume: r.info.reduce((a, q) => a + q.volume, 0), blades: jobPlan.blades };
    showExact();
    showFiles(r);
    showPreview(r, jobPlan);
  } catch (e) {
    console.error(e);
    setProgress(0, `Error: ${e.message || e}`);
  }
  busy = false;
  render();
});

function setProgress(f, msg) {
  $("barfill").style.width = `${Math.round(f * 100)}%`;
  $("jobmsg").textContent = msg;
}

function showFiles(r) {
  urls.forEach(URL.revokeObjectURL);
  urls = [];
  const link = (name, blob, main) => {
    const u = URL.createObjectURL(blob);
    urls.push(u);
    return `<a class="${main ? "main" : ""}" href="${u}" download="${name.split("/").pop()}">${main ? "Download everything (.zip)" : name.replace("stl/", "")}</a>`;
  };
  const order = (f) => [".3mf", ".step", ".stl", ".txt"].findIndex((e) => f.endsWith(e));
  const files = [...r.files].sort((a, b) => order(a[0]) - order(b[0]));
  $("files").innerHTML = link("blind-blade.zip", r.zip, true) + files.map(([n, d]) => link(n, new Blob([d]))).join("");
}

// ------------------------------------------------------------------ 3D preview

let three = null;

function initThree() {
  const host = $("viewer");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(1, 2, 1.5);
  scene.add(sun);
  const world = new THREE.Group();
  world.rotation.x = -Math.PI / 2;          // CAD Z-up -> three Y-up
  scene.add(world);
  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(host);
  resize();
  renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
  three = { renderer, scene, camera, controls, world, geoms: [] };
}

function fit() {
  const { camera, controls, world } = three;
  const sphere = new THREE.Box3().setFromObject(world).getBoundingSphere(new THREE.Sphere());
  const fov = THREE.MathUtils.degToRad(camera.fov) / 2;
  const dist = sphere.radius / Math.sin(Math.min(fov, Math.atan(Math.tan(fov) * camera.aspect))) * 1.05;
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(0.35, 0.75, 0.9).normalize(), dist);
  camera.near = dist / 100; camera.far = dist * 10;
  camera.updateProjectionMatrix();
}

function showPreview(r, p) {
  if (!three) initThree();
  $("hint").hidden = true;
  three.geoms.forEach((g) => g.dispose());
  three.geoms = r.previews.map((m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.vertices, 3));
    g.setIndex(new THREE.BufferAttribute(m.triangles, 1));
    const ng = g.toNonIndexed();               // flat shading, crisp edges
    ng.computeVertexNormals();
    g.dispose();
    return ng;
  });
  const views = $("views");
  views.innerHTML = "";
  const btns = [["Assembled blade", () => showAssembled(r)], ["Pieces", () => showPieces(r)],
    ...r.plates.map((pl, i) => [`Plate ${i + 1} (${pl.length})`, () => showPlate(r, p, i)])];
  const seg = document.createElement("div");
  seg.className = "seg";
  btns.forEach(([t, fn], i) => {
    const b = document.createElement("button");
    b.textContent = t;
    b.addEventListener("click", () => { for (const x of seg.children) x.classList.remove("on"); b.classList.add("on"); fn(); });
    if (i === 0) b.classList.add("on");
    seg.appendChild(b);
  });
  views.appendChild(seg);
  showAssembled(r);
}

const mesh = (k) => new THREE.Mesh(three.geoms[k], new THREE.MeshStandardMaterial({ color: COLORS[k % COLORS.length], roughness: 0.55, metalness: 0.05 }));

function showAssembled(r) {
  three.world.clear();
  r.info.forEach((q, k) => {
    const o = mesh(k), a = q.assembly_matrix;
    o.matrixAutoUpdate = false;
    o.matrix.set(...a[0], ...a[1], ...a[2], ...a[3]);
    three.world.add(o);
  });
  fit();
}

function showPieces(r) {
  three.world.clear();
  let y = 0;
  r.info.forEach((q, k) => {
    const o = mesh(k);
    o.position.set(0, y + q.thick / 2, 0);
    y += q.thick + 12;
    three.world.add(o);
  });
  fit();
}

function showPlate(r, p, i) {
  three.world.clear();
  const [X, Y] = p.bed;
  const bed = new THREE.Mesh(new THREE.BoxGeometry(X, Y, 1), new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.9 }));
  bed.position.set(X / 2, Y / 2, -0.5);
  three.world.add(bed);
  const grid = new THREE.GridHelper(Math.max(X, Y), Math.round(Math.max(X, Y) / 20), 0x667080, 0x50565e);
  grid.rotation.x = Math.PI / 2;
  grid.position.set(X / 2, Y / 2, 0.01);
  three.world.add(grid);
  for (const it of r.plates[i]) {
    const o = mesh(it.piece);
    o.rotation.z = it.theta;
    o.position.set(it.x, it.y, 0);
    three.world.add(o);
  }
  fit();
}

doPlan();
