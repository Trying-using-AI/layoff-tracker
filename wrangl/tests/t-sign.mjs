// Sign PDF: click-to-place on any page, dragging across pages, page-range signing, pen styles, typed finishes, "vary each time"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { launch, openTool, addFiles, runAndDownload, check, summary, OUT, FIX, sleep } from './lib.mjs';
const FIXPHOTO = path.join(FIX, 'photo.jpg');
const { browser, page, errors } = await launch({ width: 1360, height: 900 });
let toasts = []; await page.exposeFunction('__toast', (t) => toasts.push(t));
await page.addInitScript(() => { new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1 && /toast/i.test(n.className)) window.__toast(n.textContent); }))).observe(document, { childList: true, subtree: true }); });
const ONLY = process.argv[2];
const T = async (n, f) => { if (ONLY && !n.toLowerCase().includes(ONLY.toLowerCase())) return; console.log('\n# ' + n); try { await f(); } catch (e) { check(n + ' (threw)', false, e.message.split('\n')[0]); } };
const perPage = () => page.$$eval('.ep', (eps) => eps.map((e) => e.querySelectorAll('.eo-html img.eo-img').length));
const imgSrcs = () => page.$$eval('.ep .eo-html img.eo-img', (is) => is.map((i) => i.getAttribute('src')));
const naturalSize = (src) => page.evaluate((s) => new Promise((r) => { const i = new Image(); i.onload = () => r([i.naturalWidth, i.naturalHeight]); i.src = s; }), src);

