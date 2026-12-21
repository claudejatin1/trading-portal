# Vendored source

Upstream source copied in so we can change it directly. Nothing here comes from npm.

| Folder | Upstream | Commit | License |
|---|---|---|---|
| `vela/` (core + `packages/vela-ui`) | https://github.com/luxalgo/vela | 7486fe6bc1c99915ac10620d491eab029b211fbc (v0.11.4) | Apache-2.0 |
| `vela-pinets/` (Pine Script engine adapter) | https://github.com/LuxAlgo/Vela-pinets | 1b37857e77c0d879dbd81e3f17d967ec214f16b1 (v0.3.6) | AGPL-3.0-only |
| `pinets/` (Pine Script transpiler/runtime) | https://github.com/LuxAlgo/PineTS | 7b6a48e1abbb3a15768fdb7978cec09fb3f6e299 (v0.14.0) | AGPL-3.0-only (commercial license available) |

How imports are wired (see `vite.config.ts` and `tsconfig.json`):

- `@luxalgo/vela`, `@luxalgo/vela/plugin`, `@luxalgo/vela/workspace` → `vendor/vela/src/...`
- `@luxalgo/vela-ui` (+ subpaths) → `vendor/vela/packages/vela-ui/src/...`
- `pinets`, `@pinets/*` → `vendor/pinets/src/...` (Node-only modules are stubbed for the browser)

Only the third-party runtime deps stay on npm (`@zag-js/*` for the UI kit; `acorn`,
`acorn-walk`, `astring` for the Pine transpiler).

Note: because `vela-pinets` and `pinets` are AGPL-3.0, the app that bundles them must be
offered under AGPL-3.0 with its source available to users (this repo being public covers
that), unless a commercial PineTS license is obtained.

## Local changes

- `pinets/src/transpiler/pineToJS/v4tov5.ts` (new) + `pinets/src/Indicator/Indicator.class.ts`:
  Pine Script v3/v4 sources are converted to v5 before transpiling (namespaced built-ins,
  `study()` → `indicator()`, typed `input.*()`, `iff()` → `?:`, `transp=` → `color.new()`,
  strategy `long=` → `direction=`). Also exported from `pinets/src/index.ts`.
  ChartBE bundles this same source, so rebuild its `vendor/pinets.mjs` after changing it.
- `vela/src/core/RendererControl.ts`: `chart.renderer.setLayerData(layerId, data)` pushes data
  to an SDK renderer layer and schedules a repaint, so host-driven layers (the trading lines
  on `/vela/poc/`) can redraw when their own state changes.
- `vela/src/core/engine/EngineOrchestrator.ts` (trading-portal): in `history: { mode: 'paged' }`,
  after a page loads it re-checks the left edge and loads the next page if empty space is
  still visible, instead of waiting for the next pan or zoom.
- `vela/src/workspace/VelaWorkspace.ts` (trading-portal): new `fullscreenKeepsChrome` option. When
  set, full screen keeps the topbar, drawing toolbar, bottom bar and open side panel visible
  (the portal enlarges the shell itself).
