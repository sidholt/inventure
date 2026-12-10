# SunSite

Measured-not-modeled solar site survey. A fisheye sky photo (phone + clip-on lens, or the DIY puck in `hardware/`)
becomes a measured shading profile → hourly-ish plane-of-array yield → cash flows → **P50/P90 yield, payback range and a GO / MAYBE / NO-GO**.

## Run
```bash
npm run serve        # then open http://localhost:8080
npm test             # engine tests (Node 20+, no dependencies)
```
Static site, no build step, no backend: it also works hosted on any static host.

## How it works
- `src/solar.js` – sun position, representative days, extraterrestrial irradiation
- `src/sky.js` – fisheye image → 5°×5° sky-fraction grid (azimuth/elevation), circle auto-detect, diffuse sky view factor
- `src/yield.js` – monthly GHI → decomposition (Page) → POA with measured beam shading, isotropic diffuse × sky factor, IAM, temperature loss → kWh; orientation search
- `src/finance.js` – 25-yr cash flow, NPV, IRR, payback, LCOE, verdict
- `src/app.js` – UI, charts, sky chart with sun paths

## Honest limits
- Built-in sunshine data is approximate for two Georgia cities; custom locations use a constant-clearness assumption. For real quotes, swap in NSRDB/PVWatts data.
- P50/P90 spreads are assumptions until you finish `docs/VALIDATION.md`.
- Structure, electrical, interconnection and permits are flagged, not computed.
- Incentive defaults to 0%; check current federal/state/utility rules.