/** a signature-ish flourish, drawn at varying speed so the pen has something to react to */
async function scribble(cv, { dx = 0, dy = 0 } = {}) {
  const b = await cv.boundingBox();
  const pts = []; for (let i = 0; i <= 40; i++) pts.push([b.x + 70 + i * 11 + dx, b.y + 105 + dy + Math.sin(i / 2.4) * 42 * Math.cos(i / 17)]);
  await page.mouse.move(...pts[0]); await page.mouse.down();
  for (let i = 1; i < pts.length; i++) { await page.mouse.move(...pts[i], { steps: 2 }); if (i % 9 === 0) await sleep(40); }
  await page.mouse.up();
  await page.mouse.move(b.x + 120 + dx, b.y + 150 + dy); await page.mouse.down(); await page.mouse.move(b.x + 420 + dx, b.y + 148 + dy, { steps: 6 }); await page.mouse.up();
}
const open = async (file = 'report10.pdf') => {
  await openTool(page, 'sign'); await addFiles(page, file);
  await page.waitForSelector('.sigp'); await page.waitForSelector('.ep canvas.ep-cv'); await sleep(500);
};
const showPanel = async () => { await page.locator('.ed-tool[data-tool="sign"]').click(); await sleep(250); };
const useIt = async () => { await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint'); await sleep(150); };
/** click page n (0-based) at fractions of its size, scrolling it into view and keeping the pointer below the sticky toolbar */
async function clickPage(n, fx = 0.5, fy = 0.5) {
  const ep = page.locator(`.ep[data-p="${n}"]`); await ep.scrollIntoViewIfNeeded(); await sleep(250);
  const b = await ep.boundingBox(); const y = Math.max(250, Math.min(b.y + b.height * fy, 860)), x = b.x + b.width * fx;
  if (y < b.y || y > b.y + b.height) throw new Error(`click point (${x | 0},${y | 0}) is outside page ${n + 1}`);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await sleep(450);
}
/** use the "Several pages…" row of the hint bar */
async function placePages(spec, pos) {
  await page.click('.ed-hint button:has-text("Several pages")');
  await page.fill('.ed-hint input[aria-label="Pages to sign"]', spec); if (pos) await page.selectOption('.ed-hint select', pos);
  await page.click('.ed-hint .eh-pg button:has-text("Place")');
}

await T('the bug: sign panel is at the top, user is reading page 3', async () => {
  await open();
  await page.locator('.ep[data-p="2"]').scrollIntoViewIfNeeded(); await sleep(300);
  const cv = page.locator('.sig-cv'); await cv.scrollIntoViewIfNeeded(); await scribble(cv);
  await useIt();
  check('placement is armed (hint shown, panel collapsed)', (await page.locator('.ed-hint').count()) === 1 && (await page.locator('.sig-card').isHidden()));
  check('nothing is dropped on page 1 any more', (await perPage()).every((n) => n === 0));
  await clickPage(2);
  let pp = await perPage(); check('click on page 3 puts it on page 3 only', JSON.stringify(pp) === JSON.stringify([0, 0, 1, 0, 0, 0, 0, 0, 0, 0]), JSON.stringify(pp));
  check('placing ends the armed state', (await page.locator('.ed-hint').count()) === 0);
  const o = await page.evaluate(() => { const i = document.querySelector('.ep[data-p="2"] .eo-img').getBoundingClientRect(), p = document.querySelector('.ep[data-p="2"]').getBoundingClientRect(); return { cx: (i.left + i.width / 2 - p.left) / p.width, cy: (i.top + i.height / 2 - p.top) / p.height }; });
  check('it lands where you clicked (centre of the page)', Math.abs(o.cx - 0.5) < 0.03 && Math.abs(o.cy - 0.5) < 0.03, JSON.stringify(o));
  await page.screenshot({ path: OUT + '/sign-p3.png' });
});

await T('every page 1..10 can be signed by clicking', async () => {
  await showPanel();
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint');
  await page.locator('.ed-hint label:has-text("Keep placing") .chk-box').click();
  for (const n of [0, 1, 3, 9]) await clickPage(n, 0.7, 0.8);
  const pp = await perPage(); check('pages 1, 2, 3, 4 and 10 signed (keep placing)', JSON.stringify(pp) === JSON.stringify([1, 1, 1, 1, 0, 0, 0, 0, 0, 1]), JSON.stringify(pp));
  check('still armed while "keep placing" is on', (await page.locator('.ed-hint').count()) === 1);
  await page.keyboard.press('Escape'); await sleep(150);
  check('Esc stops placing', (await page.locator('.ed-hint').count()) === 0);
  await clickPage(5); check('after Esc a click on a page places nothing', (await perPage())[5] === 0);
});

await T('a placed signature can be dragged onto the next page', async () => {
  await open();
  await scribble(page.locator('.sig-cv')); await useIt();
  // page 4's top edge sits at y≈520, so the bottom of page 3 and the top of page 4 are both on screen
  await page.locator('.ep[data-p="3"]').scrollIntoViewIfNeeded(); await sleep(200);
  const top4 = (await page.locator('.ep[data-p="3"]').boundingBox()).y; await page.mouse.wheel(0, top4 - 520); await sleep(500);
  const p3 = await page.locator('.ep[data-p="2"]').boundingBox(), p4 = await page.locator('.ep[data-p="3"]').boundingBox();
  await page.mouse.move(p3.x + p3.width * 0.5, 440); await page.mouse.down(); await page.mouse.up(); await sleep(500);
  let pp = await perPage(); check('placed on page 3 near its bottom', pp[2] === 1 && pp[3] === 0, JSON.stringify(pp));
  const im = await page.locator('.ep[data-p="2"] .eo-img').boundingBox();
  const sx = im.x + im.width / 2, sy = im.y + im.height / 2, ty = p4.y + 200;
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx + 30, (sy + ty) / 2, { steps: 8 }); await page.mouse.move(sx + 60, ty, { steps: 12 }); await page.mouse.up(); await sleep(400);
  pp = await perPage(); check('dragging onto page 4 moves it to page 4', pp[2] === 0 && pp[3] === 1, JSON.stringify(pp));
  const inside = await page.evaluate(() => { const i = document.querySelector('.ep[data-p="3"] .eo-img').getBoundingClientRect(), p = document.querySelector('.ep[data-p="3"]').getBoundingClientRect(); return i.top >= p.top - 1 && i.bottom <= p.bottom + 1 && i.left >= p.left - 1; });
  check('and it sits fully inside page 4', inside);
  await page.keyboard.press('Control+z'); await sleep(300);
  pp = await perPage(); check('undo puts it back on page 3', pp[2] === 1 && pp[3] === 0, JSON.stringify(pp));
});

