# Blind Blade Maker

Makes 3D-printable, snap-together blind blades of any length. Everything (joint planning, CAD,
STL / 3MF / STEP export) runs in the browser with replicad + OpenCascade compiled to WebAssembly.
No server, nothing uploaded.

**Use it online:** https://mnamatsa.github.io/blind-blade-maker/

- `Blind Blade Maker.html`: one self-contained file (about 11 MB, the CAD kernel is gzipped inside).
  Double-click it (or run `blind-blade`), or send it to someone.
- `dist/`: the same app as separate files (`index.html`, `app.js`, `replicad_single.wasm`) for any
  static web host (GitHub Pages, a NAS, ...).

You give the print volume, the blade length, the cords (equal spacing, custom distances, or custom
and symmetric about the centre) and which cords carry a guide string. It plans the joints so every
piece fits the bed and no joint lands on a cord slot, shows the filament weight (PLA / PETG / ABS),
and writes STL pieces and 3MF plates already standing on their edge, plus STEP files.

The geometry reproduces the SolidCraft design `D:\Fun Projects\Blind Blade\Blind Blade 46in.sc`
(closed sleeve with collar, tongue with hook, plug window, breakaway fence, ribs, hex slot with a
45 deg slit). `tests/volumes.mjs` rebuilds that blade and compares the piece volumes.

## Build

    npm install
    node build.mjs            # writes dist/ and "Blind Blade Maker.html"
    node tests/volumes.mjs    # SolidCraft volume check
    node tests/generate.mjs <out folder> [blades]

Sources: `src/plan.js` (planner), `src/geometry.js` (pieces), `src/export.js` (files),
`src/main.js` (page), `src/index.html` (template). `dist/` is a build output and is not committed.

## License

MIT, see [LICENSE](LICENSE). The bundled third-party code keeps its own licenses:
`Blind Blade Maker.html` bundles [replicad](https://replicad.xyz) (MIT),
[replicad-opencascadejs](https://github.com/sgenoud/replicad), a WebAssembly build of
[Open CASCADE Technology](https://dev.opencascade.org) (LGPL-2.1), and [three.js](https://threejs.org) (MIT).
