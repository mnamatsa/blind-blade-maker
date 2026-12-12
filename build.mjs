// Build the browser-only Blind Blade Maker:
//   dist/                      index.html + app.js + replicad_single.wasm (host on any static server)
//   Blind Blade Maker.html     one self-contained file (wasm gzipped + base64 inside), double-click to open
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const here = new URL(".", import.meta.url);
const p = (f) => new URL(f, here);
mkdirSync(p("dist/"), { recursive: true });

const res = await build({
  entryPoints: [fileURLToPath(p("src/main.js"))],
  bundle: true, format: "iife", platform: "browser", target: "es2022", minify: true,
  external: ["node:*"], write: false, logLevel: "error",
});
const js = res.outputFiles[0].text;
const html = readFileSync(p("src/index.html"), "utf8");
const wasmPath = p("node_modules/replicad-opencascadejs/dist/replicad_single.wasm");

writeFileSync(p("dist/app.js"), js);
copyFileSync(wasmPath, p("dist/replicad_single.wasm"));
writeFileSync(p("dist/index.html"), html.replace("<!--WASM-->", "").replace("<!--APP-->", '<script src="app.js"></script>'));

const gz = gzipSync(readFileSync(wasmPath), { level: 9 }).toString("base64");
const inline = js.replace(/<\/script/gi, "<\\/script");
const single = html
  .replace("<!--WASM-->", () => `<script id="wasm-gz" type="application/octet-stream">${gz}</script>`)
  .replace("<!--APP-->", () => `<script>${inline}</script>`);
writeFileSync(p("Blind Blade Maker.html"), single);
console.log(`app.js ${(js.length / 1e6).toFixed(2)} MB, single file ${(single.length / 1e6).toFixed(2)} MB`);