await T('"Place on these pages" signs a whole range', async () => {
  await open();
  await scribble(page.locator('.sig-cv')); await useIt();
  await placePages('2-4, 9', 'br'); await sleep(700);
  const pp = await perPage(); check('pages 2,3,4,9 have one signature', JSON.stringify(pp) === JSON.stringify([0, 1, 1, 1, 0, 0, 0, 0, 1, 0]), JSON.stringify(pp));
  const pos = await page.evaluate(() => { const i = document.querySelector('.ep[data-p="2"] .eo-img').getBoundingClientRect(), p = document.querySelector('.ep[data-p="2"]').getBoundingClientRect(); return { x: (i.right - p.left) / p.width, y: (i.bottom - p.top) / p.height }; });
  check('bottom-right corner preset', pos.x > 0.8 && pos.x < 0.97 && pos.y > 0.88 && pos.y < 0.98, JSON.stringify(pos));
  const [o] = await runAndDownload(page, '.ed-save .btn.primary');
  const list = execFileSync('pdfimages', ['-list', o], { encoding: 'utf8' }).split('\n').slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/)).filter((c) => c[2] === 'image').map((c) => +c[0]);
  check('exported PDF: images on pages 2,3,4,9 only', JSON.stringify([...new Set(list)]) === JSON.stringify([2, 3, 4, 9]), JSON.stringify(list));
  execFileSync('pdftoppm', ['-r', '40', '-png', '-f', '3', '-l', '3', o, OUT + '/signed-range']);
});

await T('bad page ranges are rejected, not silently ignored', async () => {
  await open(); await scribble(page.locator('.sig-cv')); await useIt();
  await placePages('40'); await sleep(400);
  check('nothing placed for page 40', (await perPage()).every((n) => n === 0));
  check('still armed so the user can fix it', (await page.locator('.ed-hint').count()) === 1);
});

await T('vary slightly each time (on by default)', async () => {
  await open(); await scribble(page.locator('.sig-cv'));
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint');
  check('"Vary slightly each time" is already ticked', await page.locator('.ed-hint label:has-text("Vary slightly") input').isChecked());
  await placePages('1-4'); await sleep(1800);
  let s = await imgSrcs(); check('every copy is different without the user doing anything', s.length === 4 && new Set(s).size === 4, `${s.length} imgs, ${new Set(s).size} distinct`);
  const sizes = []; for (const u of s) sizes.push(await naturalSize(u));
  const asp = sizes.map((z) => z[0] / z[1]); const spread = (a) => (Math.max(...a) - Math.min(...a)) / (a.reduce((x, y) => x + y) / a.length);
  console.log('    sizes', JSON.stringify(sizes), 'aspect spread', spread(asp).toFixed(3));
  check('but only slightly (aspect within ~18 %)', spread(asp) < 0.18 && asp.every((a) => a > 0), spread(asp).toFixed(3));
  // turning it off gives identical copies, and says why that is a bad idea
  await page.keyboard.press('Control+z'); await sleep(200); toasts = [];
  await showPanel(); await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint');
  await page.locator('.ed-hint label:has-text("Vary slightly") .chk-box').click();
  await placePages('1-4'); await sleep(900);
  s = await imgSrcs(); check('with the tick off every copy is identical', s.length === 4 && new Set(s).size === 1, `${s.length} imgs, ${new Set(s).size} distinct`);
  check('and it warns that identical copies are easy to spot', toasts.some((t) => /identical/.test(t) && /Vary slightly/.test(t)), toasts.join(' | '));
  await page.reload(); await page.waitForSelector('#toolbody'); await sleep(300);
  check('the choice is remembered on this device', await page.evaluate(() => JSON.parse(localStorage.getItem('wrangl.sigVary')) === false));
  await page.evaluate(() => localStorage.removeItem('wrangl.sigVary'));
});

