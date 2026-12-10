// Interactive photo stage: draws the photo with the classifier's obstruction tint, lets the user drag/resize the lens
// circle and paint corrections. It owns pixels and pointer handling only; the app owns state and recomputation.

const HANDLE_PX = 16;

export class PhotoStage {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onGeometry(g), onPaint(), onPaintEnd()}} cb
   */
  constructor(canvas, cb) {
    this.cv = canvas; this.cb = cb; this.g = canvas.getContext('2d');
    this.img = null;            // {canvas, w, h}
    this.geo = { cx: 0, cy: 0, r: 1 };
    this.tool = 'circle';       // 'circle' | 'obstruct' | 'sky'
    this.brush = 14;            // image px radius
    this.overlay = null;        // offscreen canvas with the obstruction tint
    this.showTint = true;
    this.heading = 0;
    this.cursor = null;
    this.drag = null;
    this.paintBits = null;      // set by the app: Uint8Array overrides, and bits to update live
    this.live = null;           // live effective bits
    this._bind();
  }

  setImage(srcCanvas) {
    this.img = { canvas: srcCanvas, w: srcCanvas.width, h: srcCanvas.height };
    this.overlay = document.createElement('canvas'); this.overlay.width = this.img.w; this.overlay.height = this.img.h;
    this.fit(); this.draw();
  }

  /** Match canvas backing store to its CSS size at device pixel ratio. */
  fit() {
    if (!this.img) return;
    const cssW = this.cv.clientWidth || 480, dpr = Math.min(2, window.devicePixelRatio || 1);
    const ar = this.img.h / this.img.w;
    this.cv.style.aspectRatio = `${this.img.w} / ${this.img.h}`;
    this.cv.width = Math.round(cssW * dpr); this.cv.height = Math.round(cssW * ar * dpr);
    this.scale = this.cv.width / this.img.w;
  }

  /** Rebuild the tint from effective bits (1 = sky) inside the circle `valid` map (Int16Array, -1 = outside). */
  setTint(bits, map) {
    if (!this.img) return;
    const { w, h } = this.img, id = this.overlay.getContext('2d').createImageData(w, h), d = id.data;
    for (let k = 0; k < bits.length; k++) {
      if (map[k] < 0 || bits[k]) continue;
      const i = k * 4; d[i] = 196; d[i + 1] = 38; d[i + 2] = 48; d[i + 3] = 150;
    }
    this.overlay.getContext('2d').putImageData(id, 0, 0);
  }

  draw() {
    const g = this.g, cv = this.cv;
    g.clearRect(0, 0, cv.width, cv.height);
    if (!this.img) return;
    const s = this.scale, { cx, cy, r } = this.geo;
    g.drawImage(this.img.canvas, 0, 0, cv.width, cv.height);
    if (this.showTint) g.drawImage(this.overlay, 0, 0, cv.width, cv.height);
    // everything outside the lens disc is dimmed so the active area reads at once
    g.save(); g.fillStyle = 'rgba(8,16,26,0.55)'; g.beginPath(); g.rect(0, 0, cv.width, cv.height); g.arc(cx * s, cy * s, r * s, 0, Math.PI * 2, true); g.fill('evenodd'); g.restore();
    const lw = Math.max(1.5, cv.width / 400);
    g.lineWidth = lw; g.strokeStyle = '#ffffff'; g.beginPath(); g.arc(cx * s, cy * s, r * s, 0, Math.PI * 2); g.stroke();
    g.lineWidth = lw * 0.6; g.strokeStyle = 'rgba(255,255,255,.55)';
    for (const f of [1 / 3, 2 / 3]) { g.beginPath(); g.arc(cx * s, cy * s, r * s * f, 0, Math.PI * 2); g.stroke(); }
    g.beginPath(); g.moveTo(cx * s, (cy - r) * s); g.lineTo(cx * s, (cy + r) * s); g.moveTo((cx - r) * s, cy * s); g.lineTo((cx + r) * s, cy * s); g.stroke();
    // image-top heading marker
    const fs = Math.max(11, cv.width / 38);
    g.font = `600 ${fs}px "IBM Plex Mono", ui-monospace, monospace`; g.textAlign = 'center'; g.fillStyle = '#fff';
    const ty = Math.max(fs + 2, (cy - r) * s + fs + 4);
    g.fillText(`▲ ${Math.round(this.heading)}°`, cx * s, ty);
    // resize handle
    const hx = (cx + r) * s, hy = cy * s;
    g.fillStyle = '#fff'; g.strokeStyle = '#1f4fd8'; g.lineWidth = lw * 1.4; g.beginPath(); g.arc(hx, hy, fs * 0.55, 0, Math.PI * 2); g.fill(); g.stroke();
    if (this.cursor && (this.tool === 'obstruct' || this.tool === 'sky')) {
      g.strokeStyle = this.tool === 'obstruct' ? '#ff5a64' : '#6fd1ff'; g.lineWidth = lw * 1.4;
      g.beginPath(); g.arc(this.cursor.x * s, this.cursor.y * s, this.brush * s, 0, Math.PI * 2); g.stroke();
    }
  }

  _pos(e) {
    const b = this.cv.getBoundingClientRect(), k = this.img.w / b.width;
    return { x: (e.clientX - b.left) * k, y: (e.clientY - b.top) * k, k };
  }

  _bind() {
    const cv = this.cv;
    cv.style.touchAction = 'none';
    cv.addEventListener('pointerdown', (e) => {
      if (!this.img) return;
      cv.setPointerCapture(e.pointerId);
      const p = this._pos(e), { cx, cy, r } = this.geo, handlePx = HANDLE_PX * p.k;
      if (Math.hypot(p.x - (cx + r), p.y - cy) < handlePx) this.drag = { mode: 'resize' };
      else if (this.tool === 'circle') this.drag = { mode: 'move', dx: p.x - cx, dy: p.y - cy };
      else { this.drag = { mode: 'paint' }; this._paint(p); }
      e.preventDefault();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.img) return;
      const p = this._pos(e); this.cursor = p;
      if (this.drag?.mode === 'move') { this.geo = { ...this.geo, cx: p.x - this.drag.dx, cy: p.y - this.drag.dy }; this.cb.onGeometry(this.geo, false); }
      else if (this.drag?.mode === 'resize') { this.geo = { ...this.geo, r: Math.max(20, p.x - this.geo.cx) }; this.cb.onGeometry(this.geo, false); }
      else if (this.drag?.mode === 'paint') this._paint(p);
      this.draw();
    });
    const end = () => {
      if (!this.drag) return;
      const m = this.drag.mode; this.drag = null;
      if (m === 'paint') this.cb.onPaintEnd(); else this.cb.onGeometry(this.geo, true);
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => { this.cursor = null; this.draw(); });
    cv.addEventListener('wheel', (e) => {
      if (!this.img || this.tool !== 'circle') return;
      e.preventDefault();
      this.geo = { ...this.geo, r: Math.max(20, this.geo.r * (e.deltaY < 0 ? 1.02 : 0.98)) };
      this.cb.onGeometry(this.geo, true); this.draw();
    }, { passive: false });
  }

  _paint(p) {
    if (!this.paintBits) return;
    const { overrides, bits, map, w, h } = this.paintBits, val = this.tool === 'sky' ? 1 : 2, rr = this.brush;
    const y0 = Math.max(0, Math.floor(p.y - rr)), y1 = Math.min(h - 1, Math.ceil(p.y + rr));
    const x0 = Math.max(0, Math.floor(p.x - rr)), x1 = Math.min(w - 1, Math.ceil(p.x + rr));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if ((x - p.x) ** 2 + (y - p.y) ** 2 > rr * rr) continue;
      const k = y * w + x;
      if (map[k] < 0) continue;
      overrides[k] = val; bits[k] = val === 1 ? 1 : 0;
    }
    this.setTint(bits, map);
    this.cb.onPaint();
  }
}
