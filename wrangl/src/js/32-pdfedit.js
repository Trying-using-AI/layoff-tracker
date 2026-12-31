// ===== Remove text from a page's content stream =====
// Edit PDF used to paint a white box over the old text, which leaves the original in the file (searchable, copyable, visible to anyone who
// looks). This finds the exact glyphs inside an edited region and deletes them from the page content, so the old text is really gone.
//   1. pdf.js interprets the page: for every show-text operation we learn each glyph (code, width, unicode) and where it lands on the page.
//   2. glyphs inside a region (same baseline, same size, centre within the region's extent) are marked for removal and checked against the
//      text we expected to remove.
//   3. the raw content stream is tokenised and each affected Tj/TJ/'/" operator is rewritten as a TJ that omits those glyphs; a kerning
//      number stands in for every removed glyph so all following text keeps its exact position.
// Anything it cannot do safely (text inside forms, outlined/imaged text, unusual encodings, a stream it cannot align) is reported, so the
// caller can keep a cover for it and tell the user.
{
  const WS = new Set([0, 9, 10, 12, 13, 32]), DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

  /** content stream -> [{op, args, s, e}] where s..e is the byte range of the operands plus the operator */
  function parseContent(b) {
    const n = b.length; let i = 0;
    const skip = () => { for (;;) { while (i < n && WS.has(b[i])) i++; if (b[i] === 0x25) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; } else return; } };
    const readString = () => {
      const out = []; let depth = 1; i++;
      while (i < n && depth) {
        const c = b[i++];
        if (c === 0x5c) {
          const d = b[i++];
          if (d === 0x6e) out.push(10); else if (d === 0x72) out.push(13); else if (d === 0x74) out.push(9); else if (d === 0x62) out.push(8); else if (d === 0x66) out.push(12);
          else if (d >= 0x30 && d <= 0x37) { let v = d - 0x30, k = 1; while (k < 3 && b[i] >= 0x30 && b[i] <= 0x37) { v = v * 8 + (b[i++] - 0x30); k++; } out.push(v & 255); }
          else if (d === 13) { if (b[i] === 10) i++; } else if (d === 10) { /* line continuation */ } else out.push(d);
        } else if (c === 0x28) { depth++; out.push(c); } else if (c === 0x29) { depth--; if (depth) out.push(c); } else out.push(c);
      }
      return Uint8Array.from(out);
    };
    const hexv = (c) => (c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 0x37 : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1);
    const readObj = () => {
      skip(); const c = b[i];
      if (c === 0x28) return { k: 'str', v: readString() };
      if (c === 0x3c) {
        if (b[i + 1] === 0x3c) { i += 2; const d = []; for (;;) { skip(); if (i >= n) break; if (b[i] === 0x3e && b[i + 1] === 0x3e) { i += 2; break; } d.push(readObj()); } return { k: 'dict', v: d }; }
        i++; const hx = []; while (i < n && b[i] !== 0x3e) { const v = hexv(b[i++]); if (v >= 0) hx.push(v); } i++; if (hx.length % 2) hx.push(0);
        const out = new Uint8Array(hx.length / 2); for (let j = 0; j < out.length; j++) out[j] = hx[2 * j] * 16 + hx[2 * j + 1]; return { k: 'str', v: out };
      }
      if (c === 0x5b) { i++; const a = []; for (;;) { skip(); if (i >= n) break; if (b[i] === 0x5d) { i++; break; } a.push(readObj()); } return { k: 'arr', v: a }; }
      if (c === 0x2f) { const s = i++; while (i < n && !WS.has(b[i]) && !DELIM.has(b[i])) i++; return { k: 'name', v: String.fromCharCode(...b.subarray(s + 1, i)) }; }
      if ((c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2d || c === 0x2e) {
        const s = i; while (i < n && ((b[i] >= 0x30 && b[i] <= 0x39) || b[i] === 0x2b || b[i] === 0x2d || b[i] === 0x2e)) i++;
        if (i >= n || WS.has(b[i]) || DELIM.has(b[i])) { const v = parseFloat(String.fromCharCode(...b.subarray(s, i))); if (!Number.isNaN(v)) return { k: 'num', v }; }
        while (i < n && !WS.has(b[i]) && !DELIM.has(b[i])) i++; return { k: 'kw', v: String.fromCharCode(...b.subarray(s, i)) };
      }
      if (DELIM.has(c)) { i++; return { k: 'junk', v: null }; }
      const s = i; while (i < n && !WS.has(b[i]) && !DELIM.has(b[i])) i++; return { k: 'kw', v: String.fromCharCode(...b.subarray(s, i)) };
    };
    const ops = []; let args = [], astart = -1;
    for (;;) {
      skip(); if (i >= n) break; const start = i, o = readObj();
      if (o.k === 'kw' && !/^(true|false|null)$/.test(o.v)) {
        if (o.v === 'BI') {   // inline image: skip to the matching EI
          for (;;) { skip(); if (i >= n) break; const t = readObj(); if (t.k === 'kw' && t.v === 'ID') break; }
          i++; let found = false;
          while (i < n - 1) { if (b[i] === 0x45 && b[i + 1] === 0x49 && WS.has(b[i - 1]) && (i + 2 >= n || WS.has(b[i + 2]) || DELIM.has(b[i + 2]))) { found = true; break; } i++; }
          i = found ? i + 2 : n; ops.push({ op: 'BI', args: [], s: start, e: i }); args = []; astart = -1; continue;
        }
        ops.push({ op: o.v, args, s: astart >= 0 ? astart : start, e: i }); args = []; astart = -1;
      } else { args.push(o); if (astart < 0) astart = start; }
    }
    return ops;
  }

  const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

  /** every show-text operation of the page with the page position of each glyph */
  function interpret(OPS, ol, vt, fontOf) {
    const shows = []; const I = [1, 0, 0, 1, 0, 0];
    let ctm = I, tm = I, tlm = I, stack = [], fs = 0, font = null, tc = 0, tw = 0, th = 1, rise = 0, lead = 0, mode = 0, form = 0;
    const save = () => stack.push({ ctm, tm, tlm, fs, font, tc, tw, th, rise, lead, mode });
    const restore = () => { const s = stack.pop(); if (s) ({ ctm, tm, tlm, fs, font, tc, tw, th, rise, lead, mode } = s); };
    const moveText = (x, y) => { tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; };
    const show = (glyphs) => {
      const fm0 = (font && font.fontMatrix && font.fontMatrix[0]) || 0.001, vertical = !!(font && font.vertical), items = []; let acc = 0;
      for (const g of glyphs) {
        if (typeof g === 'number') { const tx = (-g / 1000) * fs * th; items.push({ num: g, tx }); acc += tx; continue; }
        const w0 = g.width * fm0, sp = (g.isSpace ? tw : 0), tx = (w0 * fs + tc + sp) * th, M = mul(mul(mul([1, 0, 0, 1, acc, 0], tm), ctm), vt);
        items.push({ g, tx, x: rise * M[2] + M[4], y: rise * M[3] + M[5], adv: tx * Math.hypot(M[0], M[1]), size: fs * Math.hypot(M[2], M[3]), ang: Math.atan2(M[1], M[0]),
          comp: -(w0 * 1000 + ((tc + sp) * 1000) / (fs || 1)), uni: g.unicode, cc: g.originalCharCode });
        acc += tx;
      }
      shows.push({ items, form, mode, vertical, fs });
      tm = mul([1, 0, 0, 1, acc, 0], tm);
    };
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i], a = ol.argsArray[i];
      switch (fn) {
        case OPS.save: save(); break; case OPS.restore: restore(); break;
        case OPS.transform: ctm = mul(a, ctm); break;
        case OPS.paintFormXObjectBegin: save(); if (a && a[0]) ctm = mul(a[0], ctm); form++; break;
        case OPS.paintFormXObjectEnd: restore(); form = Math.max(0, form - 1); break;
        case OPS.beginText: tm = tlm = I; break;
        case OPS.setLeading: lead = a[0]; break;
        case OPS.setCharSpacing: tc = a[0]; break; case OPS.setWordSpacing: tw = a[0]; break;
        case OPS.setHScale: th = a[0] / 100; break;
        case OPS.setTextRenderingMode: mode = a[0]; break; case OPS.setTextRise: rise = a[0]; break;
        case OPS.setFont: font = fontOf(a[0]); fs = a[1]; break;
        case OPS.moveText: moveText(a[0], a[1]); break;
        case OPS.setLeadingMoveText: lead = -a[1]; moveText(a[0], a[1]); break;
        case OPS.setTextMatrix: tm = tlm = a.slice(0, 6); break;
        case OPS.nextLine: moveText(0, -lead); break;
        case OPS.showText: case OPS.showSpacedText: show(a[0]); break;
        case OPS.nextLineShowText: moveText(0, -lead); show(a[0]); break;
        case OPS.nextLineSetSpacingShowText: tw = a[0]; tc = a[1]; moveText(0, -lead); show(a[2]); break;
      }
    }
    return shows;
  }

  const hex = (bytes) => '<' + Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('') + '>';
  const fmt = (v) => { const s = (Math.round(v * 1000) / 1000).toString(); return s === '-0' ? '0' : s; };
  const norm = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '');

  /** the replacement operator text for a show operation after dropping the flagged glyphs; null when the operator does not line up with pdf.js */
  function rebuild(raw, show) {
    let elems; const o = raw.op;
    if (o === 'TJ') { const a = raw.args[0]; if (!a || a.k !== 'arr') return null; elems = a.v; }
    else { const s = raw.args[raw.args.length - 1]; if (!s || s.k !== 'str') return null; elems = [s]; }
    const gl = show.items.filter((x) => x.g); let bytes = 0, nums = 0; for (const e of elems) { if (e.k === 'str') bytes += e.v.length; else if (e.k === 'num') nums++; else return null; }
    if (show.items.length - gl.length !== nums) return null;
    const cb = gl.length && bytes === gl.length ? 1 : gl.length && bytes === gl.length * 2 ? 2 : 0; if (!cb) return null;
    const out = []; let chunk = [], gi = 0, pend = 0;
    const flush = () => { if (chunk.length) { out.push(hex(chunk)); chunk = []; } };
    const num = (v) => { pend += v; };
    const emitNum = () => { if (Math.abs(pend) > 1e-6) out.push(fmt(pend)); pend = 0; };
    for (const e of elems) {
      if (e.k === 'num') { flush(); num(e.v); continue; }
      for (let p = 0; p < e.v.length; p += cb) {
        const code = cb === 1 ? e.v[p] : (e.v[p] << 8) | e.v[p + 1], it = gl[gi++];
        if (it.cc !== undefined && it.cc !== code) return null;   // pdf.js and the raw stream disagree: do not guess
        if (it.del) { flush(); num(it.comp); } else { if (pend) { emitNum(); } chunk.push(...(cb === 1 ? [code] : [code >> 8, code & 255])); }
      }
    }
    flush(); emitNum();
    const arr = '[' + out.join(' ') + '] TJ';
    if (o === "'") return 'T* ' + arr;
    if (o === '"') return `${fmt(raw.args[0].v)} Tw ${fmt(raw.args[1].v)} Tc T* ` + arr;
    return arr;
  }

  /**
   * regions: [{id, baseline, size, x0, x1, text}] in page (viewport, y-down) points.
   * Returns Map id -> {ok, visible, removed, reason}. ok: every glyph of the region was removed from the page content; visible: some of it was visible text
   * (invisible OCR text alone does not hide what the eye sees, so the caller still covers that).
   */
  P.removeText = async function (doc, pdfjsDoc, pageIndex, regions) {
    const L = await W.lib('pdflib'), pdfjs = await W.lib('pdfjs'), res = new Map();
    regions.forEach((r) => res.set(r.id, { ok: false, visible: false, removed: 0, reason: '' }));
    const fail = (why, ids) => { (ids || regions.map((r) => r.id)).forEach((id) => { const r = res.get(id); r.ok = false; r.removed = 0; r.reason = r.reason || why; }); return res; };
    let page, ol; try { page = await pdfjsDoc.getPage(pageIndex + 1); ol = await page.getOperatorList(); } catch { return fail('unreadable'); }
    const vp = page.getViewport({ scale: 1 }), OPS = pdfjs.OPS;
    const fontOf = (name) => { try { return page.commonObjs.has(name) ? page.commonObjs.get(name) : null; } catch { return null; } };
    const shows = interpret(OPS, ol, vp.transform, fontOf);
    // 1. which glyphs belong to which region
    const owner = new Map();   // region id -> [{show, item}]
    for (const r of regions) {
      const cand = [];
      for (const s of shows) {
        if (s.vertical) continue;
        for (const it of s.items) {
          if (!it.g || Math.abs(it.ang) > 0.03) continue;
          const cx = it.x + it.adv / 2;
          if (Math.abs(it.y - r.baseline) < 0.3 * r.size && Math.abs(it.size - r.size) < 0.35 * r.size && cx >= r.x0 - 0.4 && cx <= r.x1 + 0.4) cand.push({ s, it });
        }
      }
      owner.set(r.id, cand);
      const rr = res.get(r.id); if (!cand.length) { rr.reason = 'not-text'; continue; }
      if (cand.some((c) => c.s.form)) { rr.reason = 'form'; continue; }
      cand.sort((a, b) => a.it.x - b.it.x);
      const got = norm(cand.map((c) => c.it.uni || '').join('')), want = norm(r.text), known = cand.every((c) => c.it.uni);
      const nonSpace = cand.filter((c) => !/^\s*$/.test(c.it.uni || 'x')).length;
      if (known ? got !== want : Math.abs(nonSpace - want.length) > 1) { rr.reason = 'mismatch'; continue; }
      rr.ok = true;
    }
    const good = regions.filter((r) => res.get(r.id).ok);
    if (!good.length) return res;
    // 2. content stream bytes + operators
    let bytes; const pnode = doc.getPage(pageIndex).node, origContents = pnode.get(L.PDFName.of('Contents'));
    try {
      const cont = pnode.Contents(), list = cont instanceof L.PDFArray ? cont.asArray().map((x) => doc.context.lookup(x)) : cont ? [cont] : [];
      const parts = list.map((s) => (s instanceof L.PDFRawStream ? L.decodePDFRawStream(s).decode() : s.getContents()));
      const total = parts.reduce((n, p) => n + p.length + 1, 0); bytes = new Uint8Array(total); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; bytes[o++] = 10; }
    } catch { return fail('stream', good.map((r) => r.id)); }
    let ops; try { ops = parseContent(bytes); } catch { return fail('stream', good.map((r) => r.id)); }
    const rawShows = ops.filter((p) => p.op === 'Tj' || p.op === 'TJ' || p.op === "'" || p.op === '"'), top = shows.filter((s) => !s.form);
    if (rawShows.length !== top.length) return fail('layout', good.map((r) => r.id));
    // 3. flag the glyphs and build the replacement operators; a region touching an operator we cannot line up with is dropped (never half done)
    let alive = good.slice(), patches = [];
    for (let pass = 0; pass < 4 && alive.length; pass++) {
      top.forEach((s) => s.items.forEach((x) => { x.del = false; }));
      for (const r of alive) for (const c of owner.get(r.id)) c.it.del = true;
      patches = []; const bad = new Set();
      top.forEach((s, i) => { if (!s.items.some((x) => x.del)) return; const rep = rebuild(rawShows[i], s); if (rep == null) bad.add(s); else patches.push({ s: rawShows[i].s, e: rawShows[i].e, rep }); });
      if (!bad.size) break;
      const next = alive.filter((r) => !owner.get(r.id).some((c) => bad.has(c.s)));
      alive.filter((r) => !next.includes(r)).forEach((r) => { const rr = res.get(r.id); rr.ok = false; rr.reason = 'encoding'; });
      alive = next; patches = [];
    }
    if (!alive.length || !patches.length) return res;
    patches.sort((a, b) => a.s - b.s); const enc = new TextEncoder(), chunks = []; let pos = 0;
    for (const p of patches) { chunks.push(bytes.subarray(pos, p.s), enc.encode('\n' + p.rep + '\n')); pos = p.e; } chunks.push(bytes.subarray(pos));
    const outLen = chunks.reduce((n, c) => n + c.length, 0), out = new Uint8Array(outLen); let w = 0; for (const c of chunks) { out.set(c, w); w += c.length; }
    const ref = doc.context.register(doc.context.flateStream(out)); pnode.set(L.PDFName.of('Contents'), ref);
    const origThumb = pnode.get(L.PDFName.of('Thumb')); pnode.delete(L.PDFName.of('Thumb'));   // an embedded page preview would still show the old text
    res.undo = () => { if (origContents) pnode.set(L.PDFName.of('Contents'), origContents); if (origThumb) pnode.set(L.PDFName.of('Thumb'), origThumb); };   // the original streams stay in the document, so this fully restores the page
    for (const r of regions) {
      const rr = res.get(r.id); if (!rr.ok) continue; const cand = owner.get(r.id);
      rr.removed = cand.length; rr.visible = cand.some((c) => c.s.mode !== 3 && c.s.mode !== 7);
    }
    return res;
  };

  /** open saved bytes with pdf.js; a document that was just destroyed leaves its worker shutting down for a moment, so retry instead of failing quietly */
  async function openBytes(pdfjs, bytes) {
    let err; for (let i = 0; i < 5; i++) { try { return await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise; } catch (e) { err = e; await new Promise((r) => setTimeout(r, 60 * (i + 1))); } }
    throw err;
  }
  /** every glyph of a page with its exact position (from the same interpretation the removal uses) */
  async function glyphsOf(page, OPS) {
    const ol = await page.getOperatorList(), fontOf = (n) => { try { return page.commonObjs.has(n) ? page.commonObjs.get(n) : null; } catch { return null; } };
    const out = []; for (const s of interpret(OPS, ol, page.getViewport({ scale: 1 }).transform, fontOf)) for (const it of s.items) if (it.g) out.push({ k: it.uni || '#' + it.cc, x: it.x, y: it.y, cx: it.x + it.adv / 2, size: it.size });
    return out;
  }
  /**
   * Compare a page before and after the removal, glyph by glyph: regions that still have text in them (leftover), and pages where ANY glyph outside the
   * regions went missing or moved (damaged). origDoc: pdf.js document of the original; bytes: the document after removal.
   * regionsByPage: Map pageIndex -> [{id, baseline, size, x0, x1}].
   */
  P.removalCheck = async function (origDoc, bytes, regionsByPage) {
    const pdfjs = await W.lib('pdfjs'), OPS = pdfjs.OPS, leftover = new Set(), damaged = new Set(), dbg = {}; let d;
    try { d = await openBytes(pdfjs, bytes); } catch { return null; }
    const inRegion = (g, regions) => regions.find((r) => Math.abs(g.y - r.baseline) < 0.3 * r.size && g.cx >= r.x0 - 0.4 && g.cx <= r.x1 + 0.4);
    try {
      for (const [pi, regions] of regionsByPage) {
        const A = (await glyphsOf(await origDoc.getPage(pi + 1), OPS)).filter((g) => !inRegion(g, regions)), B = [];
        for (const g of await glyphsOf(await d.getPage(pi + 1), OPS)) { const r = inRegion(g, regions); if (r) leftover.add(r.id); else B.push(g); }
        const group = (L) => { const m = new Map(); for (const g of L) (m.get(g.k) || m.set(g.k, []).get(g.k)).push(g); m.forEach((v) => v.sort((p, q) => p.y - q.y || p.x - q.x)); return m; };
        const ga = group(A), gb = group(B); let bad = A.length !== B.length;
        if (!bad) for (const [k, la] of ga) { const lb = gb.get(k); if (!lb || lb.length !== la.length || la.some((g, i) => Math.abs(g.x - lb[i].x) > 0.3 || Math.abs(g.y - lb[i].y) > 0.3)) { bad = true; (dbg.diff ||= {})[pi] = [k, la.length, lb && lb.length]; break; } }
        if (bad) { damaged.add(pi); (dbg.diff ||= {})[pi] ||= ['count', A.length, B.length]; }
      }
    } finally { if (d.destroy) await d.destroy(); }
    return { leftover, damaged, debug: dbg };
  };
  /**
   * Where else in the saved file do the removed words still appear? (document properties, bookmarks, comments, form values, attachments' names,
   * ActualText tags in the page itself). These are not rewritten, so they are reported instead. phrases: removed strings.
   */
  P.residualMentions = async function (bytes, phrases, doc, pageIdx) {
    const pdfjs = await W.lib('pdfjs'), L = await W.lib('pdflib'), norm = (x) => String(x || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    const need = new Map();   // normalised -> the words as the user knows them
    for (const t of phrases) { const full = String(t || '').trim(); if (norm(full).length >= 4) need.set(norm(full), full); for (const wd of full.split(/\s+/)) if (norm(wd).length >= 6) need.set(norm(wd), wd.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')); }
    if (!need.size) return [];
    const hits = new Map(), check = (where, text) => { const t = norm(text); if (t) for (const [n, label] of need) if (t.includes(n)) hits.set(where + '|' + n, { where, phrase: label }); };
    let d; try { d = await openBytes(pdfjs, bytes); } catch { return null; }
    try {
      try { const m = await d.getMetadata(); Object.entries(m.info || {}).forEach(([k, v]) => { if (typeof v === 'string' && !/^(PDFFormatVersion|IsAcroFormPresent|IsXFAPresent|Language)$/.test(k)) check('the document properties', v); }); if (m.metadata && m.metadata.getRaw) check('the document properties', m.metadata.getRaw()); } catch { }
      try { const walk = (items) => (items || []).forEach((it) => { check('the bookmarks', it.title); walk(it.items); }); walk(await d.getOutline()); } catch { }
      try { const att = await d.getAttachments(); Object.keys(att || {}).forEach((k) => check('an attached file name', k)); } catch { }
      for (let i = 1; i <= d.numPages; i++) { try { for (const a of await (await d.getPage(i)).getAnnotations()) { check('a comment or form field', (a.contentsObj && a.contentsObj.str) || a.contents); check('a comment or form field', a.titleObj && a.titleObj.str); check('a comment or form field', Array.isArray(a.fieldValue) ? a.fieldValue.join(' ') : a.fieldValue); check('a comment or form field', a.alternativeText); } } catch { } }
    } finally { if (d.destroy) await d.destroy(); }
    // ActualText / Alt tags inside the content of the pages that were edited
    try {
      for (const pi of pageIdx || []) {
        const cont = doc.getPage(pi).node.Contents(), list = cont instanceof L.PDFArray ? cont.asArray().map((x) => doc.context.lookup(x)) : cont ? [cont] : [];
        for (const st of list) {
          const b = st instanceof L.PDFRawStream ? L.decodePDFRawStream(st).decode() : st.getContents(), dec = new TextDecoder('latin1');
          for (const op of parseContent(b)) if (op.op === 'BDC') for (const a of op.args) if (a.k === 'dict') { const flat = a.v; for (let i = 0; i + 1 < flat.length; i++) if (flat[i].k === 'name' && /^(ActualText|Alt|E)$/.test(flat[i].v) && flat[i + 1].k === 'str') { const bt = flat[i + 1].v; check('the page’s own tags', bt[0] === 0xfe && bt[1] === 0xff ? new TextDecoder('utf-16be').decode(bt.subarray(2)) : dec.decode(bt)); } }
        }
      }
    } catch { }
    return [...hits.values()];
  };
    P._parseContent = parseContent;
}
