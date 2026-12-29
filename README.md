# Solaris

Measured-not-modeled solar site survey. A fisheye sky photo (phone + clip-on lens, or the DIY puck in `hardware/`)
becomes a measured shading profile → hourly-ish plane-of-array yield → cash flows → **P50/P90 yield, payback range and a GO / MAYBE / NO-GO**.

> Also in this repo: [`bioscrubber/`](bioscrubber/README.md), a separate app for the under-bench floor-scrubbing rover.

## Run
```bash
npm run serve        # then open http://localhost:8080
npm test             # engine tests (Node 20+, no dependencies)
```
Static site, no build step, no backend: it also works hosted on any static host.

## Location, states and the report

Search a city (153 bundled), paste coordinates, or type an address (address lookup uses OpenStreetMap and only works when the page is allowed to reach it). The state sets starting values for electricity price, install cost, export credit and household use; the sliders override them. Sunshine comes from NREL PVWatts when reachable, otherwise a per-state average shaped by month. State figures are approximate starting values entered by hand, not fetched data: check them against EIA, NREL, your bill and real quotes. The federal residential credit is assumed 0%. "Report" produces a printable document with the equations and sources.

## Working with real photos
- **Adaptive classifier:** Otsu threshold on the blue channel (the canopy-photography standard) so it follows exposure, plus a rule that clearly blue pixels are sky. A sensitivity slider shifts it.
- **Lens model:** field of view (180-235 deg), equidistant or equisolid projection, mirrored or not, drag-to-fit lens circle.
- **Hand corrections:** paint "obstruction" or "sky" over anything the classifier got wrong (bright walls, glare, dark cloud).
- **Quality checks:** lens circle clipped, weak sky/obstruction separation, blown-out exposure, heading not set, FOV assumed.
- **Tested on:** one real hemispherical photo (`test/fixtures`, CC BY 2.5) and photo-like synthetic images at several exposures. It has **not** been validated on roof photos from a phone with a clip-on lens; see `docs/VALIDATION.md`.

## How it works
- `src/solar.js` – sun position, representative days, extraterrestrial irradiation
- `src/sky.js` – fisheye image → adaptive sky/obstruction bitmap → 5°×5° sky-fraction grid, circle auto-detect, horizon profile, diffuse sky view factor
- `src/photo.js` – interactive photo stage (lens circle, brush)
- `src/charts.js` – SVG charts: sky chart with sun paths, shade calendar, monthly energy, cash flow
- `src/demo.js` – photo-like synthetic fisheye generator
- `src/yield.js` – monthly GHI → decomposition (Page) → POA with measured beam shading, isotropic diffuse × sky factor, IAM, temperature loss → kWh; orientation search
- `src/finance.js` – 25-yr cash flow, NPV, IRR, payback, LCOE, verdict
- `src/app.js` – UI, charts, sky chart with sun paths

## Honest limits
- Built-in sunshine data is approximate for two Georgia cities; custom locations use a constant-clearness assumption. For real quotes, swap in NSRDB/PVWatts data.
- P50/P90 spreads are assumptions until you finish `docs/VALIDATION.md`.
- Structure, electrical, interconnection and permits are flagged, not computed.
- Incentive defaults to 0%; check current federal/state/utility rules.