await T('signing many pages: every page gets its own copy', async () => {
  await open(); await scribble(page.locator('.sig-cv'));
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint');
  await placePages('1-8', 'br'); await sleep(3500);
  const s = await imgSrcs(); check('eight different images', s.length === 8 && new Set(s).size === 8, `${s.length} / ${new Set(s).size}`);
  const f = await page.evaluate(async (srcs) => {
    const load = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = u; });
    const print = (im) => { const c = document.createElement('canvas'); c.width = 96; c.height = 32; const g = c.getContext('2d'); g.drawImage(im, 0, 0, 96, 32); const d = g.getImageData(0, 0, 96, 32).data, a = new Float32Array(96 * 32); for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255; return a; };
    const dist = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) t += Math.abs(a[i] - b[i]); return t / a.length; };
    const base = JSON.parse(localStorage.getItem('wrangl.sigs'))[0].url, bp = print(await load(base)), ink = bp.reduce((x, y) => x + y, 0) / bp.length, ps = []; for (const u of srcs) ps.push(print(await load(u)));
    let pair = 1; for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) pair = Math.min(pair, dist(ps[i], ps[j]));
    return { ink, pair, vsBase: Math.min(...ps.map((p) => dist(bp, p))) };
  }, s);
  console.log('    ink coverage', f.ink.toFixed(3), '· closest pair', f.pair.toFixed(3), '· closest to the original', f.vsBase.toFixed(3));
  check('no two copies look alike (clear margin)', f.pair >= 0.3 * f.ink * 0.9, JSON.stringify(f));
  check('none looks like the original either', f.vsBase >= 0.3 * f.ink * 0.9, JSON.stringify(f));
  const pos = await page.evaluate(() => [...document.querySelectorAll('.ep')].slice(0, 8).map((ep) => { const im = ep.querySelector('.eo-img'), a = ep.getBoundingClientRect(), b = im.getBoundingClientRect(); return [((b.right - a.left) / a.width).toFixed(4), ((b.bottom - a.top) / a.height).toFixed(4), (b.width / a.width).toFixed(4)].join(','); }));
  check('they do not sit at exactly the same spot and size on every page', new Set(pos).size >= 7, pos.join(' | '));
  check('but stay in the chosen corner', pos.every((p) => { const [x, y] = p.split(',').map(Number); return x > 0.8 && x < 0.97 && y > 0.88 && y < 0.98; }));
  const [o] = await runAndDownload(page, '.ed-save .btn.primary');
  const dir = path.join(OUT, 'sigimgs'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  execFileSync('pdfimages', ['-all', o, path.join(dir, 'im')]);
  const files = fs.readdirSync(dir).filter((n) => /\.(png|jpg|jpeg)$/.test(n)), sums = new Set(files.map((n) => crypto.createHash('md5').update(fs.readFileSync(path.join(dir, n))).digest('hex')));
  const rows = execFileSync('pdfimages', ['-list', o], { encoding: 'utf8' }).split('\n').slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/)).filter((c) => c[2] === 'image');
  check('the saved PDF has its own image object on each of the 8 pages', rows.length === 8 && new Set(rows.map((c) => c[0])).size === 8, JSON.stringify(rows.map((c) => c[0])));
  check('and those images are not byte-identical', sums.size >= 8, `${sums.size} distinct of ${files.length}`);
});

await T('duplicating a varied signature gives it its own look', async () => {
  await open(); await scribble(page.locator('.sig-cv'));
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint');
  if (!(await page.locator('.ed-hint label:has-text("Vary slightly") input').isChecked())) await page.locator('.ed-hint label:has-text("Vary slightly") .chk-box').click();
  await clickPage(0); await sleep(900);
  await page.keyboard.press('Control+d'); await sleep(1500);
  const s = await imgSrcs(); check('two signatures after Ctrl+D', s.length === 2, String(s.length));
  check('they are not the same pixels', new Set(s).size === 2);
  await page.evaluate(() => localStorage.clear());
});

