// ===== Natural pens, ink finishing and per-use variation for signatures =====
{
  const clamp = U.clamp;

  /** smooth 2-D value noise in [0,1]; the same seed always gives the same field */
  const _noise = new Map();
  const noise2 = (seed) => {
    if (_noise.has(seed)) return _noise.get(seed);
    const p = new Float32Array(65536); let s = (Math.imul(seed, 2654435761) >>> 0) || 1;
    for (let i = 0; i < p.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; p[i] = s / 4294967296; }
    const at = (x, y) => p[((y & 255) << 8) | (x & 255)], sm = (t) => t * t * (3 - 2 * t);
    const f = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi); return at(xi, yi) * (1 - fx) * (1 - fy) + at(xi + 1, yi) * fx * (1 - fy) + at(xi, yi + 1) * (1 - fx) * fy + at(xi + 1, yi + 1) * fx * fy; };
    _noise.set(seed, f); return f;
  };

  /** in-place separable box blur of a w×h float plane */
  const boxBlur = (a, w, h, r) => {
    const t = new Float32Array(a.length), n = 2 * r + 1;
    for (let y = 0; y < h; y++) { const o = y * w; let s = 0; for (let x = -r; x <= r; x++) s += a[o + clamp(x, 0, w - 1)]; for (let x = 0; x < w; x++) { t[o + x] = s / n; s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x]; for (let y = 0; y < h; y++) { a[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; } }
  };

  /**
   * Make a flat, single-colour drawing look like ink on paper: soften the edge, then re-sharpen it against a
   * noise field so it is no longer perfectly smooth. `unit` = device pixels per "ink pixel" (use the canvas scale).
   */
  const inkify = (c, o = {}, seed = 7) => {
    const { blur = 0.6, lo = 0.3, hi = 0.7, rough = 0.12, skip = 0, grain = 0, alpha = 1, unit = 2 } = o;
    const w = c.width, h = c.height, g = c.getContext('2d'), img = g.getImageData(0, 0, w, h), d = img.data, n = w * h;
    let R = 0, G = 0, B = 0; for (let i = 0; i < n; i++) if (d[i * 4 + 3] > 200) { R = d[i * 4]; G = d[i * 4 + 1]; B = d[i * 4 + 2]; break; }
    const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = d[i * 4 + 3] / 255;
    const r = Math.round(blur * unit); if (r >= 1) { boxBlur(a, w, h, r); boxBlur(a, w, h, r); }
    const n1 = noise2(seed), n2 = noise2(seed + 17), e = 2.2 * unit, sk = 5 * unit;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const v = a[i]; if (v < 0.004) { d[i * 4 + 3] = 0; continue; }
      const nz = n1(x / e, y / e) - 0.5, t0 = lo + nz * rough, t1 = hi + nz * rough;
      let s = clamp((v - t0) / (t1 - t0), 0, 1); s = s * s * (3 - 2 * s);
      if (skip) s *= 1 - skip * 5 * clamp((0.3 - n2(x / sk, y / sk)) / 0.3, 0, 1);
      if (grain) s *= 1 - grain * ((Math.imul((x * 73856093) ^ (y * 19349663), 2654435761) >>> 24) / 255);
      d[i * 4] = R; d[i * 4 + 1] = G; d[i * 4 + 2] = B; d[i * 4 + 3] = Math.round(s * alpha * 255);
    }
    g.putImageData(img, 0, 0); return c;
  };

  // ---------------------------------------------------------------- pens
  // w = base width (px on the 640×200 pad), speed = how much fast strokes thin out, press = how much real stylus pressure counts,
  // nib = flat-nib ratio (fountain pen), taper = pen-lift length in px, fx = inkify settings
  const PENS = {
    ballpoint: { label: 'Ballpoint', w: 2.2, speed: 0.25, press: 0.35, taper: 7, alpha: 0.95, fx: { blur: 0.5, lo: 0.34, hi: 0.66, rough: 0.14, skip: 0.05 } },
    fountain: { label: 'Fountain pen', w: 3.7, speed: 0.55, press: 0.7, taper: 9, nib: 0.3, alpha: 0.97, fx: { blur: 0.7, lo: 0.26, hi: 0.6, rough: 0.2 } },
    felt: { label: 'Felt tip', w: 4.4, speed: 0.06, press: 0.15, taper: 3, alpha: 0.92, fx: { blur: 0.5, lo: 0.4, hi: 0.62, rough: 0.06 } },
    brush: { label: 'Brush pen', w: 5.4, speed: 0.8, press: 0.9, taper: 28, alpha: 0.97, fx: { blur: 0.6, lo: 0.3, hi: 0.62, rough: 0.14 } },
    pencil: { label: 'Pencil', w: 2.0, speed: 0.12, press: 0.5, taper: 5, alpha: 0.85, fx: { blur: 0.35, lo: 0.18, hi: 0.7, rough: 0.35, grain: 0.5 } },
  };

  /** one stroke [{x,y,t,p}] (t in ms, p = pressure 0..1 or -1 when the device has none) → dense [{x,y,w}] along a smooth path */
  function sample(stroke, pen, thick, seed) {
    const base = pen.w * thick;
    if (stroke.length === 1) return [{ x: stroke[0].x, y: stroke[0].y, w: base * 0.95 }];
    // target width per point: slower = thicker (like a real pen), more pressure = thicker
    let v = 0.7, w = base; const ws = [];
    for (let i = 0; i < stroke.length; i++) {
      if (i) { const dt = Math.max(1, stroke[i].t - stroke[i - 1].t); v = v * 0.65 + (Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y) / dt) * 0.35; }
      const sf = clamp(1 + pen.speed * (0.7 - v) * 0.9, 0.45, 1.6), q = stroke[i].p, pf = q >= 0 ? 0.45 + q * 1.1 : 1;
      w = w * 0.7 + base * sf * (1 + (pf - 1) * pen.press * 1.6) * 0.3; ws.push(w);
    }
    const pts = stroke.map((q, i) => ({ x: q.x, y: q.y, w: ws[i] })), out = [{ x: pts[0].x, y: pts[0].y, w: pts[0].w }];
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: (a.w + b.w) / 2 });
    const quad = (p0, c, p1) => {
      const n = Math.max(1, Math.ceil((Math.hypot(c.x - p0.x, c.y - p0.y) + Math.hypot(p1.x - c.x, p1.y - c.y)) / 0.8));
      for (let s = 1; s <= n; s++) { const t = s / n, u = 1 - t; out.push({ x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x, y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y, w: u * u * p0.w + 2 * u * t * c.w + t * t * p1.w }); }
    };
    let cur = pts[0]; for (let i = 1; i < pts.length - 1; i++) { const m = mid(pts[i], pts[i + 1]); quad(cur, pts[i], m); cur = m; }
    const last = pts[pts.length - 1]; quad(cur, last, last);
    // pen lift at both ends, and a slow natural wobble in the line weight
    let total = 0; const cum = [0]; for (let i = 1; i < out.length; i++) { total += Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y); cum.push(total); }
    const nz = noise2(seed + 5), L = pen.taper * thick;
    out.forEach((q, i) => { const e = Math.min(cum[i], total - cum[i]); q.w *= (0.22 + 0.78 * clamp(e / Math.max(1, L), 0, 1)) * (1 + (nz(cum[i] * 0.06, 0.5) - 0.5) * 0.2); });
    return out;
  }

  /**
   * Draw strokes with a pen. ink:false skips the (slower) finishing pass, for live feedback while drawing.
   * Returns a width×height (CSS px) canvas scaled by dpr, transparent background.
   */
  function render(strokes, { pen = 'ballpoint', color = '#111111', thick = 1, width = 640, height = 200, dpr = 2, ink = true, seed = 7 } = {}) {
    const P = PENS[pen] || PENS.ballpoint, c = W.canvas(Math.round(width * dpr), Math.round(height * dpr)), g = c.getContext('2d');
    g.scale(dpr, dpr); g.fillStyle = color; g.globalAlpha = ink ? 1 : P.alpha;
    const ang = -0.72; // flat nib angle
    for (const st of strokes) {
      for (const q of sample(st, P, thick, seed)) {
        g.beginPath();
        if (P.nib) g.ellipse(q.x, q.y, q.w / 2, (q.w / 2) * P.nib, ang, 0, 6.2832); else g.arc(q.x, q.y, Math.max(0.35, q.w / 2), 0, 6.2832);
        g.fill();
      }
    }
    return ink ? inkify(c, Object.assign({ unit: dpr, alpha: P.alpha }, P.fx), seed) : c;
  }

  /** finishes for typed signatures (font text turned into something that looks pen-written) */
  const FINISH = {
    clean: { label: 'Clean', fx: null },
    ink: { label: 'Ink', fx: { blur: 0.9, lo: 0.24, hi: 0.58, rough: 0.22 } },
    ballpoint: { label: 'Ballpoint', fx: { blur: 0.55, lo: 0.4, hi: 0.68, rough: 0.14, skip: 0.05, alpha: 0.95 } },
    marker: { label: 'Marker', fx: { blur: 0.7, lo: 0.14, hi: 0.4, rough: 0.08, alpha: 0.9 } },
  };
  const finishText = (c, kind, unit = 2.4) => (FINISH[kind] && FINISH[kind].fx ? inkify(c, Object.assign({ unit }, FINISH[kind].fx), 11) : c);

  // ---------------------------------------------------------------- variation
  /**
   * Re-draw a signature as if it had been signed again: a hair of rotation, scale and slant, a slow drift of the
   * baseline, and a slightly different ink density. amount 1 = subtle; the result is trimmed to its ink.
   */
  function vary(src, amount = 1) {
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
    const sc = W.canvas(w, h), sg = sc.getContext('2d'); sg.drawImage(src, 0, 0); const sd = sg.getImageData(0, 0, w, h).data;
    const TAU = Math.PI * 2, R = (a) => (Math.random() * 2 - 1) * a * amount;
    const rot = (R(1.7) * Math.PI) / 180, scx = 1 + R(0.035), scy = 1 + R(0.03), skew = R(0.045), cs = Math.cos(rot), sn = Math.sin(rot);
    const f1 = 0.8 + Math.random() * 1.1, f2 = 2.2 + Math.random() * 2, p1 = Math.random() * TAU, p2 = Math.random() * TAU, p3 = Math.random() * TAU;
    const Ay = h * 0.014 * amount, Ax = w * 0.003 * amount, gain = 1 - Math.random() * 0.07 * amount, dn = noise2(1 + Math.floor(Math.random() * 1e6));
    const W2 = w + 2 * (Math.ceil(w * 0.06) + 6), H2 = h + 2 * (Math.ceil(h * 0.16) + 6), cx = W2 / 2, cy = H2 / 2;
    const out = W.canvas(W2, H2), og = out.getContext('2d'), od = og.createImageData(W2, H2), o = od.data;
    for (let Y = 0; Y < H2; Y++) for (let X = 0; X < W2; X++) {
      const u = X / W2, wy = Ay * (Math.sin(u * TAU * f1 + p1) * 0.7 + Math.sin(u * TAU * f2 + p2) * 0.3), wx = Ax * Math.sin(u * TAU * f1 + p3);
      const x = X - wx - cx, y = Y - wy - cy, rx = x * cs + y * sn, ry = -x * sn + y * cs;   // undo wobble, then rotation
      const sx = (rx - skew * ry) / scx + w / 2, sy = ry / scy + h / 2;                        // undo slant and scale
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) continue;
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0; let A = 0, Rr = 0, Gg = 0, Bb = 0;
      for (let k = 0; k < 4; k++) {
        const ix = x0 + (k & 1), iy = y0 + (k >> 1), wt = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy), j = (iy * w + ix) * 4, a = sd[j + 3] * wt;
        A += a; Rr += sd[j] * a; Gg += sd[j + 1] * a; Bb += sd[j + 2] * a;
      }
      if (A < 0.5) continue;
      const q = (Y * W2 + X) * 4; o[q] = Rr / A; o[q + 1] = Gg / A; o[q + 2] = Bb / A; o[q + 3] = clamp(A * gain * (1 + (dn(X / 11, Y / 11) - 0.5) * 0.08 * amount), 0, 255);
    }
    og.putImageData(od, 0, 0); return W.trimCanvas(out, 4) || out;
  }
  const varyUrl = async (url, amount = 1) => { const im = await U.loadImage(url), c = vary(im, amount); return { url: c.toDataURL('image/png'), w: c.width, h: c.height }; };

  W.pens = { PENS, FINISH, render, inkify, finishText, vary, varyUrl };
}
