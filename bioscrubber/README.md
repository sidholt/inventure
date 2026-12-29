# Underbench

Operator console and fleet planner for the under-bench bio-scrubber: a low-profile rover that scrubs floors,
patrols for leaks and keeps sanitation records in indoor farms.

**There is no hardware behind it yet.** The rovers, the floor and the leaks are simulated, and the page says so.
The console reads a telemetry log, so a real rover can replace the simulator without changing the views.

```bash
npm run serve   # http://localhost:8081
npm test        # Node 20+, no dependencies
```

## Views
- **Floor**: full-screen map (water, biofilm, humidity, CO2) with alerts, rovers and zones in a side panel, or a pull-up sheet on phones. An alert goes open → taken → fixed → verified; only a rover finding the spot dry closes a repair, and water coming back reopens it.
- **Records**: every full clean, patrol, closed alert and sign-off in a SHA-256 hash chain, with before/after biofilm maps and CSV export.
- **Fleet plan**: rack clearance against the 7 in and 8.5 in chassis, rovers needed, labor saved, and the highest subscription price labor alone pays for.
- **Map setup**: load a PNG or JPG of a floor plan, set its scale from one known length, and trace zones, racks, drains, walls and docks. Checks catch walled-off zones, overlaps and unreachable docks before the floor is used. Layouts copy out and load back as JSON.

## Code
- `src/layout.js` floor layouts as data (rectangles in feet), validation of untrusted layouts, the example floor
- `src/setup.js` the tracing editor
- `src/facility.js` turns a layout into the rover grid; clearance rule, reachability checks, lanes, routing
- `src/sim.js` stand-in for the hardware; emits telemetry only
- `src/store.js` turns events into map, alerts and records; also validates and loads telemetry files
- `src/records.js`, `src/sha256.js` hash chain and CSV
- `src/planner.js` fleet sizing and economics
- `src/session.js` deterministic save/restore (settings + operator actions, replayed)
- `src/map.js` the map: camera (drag, pinch, wheel, keys) and canvas drawing
- `src/app.js` views and controls; system fonts, no UI library

## Telemetry
One JSON event per line, `t` in minutes after midnight of `base`. The first line is the `facility` header, which carries the floor `layout` when it is not the example floor. Types: `rover`, `dock`,
`pass_start`, `cell`, `pass_end`, plus operator events `ack`, `repair`, `signoff`. `CHECK` in `src/store.js` is the exact schema;
"Copy telemetry" under Records gives a full example.

## Limits
- Floor plans are traced by hand; nothing is recognized automatically. PDF and CAD files must be saved as an image first.
- Everything snaps to a 2.5 ft grid, so thin walls and narrow gaps are drawn thicker than they are. Zones are rectangles: split an L-shaped room into two.
- One floor holds up to 250,000 sq ft, 26 zones and 12 docks (one rover each).
- Data stays in one browser. Several users need a server, logins and server-side signing.
- The hash chain exposes edits, not a rebuilt log. Keep copies elsewhere, or have a server sign the latest hash.
- Coverage rate, tank sizes, battery times, alert limits, HOCl and UV-C figures are design assumptions, not measurements. Wage, hours and subscription are examples.
- Leak rates are lower bounds: a rover only counts water in cells it can reach.
- There is no remote control of rovers (stop, send to a spot).
