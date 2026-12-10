# Validation protocol (this is what turns the prototype into a claim)

Without this the P50/P90 numbers in the app are assumptions. With it you can say "within X% on N sites".

## Experiment A – shading accuracy (needs no solar panels)
For each of ≥10 sites (varied: open yard, tree-lined, urban canyon):
1. Take the SunSite sky photo.
2. Measure the same horizon with a reference: Solar Pathfinder / SunEye / a phone AR tool *or* a compass + inclinometer at 8–12 bearings.
3. Record per-azimuth horizon elevation from both. Report mean absolute error (deg) and the difference in **annual shading loss (%)** computed by the app.
Target to claim: mean horizon error < 3° and shading-loss difference < 3 percentage points.

## Experiment B – yield accuracy (needs an existing array)
For each of ≥5 existing PV systems (friends, school, installer partners) with ≥12 months of production data:
1. Survey the site with SunSite, enter tilt/azimuth/kW and the true cost-free yield parameters.
2. Compare the app's P50 annual kWh to the measured annual kWh (weather-normalise if you can).
3. Report bias (mean % error), spread (std dev), and how often actual landed inside P50±1σ and above P90.
Also compare against PVWatts and (if accessible) Aurora/OpenSolar for the same sites: that is the "better than satellite-only" evidence.

## Experiment C – business value
Interview 5+ small installers: time and cost of a site survey today, how often a quote changes because of unforeseen shading, what they would pay for a 5-minute measured survey.

## Log template (CSV)
`site,lat,lon,tilt,azimuth,kWp,ref_shading_loss_pct,app_shading_loss_pct,ref_horizon_mae_deg,app_p50_kwh,actual_kwh,notes`

## Known model limits to disclose
Monthly-mean irradiance (not hourly TMY); isotropic diffuse; simplified temperature and soiling; shading treated as direct-beam blocking with partial-sky weighting (no module-level electrical mismatch).
