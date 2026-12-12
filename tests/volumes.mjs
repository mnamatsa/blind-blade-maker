// Node check: rebuild the SolidCraft blade (same joints) and compare volumes.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import opencascade from "replicad-opencascadejs";
import { setOC, measureVolume } from "replicad";
import { makePlan } from "../src/plan.js";
import { buildPiece, toPrint } from "../src/geometry.js";
const bytes = readFileSync(fileURLToPath(new URL("../node_modules/replicad-opencascadejs/dist/replicad_single.wasm", import.meta.url)));
const oc = await opencascade({ instantiateWasm: (imports, done) => { WebAssembly.instantiate(bytes, imports).then((r) => done(r.instance)); return {}; } });
setOC(oc);
const REF = [4538.727, 6058.229, 5498.664, 6165.036, 6263.947, 6388.583];
const plan = makePlan({ length: 46.5 * 25.4, bed: [256, 256, 256], spacing: 17.25 * 25.4, count: 3, guides: [true, true, true], joints: [218.35, 410.35, 576.35, 774.35, 976.35] });
if (plan.errors.length) throw new Error(plan.errors.join("; "));
for (let k = 0; k < 6; k++) {
  const t0 = Date.now();
  const s = buildPiece(plan, k);
  const v = measureVolume(s);
  const pr = toPrint(s, plan, k);
  console.log(`Piece${k + 1}: ${v.toFixed(3)} ref ${REF[k]} diff ${(v - REF[k]).toFixed(3)}  print ${pr.length.toFixed(2)} x ${pr.thick.toFixed(3)} x ${pr.height.toFixed(3)}  ${Date.now() - t0} ms`);
}
const auto = makePlan({ length: 46.5 * 25.4, bed: [256, 256, 256], spacing: 17.25 * 25.4, guides: [true, true, true] });
console.log("auto joints", auto.joints, auto.pieces.map((p) => p.length.toFixed(1)).join(" "));