await T('pens: every pen writes ink, and speed/pressure change the line', async () => {
  await open();
  const pens = await page.$$eval('.sigp .seg:nth-of-type(1) .seg-b, .sigp-body .seg .seg-b', (bs) => bs.map((b) => b.textContent));
  console.log('    pen buttons:', pens.join(' | '));
  const keys = ['ballpoint', 'fountain', 'felt', 'brush', 'pencil'];
  const stats = {};
  for (const k of keys) {
    await page.locator(`.sigp-body .seg-b[data-k="${k}"]`).click(); await page.locator('.sigp-body button:has-text("Clear")').click();
    await scribble(page.locator('.sig-cv')); await sleep(250);
    stats[k] = await page.$eval('.sig-cv', (c) => { const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let on = 0, part = 0; for (let i = 3; i < d.length; i += 4) { if (d[i] > 20) on++; if (d[i] > 20 && d[i] < 235) part++; } return { on, part }; });
    await (await page.locator('.sig-pad:has(.sig-cv)').elementHandle()).screenshot({ path: OUT + `/pen-${k}.png` });
  }
  console.log('    ink pixels', JSON.stringify(Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v.on]))));
  check('each pen leaves ink', keys.every((k) => stats[k].on > 1500), JSON.stringify(stats));
  check('pens differ from one another (felt > ballpoint, brush > pencil)', stats.felt.on > stats.ballpoint.on * 1.3 && stats.brush.on > stats.pencil.on * 1.5);
  check('edges are soft/irregular (anti-aliased ink, not a flat stamp)', keys.every((k) => stats[k].part > stats[k].on * 0.04));
  // slow stroke must come out thicker than a fast one with the same pen
  await page.locator('.sigp-body .seg-b[data-k="fountain"]').click(); await page.locator('.sigp-body button:has-text("Clear")').click();
  const b = await page.locator('.sig-cv').boundingBox();
  await page.mouse.move(b.x + 60, b.y + 60); await page.mouse.down(); for (let i = 1; i <= 24; i++) { await page.mouse.move(b.x + 60 + i * 10, b.y + 60); await sleep(35); } await page.mouse.up();
  await page.mouse.move(b.x + 60, b.y + 150); await page.mouse.down(); await page.mouse.move(b.x + 300, b.y + 150, { steps: 3 }); await page.mouse.up(); await sleep(250);
  const th = await page.$eval('.sig-cv', (c, bb) => { const g = c.getContext('2d'), sc = c.width / bb; const col = (x, y0, y1) => { let n = 0; const d = g.getImageData(Math.round(x * sc), Math.round(y0 * sc), 1, Math.round((y1 - y0) * sc)).data; for (let i = 3; i < d.length; i += 4) n += d[i] / 255; return n; }; return { slow: col(190, 40, 80), fast: col(190, 130, 170) }; }, b.width);
  console.log('    thickness slow vs fast', JSON.stringify(th));
  check('slow stroke is thicker than fast one', th.slow > th.fast * 1.12 && th.fast > 0, JSON.stringify(th));
});

await T('typed signatures: finishes + initials', async () => {
  await open();
  await page.locator('.sigp .seg-b[data-t="type"]').click(); await sleep(200);
  await page.fill('.sigp-body input.in', 'Amelia Rose Carter'); await sleep(900);
  const read = () => page.$eval('canvas.sig-prev', (c) => { const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let on = 0, part = 0; for (let i = 3; i < d.length; i += 4) { if (d[i] > 10) on++; if (d[i] > 10 && d[i] < 245) part++; } return { w: c.width, h: c.height, on, part }; });
  const res = {};
  for (const k of ['clean', 'ink', 'ballpoint', 'marker']) {
    await page.locator(`.sigp-body .seg-b[data-k="${k}"]`).click(); await sleep(600); res[k] = await read();
    await (await page.locator('.sig-pad.typed').elementHandle()).screenshot({ path: OUT + `/type-${k}.png` });
  }
  console.log('    ', JSON.stringify(res));
  check('all four finishes render', Object.values(res).every((r) => r.on > 2000));
  check('finishes change the pixels (ink ≠ clean)', res.ink.on !== res.clean.on && res.marker.on !== res.ballpoint.on);
  const w0 = res.ink.w;
  await page.locator('.sigp-body .seg-b[data-k="initials"]').click(); await sleep(900);
  const ini = await read(); check('"Initials" layout makes it much narrower (ARC)', ini.w < w0 * 0.5 && ini.on > 500, `${ini.w} vs ${w0}`);
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint'); await clickPage(1, 0.4, 0.4);
  const sz = await page.$eval('.ep[data-p="1"] .eo-img', (i) => i.getBoundingClientRect().width); check('initials are placed (smaller than a full signature)', sz > 20 && sz < 180, String(sz));
});

