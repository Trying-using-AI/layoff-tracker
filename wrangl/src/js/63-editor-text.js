// ===== Edit PDF: selectable text layer, selection toolbar and style-correct, surgical editing of existing text =====
// Instead of re-typing whole lines in a stand-in font, only the characters you select (or the word you click) are replaced,
// in the same font family / weight / slant / size / colour as the original, fitted to the original width. Everything else on the
// page stays the original, untouched.
{
  const E = W.Editor, { baseOff, CSSFONT } = E.H;
  const mctx = W.canvas(4, 4).getContext('2d');
  const famOf = (t) => (t.mono ? 'Courier' : t.serif ? 'Times' : 'Helvetica');
  const cssFont = (t, px) => `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${px}px ${CSSFONT[famOf(t)]}`;
  const horiz = (t) => Math.abs(t.ang) < 0.03;
  const styleKey = (t) => `${t.font}|${Math.round(t.size * 4)}`;
  const _met = {};
  const metricsOf = (t) => {
    const key = famOf(t) + (t.bold ? 'b' : '') + (t.italic ? 'i' : ''); if (_met[key]) return _met[key];
    mctx.font = cssFont(t, 100); const m = mctx.measureText('Hgx'), a = m.fontBoundingBoxAscent, d = m.fontBoundingBoxDescent;
    return (_met[key] = a ? { a: a / 100, d: d / 100 } : { a: 0.905, d: 0.212 });
  };
  const textNodes = (sp) => { const out = [], w = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) out.push(n); return out; };
  /** [textNode, offset] for character index idx of a span (replaced characters stay in the DOM, hidden, so indices never shift) */
  const locate = (sp, idx) => { let acc = 0, last = null; for (const n of textNodes(sp)) { const len = n.data.length; if (idx <= acc + len) return [n, idx - acc]; acc += len; last = n; } return last ? [last, last.data.length] : [sp, 0]; };
  const charOff = (sp, node, off) => { const r = document.createRange(); r.selectNodeContents(sp); try { r.setEnd(node, off); } catch { return 0; } return r.toString().length; };
  const subtract = (a, b, gone) => { let rs = [[a, b]]; for (const [ga, gb] of gone) rs = rs.flatMap(([x, y]) => [[x, Math.min(y, ga)], [Math.max(x, gb), y]].filter(([p, q]) => q > p)); return rs; };

  // ------------------------------------------------------------------ text layer
  E.prototype.initText = function () {
    if (this.mode !== 'edit') return;
    const tx = (this.tx = { dn: null, raf: 0, pieces: null });
    this.bar = h('div.selbar', { role: 'toolbar', 'aria-label': 'Selected text', hidden: true, onpointerdown: (e) => e.preventDefault() },
      ...[['copy', 'Copy', 'Copy the selected text', () => this.txCopyBtn()], ['text-cursor-input', 'Edit', 'Edit the selected text', () => this.txEditBtn()], ['highlighter', 'Highlight', 'Highlight the selected text', () => this.txHighlightBtn()], ['eraser', 'Delete', 'Remove the selected text', () => this.txDeleteBtn()]]
        .map(([icon, label, title, fn]) => h('button.btn.sm', { type: 'button', title, html: ic(icon, 15) + `<span>${label}</span>`, onclick: fn })));
    document.body.appendChild(this.bar);
    const on = (t, ev, fn, opt) => { t.addEventListener(ev, fn, opt); (tx.off ||= []).push(() => t.removeEventListener(ev, fn, opt)); };
    on(this.pagesEl, 'pointerdown', (e) => this.txDown(e)); on(this.pagesEl, 'pointerup', (e) => this.txUp(e)); on(this.pagesEl, 'pointermove', (e) => this.txMove(e)); on(this.pagesEl, 'dblclick', (e) => this.txDbl(e));
    on(document, 'selectionchange', () => { const s = getSelection(); if (!s || s.isCollapsed) this.txHideBar(); });
    on(document, 'copy', (e) => this.txCopy(e)); on(window, 'scroll', () => this.txPlaceBar(), { passive: true, capture: true }); on(document, 'keyup', (e) => { if (e.shiftKey || e.key === 'Escape') this.txUpdateBar(); });
  };
  E.prototype.destroyText = function () { const tx = this.tx; if (!tx) return; (tx.off || []).forEach((f) => f()); this.bar && this.bar.remove(); };

  E.prototype.buildText = async function (pg) {
    if (pg.textBuilt || pg.textBuilding) return; pg.textBuilding = true;
    try {
      let data = this.runs.get(pg.i); if (!data) { data = (await P.text(this.item, { pages: [pg.i] }))[0]; this.runs.set(pg.i, data); }
      pg.items = data.items; pg.tl.innerHTML = ''; pg.spans = new Map(); pg.gone = null;
      const k = this.k, frag = document.createDocumentFragment();
      data.items.forEach((t, i) => {
        if (!t.str || t.ex === undefined) return;
        const fs = t.size * k, met = metricsOf(t), A = met.a * fs, D = met.d * fs; mctx.font = cssFont(t, fs);
        const nat = mctx.measureText(t.str).width || 1; t.sx = U.clamp((t.w * k) / nat, 0.3, 3);
        const sp = document.createElement('span'); sp.dataset.i = i; sp.textContent = t.str; sp._t = t;
        sp.style.cssText = `left:${t.ex * k}px;top:${t.ey * k - A}px;font:${cssFont(t, fs)};line-height:${A + D}px;transform-origin:0 ${A}px;transform:${t.ang ? `rotate(${t.ang}rad) ` : ''}scaleX(${t.sx})`;
        frag.appendChild(sp); pg.spans.set(i, sp);
      });
      pg.tl.appendChild(frag); pg.textBuilt = true; this.syncGone();
      const hasText = data.items.some((t) => t.str.trim()), picture = !hasText && this.txHasInk(pg);
      if (hasText) this.textPages = (this.textPages || 0) + 1; else if (picture) this.picturePages = (this.picturePages || 0) + 1;
      const was = this.picturePdf; this.picturePdf = !!this.picturePages && !this.textPages; if (this.picturePdf !== was) this.renderProps();   // the hint line below the toolbar says it too, not just a toast that disappears
      if (!this.noTextShown && picture) { this.noTextShown = true; W.toast('This page has no selectable text; it looks scanned. Run “OCR PDF” first and its text becomes selectable and editable.', 'info', 7000); }
    } finally { pg.textBuilding = false; }
  };
  E.prototype.txHasInk = function (pg) {
    const cv = pg.canvas; if (!pg.rendered || cv.width < 10) return false; const g = cv.getContext('2d'); let d; try { d = g.getImageData(0, 0, cv.width, cv.height).data; } catch { return false; }
    let n = 0; for (let i = 0; i < d.length; i += 64) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++; return n > d.length / 64 * 0.02;
  };

  /** keep the text layer in step with the objects: characters under a replacement/deletion are hidden (and unselectable) until it is undone */
  E.prototype.txPaint = function (pg, j, ranges) {
    const sp = pg.spans.get(j); if (!sp) return; const str = pg.items[j].str;
    if (!ranges.length) { sp.textContent = str; return; }
    sp.textContent = ''; let pos = 0;
    for (const [a0, b] of ranges.slice().sort((x, y) => x[0] - y[0])) { const a = Math.max(a0, pos); if (b <= a) continue; if (a > pos) sp.append(document.createTextNode(str.slice(pos, a))); const ins = document.createElement('ins'); ins.className = 'gone'; ins.textContent = str.slice(a, b); sp.append(ins); pos = b; }
    if (pos < str.length) sp.append(document.createTextNode(str.slice(pos)));
  };
  E.prototype.syncGone = function () {
    for (const pg of this.pages) {
      if (!pg.spans) continue;
      const want = new Map(); for (const o of this.objs) if (o.page === pg.i && o.gone) for (const [j, a, b] of o.gone) { if (!want.has(j)) want.set(j, []); want.get(j).push([a, b]); }
      const prev = pg.gone || new Map();
      for (const j of new Set([...prev.keys(), ...want.keys()])) if (JSON.stringify(want.get(j) || []) !== JSON.stringify(prev.get(j) || [])) this.txPaint(pg, j, want.get(j) || []);
      pg.gone = want;
    }
  };
  E.prototype.txGone = function (pg, j) { return (pg.gone && pg.gone.get(j)) || []; };

  // ------------------------------------------------------------------ geometry and characters
  /** items on the same baseline as item j, left to right (horizontal text only) */
  E.prototype.txLine = function (pg, j) {
    const t0 = pg.items[j]; if (!horiz(t0)) return [j]; const out = [];
    pg.items.forEach((t, i) => { if (t.str && pg.spans.has(i) && horiz(t) && Math.abs(t.ey - t0.ey) < Math.max(t.size, t0.size) * 0.35) out.push(i); });
    return out.sort((a, b) => pg.items[a].ex - pg.items[b].ex || a - b);
  };
  E.prototype.txChars = function (pg, idxs) {
    const out = []; let prev = null;
    for (const j of idxs) {
      const t = pg.items[j], gone = this.txGone(pg, j);
      if (prev && t.ex - (prev.ex + prev.w) > Math.max(prev.size, t.size) * 0.18) out.push({ gap: true });
      for (let c = 0; c < t.str.length; c++) out.push({ j, c, ch: t.str[c], gone: gone.some(([a, b]) => c >= a && c < b) });
      prev = t;
    }
    return out;
  };
  E.prototype.txRect = function (pg, j, a, b) {
    const sp = pg.spans.get(j), r = document.createRange(), s = locate(sp, a), e = locate(sp, b); r.setStart(s[0], s[1]); r.setEnd(e[0], e[1]);
    const rc = r.getBoundingClientRect(), er = pg.el.getBoundingClientRect(), k = er.width / pg.w; return { x0: (rc.left - er.left) / k, x1: (rc.right - er.left) / k };
  };
  /** the span under the pointer and the character boundary nearest to it */
  E.prototype.txHit = function (x, y) {
    const el = document.elementFromPoint(x, y), sp = el && el.closest && el.closest('.tl > span'); if (!sp) return null;
    const pg = sp.parentElement.parentElement._pg; if (!pg || !pg.items) return null; const j = +sp.dataset.i, t = pg.items[j]; let c = null;
    const cr = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    if (cr && sp.contains(cr.startContainer)) c = charOff(sp, cr.startContainer, cr.startOffset);
    else if (document.caretPositionFromPoint) { const cp = document.caretPositionFromPoint(x, y); if (cp && sp.contains(cp.offsetNode)) c = charOff(sp, cp.offsetNode, cp.offset); }
    if (c == null) { const rc = sp.getBoundingClientRect(); c = Math.round(((x - rc.left) / Math.max(1, rc.width)) * t.str.length); }
    return { pg, sp, j, c: U.clamp(c, 0, t.str.length) };
  };
  /** the word at character boundary c of item j: {pieces, caret} (a word never crosses a gap, a space or a style change) */
  E.prototype.txWord = function (pg, j, c) {
    const chars = this.txChars(pg, this.txLine(pg, j)), key = styleKey(pg.items[j]);
    let at = chars.findIndex((x) => x.j === j && x.c === c); if (at < 0) at = chars.findIndex((x) => x.j === j && x.c === c - 1); if (at < 0) return null;
    const isW = (x) => x && !x.gap && !x.gone && !/\s/.test(x.ch) && styleKey(pg.items[x.j]) === key;
    const boundary = at; if (!isW(chars[at])) { if (isW(chars[at - 1])) at--; else if (isW(chars[at + 1])) at++; else return null; }
    let s = at, e = at; while (isW(chars[s - 1])) s--; while (isW(chars[e + 1])) e++;
    const pieces = []; for (let i = s; i <= e; i++) { const x = chars[i], last = pieces[pieces.length - 1]; if (last && last.j === x.j && last.b === x.c) last.b++; else pieces.push({ pg, j: x.j, a: x.c, b: x.c + 1 }); }
    return { pieces, caret: U.clamp(boundary - s, 0, e - s + 1) };
  };
  /** DOM range -> [{pg,j,a,b}] in reading order, minus characters that were already replaced */
  E.prototype.txPieces = function (rng) {
    const out = [];
    for (const pg of this.pages) {
      if (!pg.spans || !rng.intersectsNode(pg.tl)) continue;
      for (const [j, sp] of pg.spans) {
        if (!rng.intersectsNode(sp)) continue; const len = pg.items[j].str.length;
        const a = sp.contains(rng.startContainer) ? charOff(sp, rng.startContainer, rng.startOffset) : 0, b = sp.contains(rng.endContainer) ? charOff(sp, rng.endContainer, rng.endOffset) : len;
        for (const [x, y] of subtract(Math.max(0, a), Math.min(len, b), this.txGone(pg, j))) out.push({ pg, j, a: x, b: y });
      }
    }
    return out;
  };
  /** pieces -> same-line, same-style segments with their page-space extents */
  E.prototype.txSegments = function (pg, pieces) {
    const segs = []; let cur = null;
    for (const p of pieces) {
      const t = pg.items[p.j], key = styleKey(t), rc = this.txRect(pg, p.j, p.a, p.b), text = t.str.slice(p.a, p.b);
      if (cur && cur.key === key && Math.abs(cur.y - t.ey) < t.size * 0.35 && rc.x0 - cur.x1 < t.size * 1.4 && rc.x1 > cur.x0) {
        cur.text += (rc.x0 - cur.x1 > t.size * 0.18 && !/\s$/.test(cur.text) && !/^\s/.test(text) ? ' ' : '') + text; cur.x1 = Math.max(cur.x1, rc.x1); cur.x0 = Math.min(cur.x0, rc.x0); cur.srcs.push([p.j, p.a, p.b]);
      } else segs.push((cur = { key, t, y: t.ey, size: t.size, x0: rc.x0, x1: rc.x1, text, srcs: [[p.j, p.a, p.b]], horiz: horiz(t) }));
    }
    return segs.filter((s) => s.text.length);
  };
  E.prototype.txText = function (pieces) {
    let out = '', prev = null;
    for (const p of pieces) {
      const t = p.pg.items[p.j], s = t.str.slice(p.a, p.b);
      if (prev) { if (prev.pg !== p.pg) out += '\n\n'; else if (Math.abs(t.ey - prev.t.ey) > Math.min(t.size, prev.t.size) * 0.5) out += '\n'; else if (t.ex - (prev.t.ex + prev.t.w) > t.size * 0.15 && !/\s$/.test(out) && !/^\s/.test(s)) out += ' '; }
      out += s; prev = { pg: p.pg, t };
    }
    return out;
  };

  // ------------------------------------------------------------------ pointer: click-to-edit, hover, double-click, toolbar
  E.prototype.txDown = function (e) { this.txHideBar(); this.tx.dn = null; if (e.button) return; const sp = e.target.closest && e.target.closest('.tl > span'); if (sp) this.tx.dn = { x: e.clientX, y: e.clientY }; };
  E.prototype.txUp = function (e) {
    const dn = this.tx.dn; this.tx.dn = null; const x = e.clientX, y = e.clientY;
    if (this.tool === 'edittext' && dn && !e.button && Math.hypot(x - dn.x, y - dn.y) < 5 && (!getSelection() || getSelection().isCollapsed)) { setTimeout(() => this.txClickEdit(x, y), 0); return; }
    setTimeout(() => this.txUpdateBar(), 0);
  };
  E.prototype.txDbl = function (e) {
    if (this.tool !== 'select' && this.tool !== 'edittext') return; const hit = this.txHit(e.clientX, e.clientY); if (!hit) return;
    const w = this.txWord(hit.pg, hit.j, hit.c); if (!w) return; e.preventDefault(); this.txSelectPieces(w.pieces);
  };
  E.prototype.txSelectPieces = function (pieces) {
    const f = pieces[0], l = pieces[pieces.length - 1], r = document.createRange(), s = locate(f.pg.spans.get(f.j), f.a), t = locate(l.pg.spans.get(l.j), l.b);
    r.setStart(s[0], s[1]); r.setEnd(t[0], t[1]); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); this.txUpdateBar();
  };
  E.prototype.txClickEdit = function (x, y) {
    const hit = this.txHit(x, y); if (!hit) return; const t = hit.pg.items[hit.j];
    if (!horiz(t)) { W.toast('Rotated text can be selected and copied, but not edited here.', 'info'); return; }
    const w = this.txWord(hit.pg, hit.j, hit.c); if (!w) { this.txEditExisting(x, y); return; } const segs = this.txSegments(hit.pg, w.pieces); if (!segs.length) return;
    this.txHover(null); this.txMakeEdits(hit.pg, segs, { caret: w.caret });
  };
  /** a click on text you already replaced re-opens that replacement */
  E.prototype.txEditExisting = function (x, y) {
    const o = this.objs.find((q) => q.type === 'text' && q.node && q.node.isConnected && (() => { const r = q.node.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; })());
    if (o) { this.select(o.id); this.editText(o.id); }
  };
  E.prototype.txMove = function (e) {
    if (this.tool !== 'edittext' || e.buttons || this.drag) { if (this.tx.hov) this.txHover(null); return; }
    if (this.tx.raf) return; const x = e.clientX, y = e.clientY;
    this.tx.raf = requestAnimationFrame(() => {
      this.tx.raf = 0; const hit = this.txHit(x, y), w = hit && horiz(hit.pg.items[hit.j]) && this.txWord(hit.pg, hit.j, hit.c);
      if (!w) { this.txHover(null); return; } const segs = this.txSegments(hit.pg, w.pieces); this.txHover(segs.length ? { pg: hit.pg, seg: segs[0] } : null);
    });
  };
  E.prototype.txHover = function (v) {
    if (!v) { if (this.tx.hov) { this.tx.hov.remove(); this.tx.hov = null; } return; }
    const { pg, seg } = v, k = this.k, el = this.tx.hov && this.tx.hov.parentElement === pg.et ? this.tx.hov : (this.tx.hov && this.tx.hov.remove(), pg.et.appendChild(h('div.etr-hover')));
    this.tx.hov = el; Object.assign(el.style, { left: (seg.x0 - 1) * k + 'px', top: (seg.y - seg.size * 0.95) * k + 'px', width: (seg.x1 - seg.x0 + 2) * k + 'px', height: seg.size * 1.25 * k + 'px' });
  };

  // ------------------------------------------------------------------ selection toolbar
  E.prototype.txUpdateBar = function () {
    if (this.tool !== 'select' && this.tool !== 'edittext') return this.txHideBar();
    const sel = getSelection(); if (!sel || !sel.rangeCount || sel.isCollapsed) return this.txHideBar();
    const rng = sel.getRangeAt(0), pieces = this.txPieces(rng); if (!pieces.some((p) => /\S/.test(p.pg.items[p.j].str.slice(p.a, p.b)))) return this.txHideBar();
    this.tx.pieces = pieces; this.tx.rng = rng.cloneRange(); this.bar.hidden = false; this.txPlaceBar();
  };
  E.prototype.txPlaceBar = function () {
    if (!this.bar || this.bar.hidden || !this.tx.rng) return; const r = this.tx.rng.getBoundingClientRect(), bw = this.bar.offsetWidth || 260;
    let top = r.top - 46; if (top < 70) top = r.bottom + 10; this.bar.style.top = U.clamp(top, 8, innerHeight - 52) + 'px'; this.bar.style.left = U.clamp(r.left + r.width / 2 - bw / 2, 8, innerWidth - bw - 8) + 'px';
  };
  E.prototype.txHideBar = function () { if (this.bar) this.bar.hidden = true; };
  E.prototype.txCopy = function (e) {
    const sel = getSelection(); if (!sel || !sel.rangeCount || sel.isCollapsed || !this.pagesEl.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    const pieces = this.txPieces(sel.getRangeAt(0)); if (!pieces.length) return; e.clipboardData.setData('text/plain', this.txText(pieces)); e.preventDefault();
  };
  E.prototype.txCopyBtn = async function () {
    const pieces = this.tx.pieces; if (!pieces) return; const text = this.txText(pieces); let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { try { ok = document.execCommand('copy'); } catch { } }
    W.toast(ok ? 'Copied.' : 'Could not copy. Press Ctrl+C instead.', ok ? 'ok' : 'err');
  };
  E.prototype.txGroup = function () {
    const pieces = this.tx.pieces || []; const pg = pieces.length && pieces[0].pg; if (!pg) return null;
    if (pieces.some((p) => p.pg !== pg)) { W.toast('Select text on one page to do that.', 'info'); return null; }
    const segs = this.txSegments(pg, pieces); if (!segs.length) return null;
    return { pg, segs };
  };
  E.prototype.txEditBtn = function () {
    const g = this.txGroup(); if (!g) return; if (g.segs.some((s) => !s.horiz)) { W.toast('Rotated text can be selected and copied, but not edited here.', 'info'); return; }
    getSelection().removeAllRanges(); this.txHideBar(); this.txMakeEdits(g.pg, g.segs, { all: true });
  };
  E.prototype.txHighlightBtn = function () {
    const g = this.txGroup(); if (!g) return; getSelection().removeAllRanges(); this.txHideBar();
    for (const s of g.segs) { const o = { id: U.uid(), type: 'highlight', page: g.pg.i, x: s.x0, y: s.y - s.size * 0.88, w: s.x1 - s.x0, h: s.size * 1.15, color: this.style.hl, opacity: 0.45 }; this.objs.push(o); this.draw(o); }
    this.commit();
  };
  E.prototype.txDeleteBtn = function () {
    const g = this.txGroup(); if (!g) return; if (g.segs.some((s) => !s.horiz)) { W.toast('Rotated text can be selected and copied, but not removed here.', 'info'); return; }
    getSelection().removeAllRanges(); this.txHideBar();
    for (const s of g.segs) { const col = this.sampleColors(g.pg, { x: s.x0, x2: s.x1, y: s.y, size: s.size }); const o = this.txCover(g.pg, s, col.bg); this.objs.push(o); this.draw(o); }
    this.commit();
  };

  // ------------------------------------------------------------------ colours and the edit itself
  E.prototype.sampleColors = function (pg, r) {
    const cv = pg.canvas; if (!pg.rendered || cv.width < 10) return { bg: '#ffffff', fg: '#000000' };
    const s = pg.scale, g = cv.getContext('2d'), x0 = Math.max(0, Math.floor((r.x - 2) * s)), y0 = Math.max(0, Math.floor((r.y - r.size * 0.95) * s)), w = Math.max(2, Math.ceil((r.x2 - r.x + 4) * s)), hh = Math.max(2, Math.ceil(r.size * 1.25 * s));
    let img; try { img = g.getImageData(x0, y0, Math.min(w, cv.width - x0), Math.min(hh, cv.height - y0)).data; } catch { return { bg: '#ffffff', fg: '#000000' }; }
    const counts = new Map(); for (let i = 0; i < img.length; i += 4) { const key = ((img[i] >> 4) << 8) | ((img[i + 1] >> 4) << 4) | (img[i + 2] >> 4); counts.set(key, (counts.get(key) || 0) + 1); }
    let bestK = 0, bc = -1; counts.forEach((c, kk) => { if (c > bc) { bc = c; bestK = kk; } });
    const bgc = [((bestK >> 8) & 15) * 17, ((bestK >> 4) & 15) * 17, (bestK & 15) * 17]; let far = null, fd = -1;
    for (let i = 0; i < img.length; i += 4) { const d = (img[i] - bgc[0]) ** 2 + (img[i + 1] - bgc[1]) ** 2 + (img[i + 2] - bgc[2]) ** 2; if (d > fd) { fd = d; far = [img[i], img[i + 1], img[i + 2]]; } }   // the ink is whatever is furthest from the background: works for light text on dark too
    const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    const lum = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    return { bg: hex(bgc), fg: fd < 1600 ? (lum(bgc) > 128 ? '#000000' : '#ffffff') : hex(far) };
  };
  /** the box that hides the original characters (the exporter drops it again when it can remove the characters themselves) */
  E.prototype.txCover = function (pg, s, bg) {
    return { id: U.uid(), type: 'whiteout', page: pg.i, x: s.x0 - 0.5, y: s.y - s.size * 0.92, w: s.x1 - s.x0 + 1, h: s.size * 1.2, fill: bg, locked: true, gone: s.srcs, gb: Math.round(s.y * 100) / 100, gs: Math.round(s.size * 100) / 100, gx: [Math.round(s.x0 * 100) / 100, Math.round(s.x1 * 100) / 100], gt: s.text };
  };
  E.prototype.txMakeEdits = function (pg, segs, { caret = null, all = false } = {}) {
    const made = [];
    for (const s of segs) {
      const t = s.t, fam = famOf(t), col = this.sampleColors(pg, { x: s.x0, x2: s.x1, y: s.y, size: s.size });
      mctx.font = cssFont(t, s.size * 20); const nat = mctx.measureText(s.text).width / 20;
      let sx = nat > 0 ? (s.x1 - s.x0) / nat : 1; sx = Math.abs(sx - 1) < 0.025 ? 1 : U.clamp(sx, 0.75, 1.3);   // fit the original footprint when the stand-in font is wider/narrower
      const cover = this.txCover(pg, s, col.bg);
      const o = { id: U.uid(), type: 'text', page: pg.i, x: s.x0, y: s.y - baseOff(fam, s.size), w: null, text: s.text, size: Math.round(s.size * 10) / 10, family: fam, bold: t.bold, italic: t.italic, underline: false, color: col.fg, align: 'left', opacity: 1, cover: cover.id };
      if (sx !== 1) o.sx = Math.round(sx * 1000) / 1000;
      this.objs.push(cover, o); this.draw(cover); this.draw(o); made.push(o);
    }
    if (!made.length) return null;
    this.commit(); this.select(made[0].id); this.editText(made[0].id, { caret, all }); return made[0];
  };
  /** edit a text object; plain text only (no rich formatting from shortcuts or paste) */
  E.prototype.editText = function (id, { caret = null, all = false } = {}) {
    const o = this.get(id); if (!o || !o.node) return; const n = o.node; n._editing = true;
    n.contentEditable = 'plaintext-only'; if (n.contentEditable !== 'plaintext-only') n.contentEditable = 'true';
    n.focus({ preventScroll: true }); const r = document.createRange(), s = getSelection(), tn = n.firstChild;
    if (all || !tn) r.selectNodeContents(n); else if (caret != null) { r.setStart(tn, Math.min(caret, tn.length)); r.collapse(true); } else { r.selectNodeContents(n); r.collapse(false); }
    s.removeAllRanges(); s.addRange(r); this.drawSel();
  };

  // ------------------------------------------------------------------ export: really remove the original text
  /**
   * For every replacement / deletion, drop the original glyphs from the page content. Returns Map coverId -> {visible} for the regions that were
   * removed cleanly (their cover box is then not drawn). The saved result is re-read to make sure nothing was left behind.
   */
  E.prototype.txRemoveOriginals = async function (doc, byPage) {
    const clean = new Map(), regionsByPage = new Map(), undo = new Map(); let total = 0, damaged = 0;
    for (const [pi, objs] of byPage) {
      const regions = objs.filter((o) => o.type === 'whiteout' && o.gone && o.gb != null).map((o) => ({ id: o.id, baseline: o.gb, size: o.gs, x0: o.gx[0], x1: o.gx[1], text: o.gt }));
      if (!regions.length) continue; total += regions.length;
      let r; try { r = await P.removeText(doc, this.pdfjs, pi, regions); } catch (e) { console.warn('removeText failed', e); r = new Map(); }
      const done = regions.filter((rg) => r.get(rg.id) && r.get(rg.id).ok);
      for (const rg of done) { clean.set(rg.id, { visible: r.get(rg.id).visible, pi }); }
      if (done.length) { regionsByPage.set(pi, done); undo.set(pi, r.undo); }
    }
    let snap = null;   // the document as it is after removal (serialised once, used by both checks below)
    if (regionsByPage.size) {
      snap = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
      let chk = null; try { chk = await P.removalCheck(this.pdfjs, snap, regionsByPage); } catch (e) { console.warn('verify failed', e); }
      if (!chk) clean.clear();   // could not verify, so do not rely on it: covers are kept
      else {
        for (const pi of chk.damaged) { const u = undo.get(pi); if (u) u(); damaged++; for (const [id, v] of [...clean]) if (v.pi === pi) clean.delete(id); }   // something else changed on that page: put it back exactly as it was
        for (const id of chk.leftover) clean.delete(id);
      }
    }
    for (const [id, v] of [...clean]) if (!v.visible) clean.delete(id);   // invisible (OCR) text alone does not hide the picture, so those stay covered
    if (clean.size) {   // the old words may also live in the title, bookmarks, comments... (not rewritten: say so)
      try {
        const phrases = [...clean.keys()].map((id) => { for (const objs of byPage.values()) { const o = objs.find((q) => q.id === id); if (o) return o.gt; } return ''; }).filter(Boolean);
        const pages = [...new Set([...clean.values()].map((v) => v.pi))];
        const hits = await P.residualMentions(snap, phrases, doc, pages);
        if (hits === null) W.toast('The old text is gone from the pages, but I could not double-check the rest of the file (properties, bookmarks, comments) for copies of it.', 'info', 8000);
        else if (hits.length) { const where = [...new Set(hits.map((h) => h.where))].slice(0, 3).join(', '), words = [...new Set(hits.map((h) => '“' + h.phrase + '”'))].slice(0, 3).join(', ');
          W.toast(`The old text is gone from the pages, but ${words} also appears in ${where}. Edit those with the Metadata or Privacy tools if it matters.`, 'info', 11000); }
      } catch (e) { console.warn('residual scan failed', e); }
    }
    const covered = total - clean.size;
    if (covered) W.toast(`${U.plural(covered, 'edited piece')} could not be removed from the file's own text (scanned, image or unusual text), so ${covered === 1 ? 'it is' : 'they are'} only covered. If the old text must not be recoverable, use Redact PDF.`, 'info', 9000);
    return clean;
  };
}
