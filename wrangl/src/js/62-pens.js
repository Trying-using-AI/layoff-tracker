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
    fountain: { label: 'Fountain pen', w: 3.7, speed: 0.55, press: 0.7, taper: 9, nib: 0.5, alpha: 0.97, fx: { blur: 0.7, lo: 0.26, hi: 0.6, rough: 0.2 } },
    felt: { label: 'Felt tip', w: 4.4, speed: 0.06, press: 0.15, taper: 3, alpha: 0.92, fx: { blur: 0.5, lo: 0.4, hi: 0.62, rough: 0.06 } },
    brush: { label: 'Brush pen', w: 5.4, speed: 0.8, press: 0.9, taper: 28, alpha: 0.97, fx: { blur: 0.6, lo: 0.3, hi: 0.62, rough: 0.14 } },
    pencil: { label: 'Pencil', w: 2.0, speed: 0.12, press: 0.5, taper: 5, alpha: 0.85, fx: { blur: 0.35, lo: 0.18, hi: 0.7, rough: 0.35, grain: 0.5 } },
  };

  /** one stroke [{x,y,t,p}] (t in ms, p = pressure 0..1 or -1 when the device has none) → dense [{x,y,w}] along a smooth path */
  function sample(stroke, pen, thick, seed, sc = 1) {
    const base = pen.w * thick * sc;
    if (stroke.length === 1) return [{ x: stroke[0].x, y: stroke[0].y, w: base * 0.95 }];
    // target width per point: slower = thicker (like a real pen), more pressure = thicker
    let v = 0.7, w = base; const ws = [];
    for (let i = 0; i < stroke.length; i++) {
      if (i) { const dt = Math.max(1, stroke[i].t - stroke[i - 1].t); v = v * 0.65 + (Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y) / dt / sc) * 0.35; }
      const sf = clamp(1 + pen.speed * (0.7 - v) * 0.9, 0.45, 1.6), q = stroke[i].p, pf = q >= 0 ? 0.45 + q * 1.1 : 1;
      w = w * 0.7 + base * sf * (1 + (pf - 1) * pen.press * 1.6) * 0.3; ws.push(w);
    }
    const pts = stroke.map((q, i) => ({ x: q.x, y: q.y, w: ws[i] })), out = [{ x: pts[0].x, y: pts[0].y, w: pts[0].w }];
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: (a.w + b.w) / 2 });
    const quad = (p0, c, p1) => {
      const n = Math.max(1, Math.ceil((Math.hypot(c.x - p0.x, c.y - p0.y) + Math.hypot(p1.x - c.x, p1.y - c.y)) / (0.8 * sc)));
      for (let s = 1; s <= n; s++) { const t = s / n, u = 1 - t; out.push({ x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x, y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y, w: u * u * p0.w + 2 * u * t * c.w + t * t * p1.w }); }
    };
    let cur = pts[0]; for (let i = 1; i < pts.length - 1; i++) { const m = mid(pts[i], pts[i + 1]); quad(cur, pts[i], m); cur = m; }
    const last = pts[pts.length - 1]; quad(cur, last, last);
    // pen lift at both ends, and a slow natural wobble in the line weight
    let total = 0; const cum = [0]; for (let i = 1; i < out.length; i++) { total += Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y); cum.push(total); }
    const nz = noise2(seed + 5), L = pen.taper * thick * sc;
    out.forEach((q, i) => { const e = Math.min(cum[i], total - cum[i]); q.w *= (0.22 + 0.78 * clamp(e / Math.max(1, L), 0, 1)) * (1 + (nz((cum[i] / sc) * 0.06, 0.5) - 0.5) * 0.2); });
    return out;
  }

  /**
   * Draw strokes with a pen. ink:false skips the (slower) finishing pass, for live feedback while drawing.
   * Returns a width×height (CSS px) canvas scaled by dpr, transparent background.
   */
  function render(strokes, { pen = 'ballpoint', color = '#111111', thick = 1, width = 640, height = 200, dpr = 2, ink = true, seed = 7, scale = 1 } = {}) {
    const P = PENS[pen] || PENS.ballpoint, c = W.canvas(Math.round(width * dpr), Math.round(height * dpr)), g = c.getContext('2d');
    g.scale(dpr, dpr); g.fillStyle = color; g.globalAlpha = ink ? 1 : P.alpha;
    const ang = -0.72; // flat nib angle
    for (const st of strokes) {
      for (const q of sample(st, P, thick, seed, scale)) {
        g.beginPath();
        if (P.nib) g.ellipse(q.x, q.y, q.w / 2, (q.w / 2) * P.nib, ang, 0, 6.2832); else g.arc(q.x, q.y, Math.max(0.35, q.w / 2), 0, 6.2832);
        g.fill();
      }
    }
    return ink ? inkify(c, Object.assign({ unit: dpr * Math.max(1, scale), alpha: P.alpha }, P.fx), seed) : c;
  }

  /** finishes for typed signatures (font text turned into something that looks pen-written) */
  const FINISH = {
    clean: { label: 'Clean', fx: null },
    ink: { label: 'Ink', fx: { blur: 0.9, lo: 0.15, hi: 0.5, rough: 0.2 } },
    ballpoint: { label: 'Ballpoint', fx: { blur: 0.55, lo: 0.4, hi: 0.68, rough: 0.14, skip: 0.05, alpha: 0.95 } },
    marker: { label: 'Marker', fx: { blur: 0.7, lo: 0.14, hi: 0.4, rough: 0.08, alpha: 0.9 } },
  };
  /** `stem` = typical stroke thickness in px: hairline faces (Herr Von Muellerhoff…) would vanish under the full blur, so ease the effect off for them */
  const finishText = (c, kind, unit = 2.4, stem = 99) => {
    const fx = FINISH[kind] && FINISH[kind].fx; if (!fx) return c; const k = clamp(stem / 9, 0.3, 1);
    return inkify(c, Object.assign({ unit }, fx, { blur: fx.blur * k, lo: fx.lo * k, hi: fx.hi * (0.5 + 0.5 * k), rough: fx.rough * (0.4 + 0.6 * k), skip: (fx.skip || 0) * k }), 11);
  };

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
    og.putImageData(od, 0, 0);
    // a real pen never lays the same line weight or edge twice: nudge the stroke thickness and give the edge its own texture
    const cv = W.trimCanvas(out, 4) || out, Rr = (a) => (Math.random() * 2 - 1) * a * amount;
    return inkify(cv, { blur: 0.4, lo: 0.2 + Rr(0.07), hi: 0.55 + Rr(0.07), rough: 0.1 + Math.random() * 0.1 * amount, alpha: gain, unit: 2 }, 1 + Math.floor(Math.random() * 1e6));
  }
  /** a coarse alpha fingerprint (size-normalised) for judging how alike two signatures look */
  const printOf = (cv) => { const t = W.canvas(96, 32), g = t.getContext('2d'); g.drawImage(cv, 0, 0, 96, 32); const d = g.getImageData(0, 0, 96, 32).data, a = new Float32Array(96 * 32); for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255; return a; };
  const printDist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
  const inkOf = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  /**
   * A varied copy of a signature that is guaranteed not to look like the original or any copy already in `avoid` (a list that grows as copies are
   * made): the random draw is repeated until it differs by a clear margin of the signature's own ink, keeping the best of a few tries.
   */
  const varyUrl = async (url, amount = 1, avoid = null) => {
    const im = await U.loadImage(url), base = printOf(im), list = avoid || []; if (!list.length) list.push(base);
    const floor = 0.3 * inkOf(base); let best = null;
    for (let t = 0; t < 8; t++) {
      const c = vary(im, amount), p = printOf(c), d = Math.min(...list.map((q) => printDist(q, p)));
      if (!best || d > best.d) best = { c, p, d }; if (d >= floor) break;
    }
    list.push(best.p); return { url: best.c.toDataURL('image/png'), w: best.c.width, h: best.c.height, distance: best.d };
  };


  // ---------------------------------------------------------------- how people really sign
  // Underlines, swooshes, tails, circles… drawn with the same pen engine so they look pen-drawn, not like clip-art.
  const prng = (seed) => { let s = (seed >>> 0) || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
  const FLOURISH = { none: 'None', line: 'Underline', double: 'Double line', swoosh: 'Swoosh', wave: 'Wavy line', scribble: 'Scribble', tail: 'Long tail', strike: 'Strike-through', circle: 'Circle' };
  const LAYOUT = { full: 'Full name', initials: 'Initials', surname: 'A. Surname', stacked: 'Stacked', squiggle: 'Initial + scribble' };
  /** one-click combinations of what people usually do */
  const STYLES = [
    { id: 'plain', label: 'Plain', layout: 'full', rise: 0, fl: 'none', lean: 0 },
    { id: 'rising', label: 'Rising', layout: 'full', rise: 8, fl: 'none', lean: 0.1 },
    { id: 'line', label: 'Underlined', layout: 'full', rise: 5, fl: 'line', lean: 0.1 },
    { id: 'swoosh', label: 'Swoosh', layout: 'full', rise: 6, fl: 'swoosh', lean: 0.15 },
    { id: 'double', label: 'Double line', layout: 'full', rise: 4, fl: 'double', lean: 0.1 },
    { id: 'exec', label: 'Executive', layout: 'surname', rise: 6, fl: 'tail', lean: 0.15 },
    { id: 'squiggle', label: 'Initial + scribble', layout: 'squiggle', rise: 5, fl: 'line', lean: 0.1 },
    { id: 'circled', label: 'Initials circled', layout: 'initials', rise: 0, fl: 'circle', lean: 0 },
    { id: 'stacked', label: 'Stacked', layout: 'stacked', rise: 3, fl: 'line', lean: 0.1 },
  ];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  /** Catmull-Rom through control points, s in 0..1 */
  const spline = (P) => (s) => {
    const n = P.length - 1, f = clamp(s, 0, 1) * n, i = Math.min(n - 1, Math.floor(f)), t = f - i, a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(n, i + 2)];
    const k = (j) => 0.5 * (2 * b[j] + (-a[j] + c[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (-a[j] + 3 * b[j] - 3 * c[j] + d[j]) * t * t * t);
    return [k(0), k(1)];
  };
  const bezier = (a, b, c, d) => (s) => { const u = 1 - s, k = (j) => u * u * u * a[j] + 3 * u * u * s * b[j] + 3 * u * s * s * c[j] + s * s * s * d[j]; return [k(0), k(1)]; };
  /**
   * f(s) -> [x,y]  becomes a timed pen stroke. A hand starts and ends a flourish slowly and is quick in the middle,
   * which is what makes real flourishes thicken at the ends and thin out in the sweep.
   */
  function trace(f, sc, { v0 = 1.25, ends = 0.4 } = {}) {
    v0 *= 0.7;   // flourishes are quick but a hand still keeps a visible line weight
    let len = 0, p = f(0); for (let i = 1; i <= 40; i++) { const q = f(i / 40); len += dist(p, q); p = q; }
    const n = clamp(Math.ceil(len / (2.2 * sc)), 24, 240), pts = []; let t = 0, prev = null;
    for (let i = 0; i <= n; i++) {
      const s = i / n, q = f(s);
      if (prev) { const sp = (ends + (1 - ends) * Math.pow(Math.sin(Math.PI * s), 0.7)) * v0 * sc; t += dist(q, prev) / Math.max(0.05, sp); }
      pts.push({ x: q[0], y: q[1], t, p: -1 }); prev = q;
    }
    return pts;
  }
  /** a loose scribble that fades to the right: what "illegible" signatures end with */
  function squiggleFrom(x, y, len, amp, sc, R) {
    const cyc = 4 + Math.round(R() * 2), ph = R() * 1.2;
    return trace((s) => [x + len * s, y - len * 0.06 * s + amp * Math.sin(ph + cyc * 2 * Math.PI * s) * (1 - 0.55 * s) * Math.pow(Math.sin(Math.min(1, s * 6) * Math.PI / 2), 0.8)], sc, { v0: 1.15, ends: 0.55 });
  }
  /** strokes (same coordinates as `b`, the ink box) for a flourish kind */
  function flourishStrokes(kind, b, sc = 1, seed = 7) {
    if (!kind || kind === 'none') return [];
    const R = prng(seed + 3), j = (a) => 1 + (R() - 0.5) * a, { x0, y0, x1, y1 } = b, w = Math.max(8, x1 - x0), h = Math.max(8, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, g = 0.1 * h, out = [];
    const T = (f, o) => out.push(trace(f, sc, o));
    const line = (a, c, bow) => (s) => [a[0] + (c[0] - a[0]) * s, a[1] + (c[1] - a[1]) * s + Math.sin(Math.PI * s) * bow];
    switch (kind) {
      case 'line': T(line([x0 - 0.05 * w, y1 + g], [x1 + 0.08 * w, y1 + g - 0.05 * h * j(0.6)], 0.02 * h)); break;
      case 'double':
        T(line([x0 - 0.04 * w, y1 + g], [x1 + 0.07 * w, y1 + g - 0.04 * h], 0.015 * h));
        T(line([x0 + 0.1 * w, y1 + g + 0.17 * h * j(0.4)], [x1 - 0.04 * w, y1 + g + 0.13 * h * j(0.4)], 0.012 * h), { v0: 1.5 }); break;
      case 'swoosh': T(bezier([x0 - 0.08 * w, y1 + 0.2 * h], [x0 + 0.22 * w, y1 + 0.62 * h * j(0.3)], [x0 + 0.72 * w, y1 + 0.12 * h], [x1 + 0.14 * w, y1 - 0.34 * h * j(0.3)]), { v0: 1.35 }); break;
      case 'wave': { const cyc = clamp(Math.round(w / (h * 0.55)), 3, 9), A = 0.075 * h; T((s) => [x0 + w * (s * 1.08 - 0.02), y1 + g + 0.05 * h + A * Math.sin(2 * Math.PI * cyc * s) * Math.pow(Math.sin(Math.PI * s), 0.35)], { v0: 1.1 }); break; }
      case 'scribble': {
        // four or five quick back-and-forth passes, drifting down and spaced wider than the pen so they stay separate lines
        const ys = y1 + g, K = 5 + Math.round(R()), pts = [[x0 - 0.02 * w, ys]];
        for (let i = 1; i <= K; i++) { const t = i / K, right = i % 2 === 1; pts.push([right ? x1 + 0.04 * w - 0.03 * w * t : x0 + 0.03 * w + 0.06 * w * t, ys + 0.55 * h * t * j(0.12)]); }
        T(spline(pts), { v0: 1.7, ends: 0.65 }); break;
      }
      case 'tail': T(spline([[x1 - 0.06 * w, y1 - 0.28 * h], [x1 + 0.05 * w, y1 + 0.02 * h], [x1 + 0.22 * w, y1 + 0.1 * h * j(0.4)], [x1 + 0.45 * w, y1 + 0.02 * h], [x1 + 0.62 * w, y1 - 0.14 * h * j(0.4)]]), { v0: 1.7 }); break;
      case 'strike': T(line([x0 - 0.06 * w, y0 + 0.68 * h], [x1 + 0.09 * w, y0 + 0.3 * h * j(0.4)], -0.03 * h), { v0: 1.8 }); break;
      case 'circle': {
        const rx = w / 2 + 0.24 * h + 0.03 * w, ry = h / 2 + 0.3 * h, a0 = -2.5, sw = 6.7, tilt = -0.07, ct = Math.cos(tilt), st = Math.sin(tilt);
        T((s) => { const a = a0 + sw * s, k = 1 + 0.08 * s, X = rx * k * Math.cos(a), Y = ry * k * Math.sin(a); return [cx + X * ct - Y * st, cy + X * st + Y * ct]; }, { v0: 1.5, ends: 0.5 }); break;
      }
      case 'squiggle': out.push(squiggleFrom(x1 - 0.12 * w, y1 - 0.34 * h, Math.max(2.6 * h, 2.2 * w), 0.2 * h, sc, R)); break;
    }
    return out;
  }
  const bounds = (strokes) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const s of strokes) for (const q of s) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; } return x1 < x0 ? null : { x0, y0, x1, y1 }; };
  const rotAbout = (strokes, cx, cy, a) => { const c = Math.cos(a), s = Math.sin(a); return strokes.map((st) => st.map((q) => ({ ...q, x: cx + (q.x - cx) * c - (q.y - cy) * s, y: cy + (q.x - cx) * s + (q.y - cy) * c }))); };

  /** a drawn signature plus an optional flourish and rise; the result is not trimmed */
  function composeDrawn(strokes, { pen = 'ballpoint', color = '#111', thick = 1, flourish = 'none', rise = 0, dpr = 2, ink = true } = {}) {
    const b0 = bounds(strokes); if (!b0) return null;
    let all = strokes.concat(flourishStrokes(flourish, b0, 1, 7));
    if (rise) all = rotAbout(all, (b0.x0 + b0.x1) / 2, (b0.y0 + b0.y1) / 2, (-rise * Math.PI) / 180);
    const b = bounds(all), m = 14, ox = m - b.x0, oy = m - b.y0;
    all = all.map((st) => st.map((q) => ({ ...q, x: q.x + ox, y: q.y + oy })));
    const nUser = strokes.length, o = { pen, color, width: Math.ceil(b.x1 - b.x0 + 2 * m), height: Math.ceil(b.y1 - b.y0 + 2 * m), dpr, ink };
    const base = render(all.slice(0, nUser), { ...o, thick });
    if (all.length > nUser) { const bg = base.getContext('2d'); bg.setTransform(1, 0, 0, 1, 0, 0); bg.drawImage(render(all.slice(nUser), { ...o, thick: thick * 1.25 }), 0, 0); }   // the flourish is drawn a touch bolder; render() leaves a dpr scale on its context, so reset it first
    return base;
  }

  const inkBox = (c, thr = 24) => {
    const w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1, runs = [];
    for (let y = 0; y < h; y++) { let run = 0; for (let x = 0; x < w; x++) { if (d[(y * w + x) * 4 + 3] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; run++; } else if (run) { if (y % 3 === 0) runs.push(run); run = 0; } } }
    if (x1 < 0) return null; runs.sort((a, b) => a - b);
    return { x0, y0, x1, y1, stem: runs.length ? runs[Math.floor(runs.length * 0.45)] : 6 };
  };
  const FIN_PEN = { clean: 'felt', ink: 'fountain', ballpoint: 'ballpoint', marker: 'felt' };

  /**
   * A typed signature in the way people actually write one: layout (full name / initials / "A. Surname" / stacked /
   * initial + scribble), a lean, an angle (people sign uphill), and an underline or flourish in matching ink.
   */
  async function typed({ text, family, color = '#1a3a8f', finish = 'ink', layout = 'full', rise = 0, lean = 0, flourish = 'none', size = 110, seed = 7 } = {}) {
    const name = String(text || '').trim() || 'Your Name', words = name.split(/\s+/).filter(Boolean), ini = (w) => Array.from(w)[0].toUpperCase(), last = words[words.length - 1];
    let lines;
    if (layout === 'initials') lines = [words.map(ini).join('')];
    else if (layout === 'surname') lines = [words.length > 1 ? words.slice(0, -1).map((w) => ini(w) + '.').join(' ') + ' ' + last : name];
    else if (layout === 'stacked') lines = words.length > 1 ? [words.slice(0, -1).join(' '), last] : [name];
    else if (layout === 'squiggle') lines = [ini(words[0])];
    else lines = [name];
    const fs = (i) => (layout === 'squiggle' ? size * 1.3 : size), font = (i) => `${fs(i)}px '${family}'`, m = W.canvas(8, 8).getContext('2d');
    const widths = lines.map((l, i) => { m.font = font(i); return m.measureText(l).width; });
    const indent = (i) => (layout === 'stacked' && i ? size * 0.5 : 0), padX = size * 0.4, W0 = Math.ceil(Math.max(...widths.map((wd, i) => wd + indent(i))) + 2 * padX), H0 = Math.ceil(size * (1.5 + 0.95 * (lines.length - 1)));
    const T = W.canvas(W0, H0), g = T.getContext('2d'); g.fillStyle = color; g.textBaseline = 'alphabetic';
    lines.forEach((l, i) => { g.save(); g.font = font(i); g.translate(padX + indent(i), size * 1.0 + i * size * 0.95); g.transform(1, 0, -lean, 1, 0, 0); g.fillText(l, 0, 0); g.restore(); });
    const box = inkBox(T); if (!box) return null;
    const sc = size / 55, R = prng(seed);
    // strokes live in T's frame; the squiggle first, so an underline can span it too
    let strokes = []; const ib = { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 };
    if (layout === 'squiggle') { const sq = flourishStrokes('squiggle', ib, sc, seed); strokes.push(...sq); const sb = bounds(sq); ib.x1 = Math.max(ib.x1, sb.x1); ib.y0 = Math.min(ib.y0, sb.y0); ib.y1 = Math.max(ib.y1, sb.y1); }
    strokes.push(...flourishStrokes(flourish, ib, sc, seed));
    // rotate everything about the middle of what is there
    const sb = bounds(strokes), ux0 = Math.min(0, sb ? sb.x0 : 0), uy0 = Math.min(0, sb ? sb.y0 : 0), ux1 = Math.max(W0, sb ? sb.x1 : 0), uy1 = Math.max(H0, sb ? sb.y1 : 0);
    const cx = (ux0 + ux1) / 2, cy = (uy0 + uy1) / 2, a = (-rise * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), pad = size * 0.35;
    const rp = (x, y) => [(x - cx) * ca - (y - cy) * sa, (x - cx) * sa + (y - cy) * ca];
    const cs = [[ux0, uy0], [ux1, uy0], [ux0, uy1], [ux1, uy1]].map(([x, y]) => rp(x, y)), mnx = Math.min(...cs.map((c) => c[0])), mny = Math.min(...cs.map((c) => c[1])), mxx = Math.max(...cs.map((c) => c[0])), mxy = Math.max(...cs.map((c) => c[1]));
    const OW = Math.ceil(mxx - mnx + 2 * pad), OH = Math.ceil(mxy - mny + 2 * pad), ox = pad - mnx, oy = pad - mny, out = W.canvas(OW, OH), og = out.getContext('2d');
    og.imageSmoothingQuality = 'high'; og.translate(ox, oy); og.rotate(a); og.translate(-cx, -cy); og.drawImage(T, 0, 0); og.setTransform(1, 0, 0, 1, 0, 0);
    const fin = finishText(out, finish, 2.4, box.stem);
    if (strokes.length) {
      const penName = FIN_PEN[finish] || 'fountain', P = PENS[penName], want = clamp(box.stem * 0.85, 2.6, 16);   // match the weight of the font's own strokes
      const mapped = strokes.map((st) => st.map((q) => { const r = rp(q.x, q.y); return { ...q, x: r[0] + ox, y: r[1] + oy }; }));
      const fl = render(mapped, { pen: penName, color, thick: want / (P.w * sc), width: OW, height: OH, dpr: 1, ink: finish !== 'clean', seed, scale: sc });
      const fg = fin.getContext('2d'); fg.setTransform(1, 0, 0, 1, 0, 0); fg.drawImage(fl, 0, 0);
    }
    return W.trimCanvas(fin, 8);
  }

  W.pens = { PENS, FINISH, FLOURISH, LAYOUT, STYLES, render, inkify, finishText, vary, varyUrl, printOf, printDist, flourishStrokes, composeDrawn, typed };
}