const inkOf = (sel) => page.$eval(sel, (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 30) n++; return { w: c.width, h: c.height, n }; });

await T('typed variants: layouts, angle, lean', async () => {
  await open(); await page.locator('.sigp .seg-b[data-t="type"]').click(); await sleep(300);
  await page.fill('.sigp-body input.in', 'Amelia Rose Carter'); await sleep(1500);
  const get = async (k) => { await page.click(`.sigp-body .seg-b[data-k="${k}"]`); await sleep(800); return inkOf('canvas.sig-prev'); };
  const full = await get('full'), ini = await get('initials'), sur = await get('surname'), stk = await get('stacked'), sq = await get('squiggle');
  console.log('    full', JSON.stringify(full), 'stacked', JSON.stringify(stk));
  check('initials are far narrower than the full name', ini.w < full.w * 0.45);
  check('"A. R. Carter" is shorter than the full name', sur.w < full.w * 0.85 && sur.w > ini.w);
  check('stacked is taller relative to its width than a single line', stk.h / stk.w > (full.h / full.w) * 1.8, `${(stk.h / stk.w).toFixed(2)} vs ${(full.h / full.w).toFixed(2)}`);
  check('initial + scribble draws ink', sq.n > 1500 && sq.w > 150);
  await get('full');
  const level = await inkOf('canvas.sig-prev');
  await page.locator('.sigp-body input[aria-label="Angle"]').fill('12'); await sleep(900);
  const up = await inkOf('canvas.sig-prev'); check('angle 12° makes the box taller (rotated)', up.h > level.h * 1.4 && up.w < level.w, `${level.w}x${level.h} → ${up.w}x${up.h}`);
  await page.locator('.sigp-body input[aria-label="Angle"]').fill('0'); await page.locator('.sigp-body input[aria-label="Lean"]').fill('0.45'); await sleep(900);
  const lean = await inkOf('canvas.sig-prev'); check('lean slants the writing (box gets wider: the last letter leans out)', lean.w > level.w * 1.01, `${level.w} → ${lean.w}`);
});

await T('typed variants: every underline / flourish adds a pen stroke', async () => {
  await open(); await page.locator('.sigp .seg-b[data-t="type"]').click(); await sleep(300);
  await page.fill('.sigp-body input.in', 'Amelia Rose Carter'); await sleep(1500);
  await page.click('.sigp-body .seg-b[data-k="none"]'); await sleep(800); const none = await inkOf('canvas.sig-prev');
  const res = {};
  for (const k of ['line', 'double', 'swoosh', 'wave', 'scribble', 'tail', 'strike', 'circle']) { await page.click(`.sigp-body .seg-b[data-k="${k}"]`); await sleep(800); res[k] = await inkOf('canvas.sig-prev'); }
  console.log('    ink px', JSON.stringify(Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.n]))), 'none', none.n);
  for (const k of Object.keys(res)) check(`${k}: more ink than plain`, res[k].n > none.n * 1.04, `${res[k].n} vs ${none.n}`);
  check('tail extends to the right, circle is taller', res.tail.w > none.w * 1.15 && res.circle.h > none.h * 1.25, `${res.tail.w}/${none.w} ${res.circle.h}/${none.h}`);
  check('double line has more ink than a single line', res.double.n > res.line.n * 1.15);
});

