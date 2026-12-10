# Solaris survey puck – hardware guide

Goal: one 5-minute visit that captures (1) the real sky obstruction profile, (2) compass heading and roof tilt,
(3) a spot irradiance reading. The web app turns that into a yield range and a verdict.

## Build in three phases (do Phase 0 first – it needs no electronics)

### Phase 0 – phone only (day 1, ~$15)
- Clip-on **180° fisheye lens** for a phone (~$10–20). Check it actually gives a full hemisphere (a clear circle edge with black outside).
- Lay the phone flat, lens up, **top of the phone toward a known compass bearing** (use the phone compass; keep it away from metal/roof flashing).
- Upload the photo in the app, press *Auto-fit circle*, set *Image-top heading*, adjust the sky threshold until the red overlay matches obstructions.
- Use this to collect your first 10 real sites. The hardware only has to beat this on repeatability and speed.

### Phase 1 – the puck (~$110–150 in parts)
| Part | Why | Approx. |
|---|---|---|
| Seeed XIAO ESP32-S3 **Sense** (OV2640 camera, Wi-Fi) | Brain + camera, tiny | $14 |
| **Fisheye lens for the camera** – needs an image circle that fits the sensor (OV2640 is 1/4"). Look for M12 160–200° lenses rated for 1/4" sensors. | Full-sky capture. If the circle is cropped you lose the horizon: use a smaller-format lens or a Pi camera + CS fisheye instead. | $10–25 |
| **Bosch BNO055** breakout (absolute orientation) | Heading, pitch, roll | $20 |
| **ADS1115** 16-bit ADC | Reads the reference cell | $6 |
| Small **mono-Si reference cell** (~0.5–2 W, known Isc) + 0.1 Ω 1% shunt | Cheap irradiance proxy (Isc ∝ irradiance). Calibrate against a reference. | $8 |
| LiPo 1S + charger/USB-C | Power | $12 |
| 3D-printed housing, bubble level, 1/4"-20 tripod nut | Level and repeatable | $15 |

Wiring (all I2C on SDA=D4/GPIO5, SCL=D5/GPIO6): BNO055 @0x28, ADS1115 @0x48. Reference cell + across the shunt → ADS1115 A0, − → A1
(short-circuit current flows through the 0.1 Ω shunt: ~20 mV at 1000 W/m² for a 0.2 A cell, well inside the ±256 mV range at gain 16).

Mechanics that matter more than the electronics:
- The camera must look **straight up** (use the bubble level; log pitch/roll and flag > 3°).
- Keep the camera **away from the cell and any metal** (BNO055 magnetometer).
- Put a small **sun/lens shade** against flare and wipe the lens: dirt = fake obstructions.
- Shoot when the sky is **overcast or at dawn/dusk** if you can: direct sun saturates the sensor and confuses sky vs. cloud. HDR (two exposures) is a good v2 feature.

Firmware: `hardware/firmware/sitesurvey/sitesurvey.ino` (**untested on hardware**; check pin numbers against your board revision).
The puck creates a Wi-Fi AP `Solaris`; download `/capture.jpg` (and `/meta.json`) from the puck at its address and load the photo with *Upload fisheye photo*.
Browsers block http calls from https pages, so run the app over http (`npm run serve`) or download the photo and upload it.

### Phase 2 – only if Phase 1 wins
Add a ToF/LiDAR sensor (e.g. VL53L5CX) for roof pitch and eave distance, a GPS module, dual-exposure HDR, offline on-device sky segmentation, and a reference-cell temperature sensor.

## Calibration checklist (do this before any claim)
1. **Compass:** BNO055 needs a figure-8 calibration each session (`cal.mag` = 3 in `/meta.json`). Check against a known landmark bearing.
2. **Lens:** photograph a spot with a known obstruction (a door frame at known angles). Adjust projection (equidistant / equisolid) and circle until measured elevations match within ~2°.
3. **Irradiance cell:** compare against a calibrated pyranometer or a reference cell on a clear noon; set `IRR_CAL`.
4. **Level:** verify the bubble level against the IMU pitch/roll.

## What to say honestly
The puck measures a moment, not a year. Its job is to replace *guessed* shading with *measured* shading. Annual weather still comes from long-term data.
