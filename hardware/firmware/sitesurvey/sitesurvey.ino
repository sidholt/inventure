// Solaris survey puck firmware  -- UNTESTED on hardware; written against the BOM in hardware/README.md.
// Board: Seeed XIAO ESP32S3 Sense (OV2640 camera). I2C: SDA=GPIO5 (D4), SCL=GPIO6 (D5).
// Libraries: Adafruit BNO055, Adafruit ADS1X15, Adafruit Unified Sensor, esp32 core (esp_camera, WiFi, WebServer).
// Behaviour: boots as Wi-Fi AP "Solaris" (pw below). GET /meta.json -> heading/tilt/irradiance. GET /capture.jpg -> sky photo.
#include <WiFi.h>
#include <WebServer.h>
#include <Wire.h>
#include "esp_camera.h"
#include <Adafruit_BNO055.h>
#include <Adafruit_ADS1X15.h>

// ---- calibration constants: set these from your own bench calibration ----
const float SHUNT_OHMS   = 0.10f;   // precision shunt across the reference cell
const float CELL_ISC_STC = 0.200f;  // amps short-circuit at 1000 W/m2 for YOUR cell (measure vs. a reference)
const float IRR_CAL      = 1.00f;   // multiply to match a calibrated pyranometer / reference cell
const char* AP_SSID = "Solaris";
const char* AP_PASS = "sunshine1";

WebServer server(80);
Adafruit_BNO055 bno(55, 0x28);
Adafruit_ADS1115 ads;

static camera_config_t camCfg() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0; c.ledc_timer = LEDC_TIMER_0;
  c.pin_d0 = 15; c.pin_d1 = 17; c.pin_d2 = 18; c.pin_d3 = 16; c.pin_d4 = 14; c.pin_d5 = 12; c.pin_d6 = 11; c.pin_d7 = 48;
  c.pin_xclk = 10; c.pin_pclk = 13; c.pin_vsync = 38; c.pin_href = 47;
  c.pin_sccb_sda = 40; c.pin_sccb_scl = 39; c.pin_pwdn = -1; c.pin_reset = -1;
  c.xclk_freq_hz = 20000000; c.pixel_format = PIXFORMAT_JPEG;
  c.frame_size = FRAMESIZE_UXGA; c.jpeg_quality = 8; c.fb_count = 1; c.grab_mode = CAMERA_GRAB_LATEST;
  return c;
}

float readIrradiance() {
  // differential A0-A1 across the shunt, gain 16 => +/-0.256 V
  ads.setGain(GAIN_SIXTEEN);
  int16_t raw = ads.readADC_Differential_0_1();
  float volts = ads.computeVolts(raw);
  float amps = volts / SHUNT_OHMS;
  float g = (amps / CELL_ISC_STC) * 1000.0f * IRR_CAL;
  return g < 0 ? 0 : g;
}

void handleMeta() {
  imu::Vector<3> e = bno.getVector(Adafruit_BNO055::VECTOR_EULER); // x=heading, y=roll, z=pitch
  uint8_t sys, gyro, accel, mag; bno.getCalibration(&sys, &gyro, &accel, &mag);
  char buf[256];
  snprintf(buf, sizeof(buf),
    "{\"heading\":%.1f,\"pitch\":%.1f,\"roll\":%.1f,\"irradiance_wm2\":%.1f,\"cal\":{\"sys\":%u,\"mag\":%u}}",
    e.x(), e.z(), e.y(), readIrradiance(), sys, mag);
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "application/json", buf);
}

void handleCapture() {
  camera_fb_t* fb = esp_camera_fb_get();  // discard one stale frame first for fresh exposure
  if (fb) esp_camera_fb_return(fb);
  fb = esp_camera_fb_get();
  if (!fb) { server.send(500, "text/plain", "capture failed"); return; }
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.setContentLength(fb->len);
  server.send(200, "image/jpeg", "");
  server.client().write(fb->buf, fb->len);
  esp_camera_fb_return(fb);
}

void setup() {
  Serial.begin(115200);
  Wire.begin(5, 6);
  if (!bno.begin()) Serial.println("BNO055 not found");
  bno.setExtCrystalUse(true);
  if (!ads.begin()) Serial.println("ADS1115 not found");
  camera_config_t cfg = camCfg();
  if (esp_camera_init(&cfg) != ESP_OK) Serial.println("camera init failed");
  WiFi.softAP(AP_SSID, AP_PASS);
  server.on("/meta.json", handleMeta);
  server.on("/capture.jpg", handleCapture);
  server.begin();
  Serial.println(WiFi.softAPIP());
}

void loop() { server.handleClient(); }
