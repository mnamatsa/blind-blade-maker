// Node check: full generate, write outputs to a folder.
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { makePlan } from "../src/plan.js";
import { generate } from "../src/export.js";
const bytes = readFileSync(fileURLToPath(new URL("../node_modules/replicad-opencascadejs/dist/replicad_single.wasm", import.meta.url)));
setOC(await opencascade({ instantiateWasm: (imports, done) => { WebAssembly.instantiate(bytes, imports).then((r) => done(r.instance)); return {}; } }));
const out = process.argv[2];
const plan = makePlan({ length: 46.5 * 25.4, bed: [256, 256, 256], spacing: 17.25 * 25.4, guides: [true, true, true], blades: +(process.argv[3] || 6), plate_gap: 1.5, margin: 6 });
const t0 = Date.now();
const r = await generate(plan, (f, m) => process.stdout.write(`${f.toFixed(2)} ${m}\n`));
console.log("ms", Date.now() - t0, "plates", r.plates.map((p) => p.length));
for (const [name, data] of r.files) { mkdirSync(`${out}/${name.split("/").slice(0, -1).join("/")}`, { recursive: true }); writeFileSync(`${out}/${name}`, data); console.log(name, data.length); }
writeFileSync(`${out}/blind-blade.zip`, Buffer.from(await r.zip.arrayBuffer()));