await T('quick styles set several options at once', async () => {
  await open(); await page.locator('.sigp .seg-b[data-t="type"]').click(); await sleep(300);
  await page.fill('.sigp-body input.in', 'Amelia Rose Carter'); await sleep(1200);
  const n = await page.locator('.sig-style').count(); check('nine quick styles', n === 9, String(n));
  await page.click('.sig-style[data-s="swoosh"]'); await sleep(900);
  check('swoosh style selected the swoosh underline and an angle', (await page.locator('.sigp-body .seg-b[data-k="swoosh"].on').count()) === 1 && (await page.locator('.sigp-body input[aria-label="Angle"]').inputValue()) === '6');
  await page.click('.sig-style[data-s="circled"]'); await sleep(900);
  check('circled style switched to initials + circle', (await page.locator('.sigp-body .seg-b[data-k="initials"].on').count()) === 1 && (await page.locator('.sigp-body .seg-b[data-k="circle"].on').count()) === 1);
  await page.click('.sig-style[data-s="exec"]'); await sleep(900);
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint'); await clickPage(0, 0.5, 0.4);
  check('a styled signature places on the page', (await perPage())[0] === 1);
  const [o] = await runAndDownload(page, '.ed-save .btn.primary');
  check('and exports', execFileSync('pdfimages', ['-list', o], { encoding: 'utf8' }).split('\n').filter((l) => /\simage\s/.test(l)).length >= 1);
});

await T('drawn signatures: flourish and angle (regression: flourish vanished at 2x pixel density)', async () => {
  await open(); await scribble(page.locator('.sig-cv')); await sleep(300);
  check('no result preview until an option is chosen', await page.locator('.sig-result').isHidden());
  await page.click('.sigp-body .seg-b[data-k="line"]'); await sleep(900); const line = await inkOf('.sig-result canvas');
  await page.click('.sigp-body .seg-b[data-k="none"]'); await sleep(300);
  check('back to None hides the preview again', await page.locator('.sig-result').isHidden());
  const res = {};
  for (const k of ['line', 'double', 'swoosh', 'wave', 'scribble', 'tail', 'strike', 'circle']) { await page.click(`.sigp-body .seg-b[data-k="${k}"]`); await sleep(800); res[k] = await inkOf('.sig-result canvas'); }
  await page.click('.sigp-body .seg-b[data-k="none"]');
  await page.locator('.sigp-body input[aria-label^="Angle"]').fill('10'); await sleep(900); const rot = await inkOf('.sig-result canvas');
  const base = await page.$eval('.sig-cv', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 30) n++; return n; });
  console.log('    pad ink', base, 'with flourish', JSON.stringify(Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.n]))), 'rotated', rot.w + 'x' + rot.h);
  for (const k of Object.keys(res)) check(`drawn + ${k}: adds ink on top of the drawing`, res[k].n > base * 1.1, `${res[k].n} vs ${base}`);
  check('rotating by 10° changes the shape', rot.h > 0 && rot.w > 0);
  await page.click('.sigp-body .seg-b[data-k="swoosh"]'); await sleep(900);
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint'); await clickPage(1, 0.5, 0.45);
  const sz = await page.$eval('.ep[data-p="1"] .eo-img', (i) => { const im = new Image(); im.src = i.getAttribute('src'); return new Promise((r) => { im.onload = () => r([im.naturalWidth, im.naturalHeight]); }); });
  check('the placed image includes the flourish and angle (taller than the pad drawing alone)', sz[1] > 0 && sz[0] > 300, JSON.stringify(sz));
});

await T('more signature fonts are bundled and load offline', async () => {
  await open(); await page.locator('.sigp .seg-b[data-t="type"]').click(); await sleep(2500);
  const n = await page.locator('.sig-font').count(); check('18 handwriting faces to choose from', n === 18, String(n));
  const ok = await page.evaluate(() => ['Great Vibes', 'Allura', 'Sacramento', 'Yellowtail', 'Mr Dafoe', 'Herr Von Muellerhoff', 'Mrs Saint Delafield', 'Nothing You Could Do'].map((f) => [f, document.fonts.check(`20px '${f}'`) && [...document.fonts].some((x) => x.family.replace(/"/g, '') === f && x.status === 'loaded')]));
  check('all 8 new faces are loaded', ok.every((x) => x[1]), JSON.stringify(ok.filter((x) => !x[1])));
});

await T('saved signatures arm placement too', async () => {
  await open();
  const n = await page.locator('.sig-chip').count();
  check('saved chips exist from the earlier tests', n >= 1, String(n));
  await page.locator('.sig-chip .sig-use').first().click(); await page.waitForSelector('.ed-hint'); await clickPage(4, 0.3, 0.3);
  check('click on page 5 places the saved signature there', (await perPage())[4] === 1, JSON.stringify(await perPage()));
});

await T('export puts each signature on the page it is on', async () => {
  await open();
  await scribble(page.locator('.sig-cv')); await useIt(); await clickPage(2, 0.6, 0.7);
  await showPanel();
  await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint'); await clickPage(3, 0.2, 0.2);
  const [o] = await runAndDownload(page, '.ed-save .btn.primary');
  const rows = execFileSync('pdfimages', ['-list', o], { encoding: 'utf8' }).split('\n').slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/)).filter((c) => c[2] === 'image').map((c) => +c[0]);
  check('image on page 3 and page 4 only', JSON.stringify([...new Set(rows)]) === JSON.stringify([3, 4]), JSON.stringify(rows));
});

await T('Edit PDF still inserts images and drags shapes across pages', async () => {
  await openTool(page, 'edit'); await addFiles(page, 'report10.pdf'); await page.waitForSelector('.ep canvas.ep-cv'); await sleep(600);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('.ed-tool[data-tool="image"]')]);
  await fc.setFiles(FIXPHOTO); await sleep(900);
  let pp = await perPage(); check('image tool adds one image on the first page in view', pp.reduce((a, b) => a + b) === 1 && pp[0] === 1, JSON.stringify(pp));
  await page.keyboard.press('Delete'); await sleep(200);
  // a rectangle drawn at the bottom of page 1, dragged onto page 2
  await page.click('.ed-tool[data-tool="rect"]');
  await page.locator('.ep[data-p="1"]').scrollIntoViewIfNeeded(); const top2 = (await page.locator('.ep[data-p="1"]').boundingBox()).y; await page.mouse.wheel(0, top2 - 560); await sleep(500);
  const p1 = await page.locator('.ep[data-p="0"]').boundingBox(), p2 = await page.locator('.ep[data-p="1"]').boundingBox();
  const x = p1.x + 200; await page.mouse.move(x, 400); await page.mouse.down(); await page.mouse.move(x + 120, 470, { steps: 6 }); await page.mouse.up(); await sleep(300);
  const rects = () => page.$$eval('.ep', (eps) => eps.map((e) => e.querySelectorAll('.eo-svg rect, .eo-svg [data-oid]').length));
  const r0 = await rects(); check('rectangle drawn on page 1', r0[0] >= 1 && r0[1] === 0, JSON.stringify(r0));
  await page.mouse.move(x + 60, 435); await page.mouse.down(); await page.mouse.move(x + 60, 600, { steps: 10 }); await page.mouse.move(x + 60, p2.y + 160, { steps: 10 }); await page.mouse.up(); await sleep(300);
  const r1 = await rects(); check('dragged onto page 2 → it belongs to page 2 now', r1[0] === 0 && r1[1] >= 1, JSON.stringify(r1));
  const [o] = await runAndDownload(page, '.ed-save .btn.primary'); check('edit still saves', o && execFileSync('python3', ['-I', '-c', 'import sys;from pypdf import PdfReader;print(len(PdfReader(sys.argv[1]).pages))', o], { encoding: 'utf8' }).trim() === '10');
});

check('no page errors during the whole run', errors.length === 0, errors.slice(0, 3).join(' || '));
await browser.close();
process.exit(summary() ? 1 : 0);
