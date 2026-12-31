// Edit PDF: selecting text, editing existing text in the right style, and a download that no longer contains the old text.
// Needs rich.pdf (Chromium) and, if available, lo.pdf (LibreOffice): node tests/make_text_fixtures.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, openTool, addFiles, runAndDownload, check, summary, OUT, FIX, sleep } from './lib.mjs';
const { browser, page, errors } = await launch({ width: 1360, height: 1000 });
const ONLY = process.argv[2];
const T = async (n, f) => { if (ONLY && !n.toLowerCase().includes(ONLY.toLowerCase())) return; console.log('\n# ' + n); try { await f(); } catch (e) { check(n + ' (threw)', false, e.message.split('\n')[0]); } };
const HAS_LO = fs.existsSync(path.join(FIX, 'lo.pdf'));
let toasts = []; await page.exposeFunction('__toast', (t) => toasts.push(t));
await page.addInitScript(() => { new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1 && /toast/i.test(n.className + ' ' + (n.parentElement && n.parentElement.className))) window.__toast(n.textContent); }))).observe(document, { childList: true, subtree: true }); });

const open = async (file) => { toasts = []; await openTool(page, 'edit'); await addFiles(page, file); await page.waitForSelector('.ep[data-p="0"] canvas.ep-cv'); await sleep(1600); };
/** viewport box of the first span on page `pg` whose text contains txt, scrolled to the middle of the window */
const box = (txt, pg = 0) => page.evaluate(([txt, pg]) => { const sp = [...document.querySelectorAll(`.ep[data-p="${pg}"] .tl > span`)].find((s) => s.textContent.includes(txt)); if (!sp) return null; sp.scrollIntoView({ block: 'center' }); const r = sp.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width, h: r.height }; }, [txt, pg]);
/** viewport x-range of the characters [a,b) of the span containing txt */
const sub = (txt, word, pg = 0) => page.evaluate(([txt, word, pg]) => { const sp = [...document.querySelectorAll(`.ep[data-p="${pg}"] .tl > span`)].find((s) => s.textContent.includes(txt)); sp.scrollIntoView({ block: 'center' }); const tn = sp.firstChild, i = tn.data.indexOf(word), r = document.createRange(); r.setStart(tn, i); r.setEnd(tn, i + word.length); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width }; }, [txt, word, pg]);
const dragOver = async (b) => { await page.mouse.move(b.x + 1, b.y); await page.mouse.down(); await page.mouse.move(b.x + b.w - 1, b.y, { steps: 8 }); await page.mouse.up(); await sleep(350); };
const selectText = async (txt, word) => { await box(txt); await sleep(300); await dragOver(word ? await sub(txt, word) : await box(txt)); };
const overlay = () => page.evaluate(() => { const n = [...document.querySelectorAll('.eo-t')].find((x) => x.getAttribute('contenteditable') && x.getAttribute('contenteditable') !== 'false'); if (!n) return null; const cs = getComputedStyle(n); return { text: n.textContent, weight: cs.fontWeight, style: cs.fontStyle, family: cs.fontFamily, size: parseFloat(cs.fontSize), html: n.innerHTML, tf: n.style.transform }; });
const bar = () => page.locator('.selbar:not([hidden])').count();
const FAM = { Helvetica: /Arial|Liberation Sans/, Times: /Times/, Courier: /Courier|Liberation Mono/ };
const pyDiff = (a, b, bands) => JSON.parse(execFileSync('python3', ['-c', `
import sys, json
from PIL import Image, ImageChops
a=Image.open(sys.argv[1]).convert('L'); b=Image.open(sys.argv[2]).convert('L'); bands=json.loads(sys.argv[3])
d=ImageChops.difference(a,b).point(lambda v:255 if v>24 else 0); w,h=d.size; px=d.load(); out=0; inn=0
for y in range(h):
    inb=any(lo<=y<=hi for lo,hi in bands)
    for x in range(w):
        if px[x,y]:
            if inb: inn+=1
            else: out+=1
print(json.dumps({'outside':out,'inside':inn}))`, a, b, JSON.stringify(bands)], { encoding: 'utf8' }));
const render = (pdf, tag, dpi = 100) => { const base = path.join(OUT, tag); execFileSync('pdftoppm', ['-r', dpi, '-f', 1, '-l', 1, '-png', '-singlefile', pdf, base], { stdio: 'ignore' }); return base + '.png'; };
const ptext = (pdf) => execFileSync('pdftotext', ['-f', 1, '-l', 1, '-layout', pdf, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
const pypdf = (pdf) => execFileSync('python3', ['-I', '-c', 'import sys;from pypdf import PdfReader;print(PdfReader(sys.argv[1]).pages[0].extract_text())', pdf], { encoding: 'utf8' }).replace(/\s+/g, ' ');
const rects = (pdf) => { const s = execFileSync('python3', ['-I', '-c', `import sys,re;from pypdf import PdfReader;d=PdfReader(sys.argv[1]).pages[0].get_contents().get_data();print(len(re.findall(rb'\\bre\\b',d)))`, pdf], { encoding: 'utf8' }); return +s.trim(); };
/** y-bands (in pixels at 100 dpi) of the text lines whose spans contain these words */
const bandsFor = (words, pg = 0) => page.evaluate(([words, pg]) => { const ep = document.querySelector(`.ep[data-p="${pg}"]`), er = ep.getBoundingClientRect(), pageH = 1123 * 0.75 /* pt */; const k = 100 / 72 * (pageH / (er.height / 1)) ; return words.map((w) => { const sp = [...ep.querySelectorAll('.tl > span')].find((s) => s.textContent.includes(w)); const r = sp.getBoundingClientRect(); const f = (r.top - er.top) / er.height, g = (r.bottom - er.top) / er.height; return [f, g]; }); }, [words, pg]);

await T('text layer: drag-select, toolbar, copy', async () => {
  await open('rich.pdf');
  const n = await page.locator('.ep[data-p="0"] .tl > span').count(); check('page text is on a selectable layer', n > 150, String(n));
  await selectText('bold words');
  check('dragging selects exactly the words you dragged over', (await page.evaluate(() => getSelection().toString())) === 'bold words');
  check('a toolbar offers Copy / Edit / Highlight / Delete', (await bar()) === 1 && (await page.locator('.selbar button').allTextContents()).map((s) => s.trim()).join(',') === 'Copy,Edit,Highlight,Delete');
  await page.evaluate(() => { window.__copied = null; document.addEventListener('copy', (e) => { window.__copied = e.clipboardData.getData('text/plain'); }); });
  await page.keyboard.press('Control+c'); await sleep(200);
  check('Ctrl+C copies the selection', (await page.evaluate(() => window.__copied)) === 'bold words', await page.evaluate(() => window.__copied));
  // a whole line, across items with different fonts: spaces must come out right
  const first = await box('Normal Calibri-like'), last = await box('in one line.');
  await page.mouse.move(first.x + 1, first.y); await page.mouse.down(); await page.mouse.move(last.x + last.w - 1, last.y, { steps: 14 }); await page.mouse.up(); await sleep(300);
  await page.keyboard.press('Control+c'); await sleep(200);
  const c = await page.evaluate(() => window.__copied); check('a line copies as readable text', c === 'Normal Calibri-like text with bold words, some italic words, a red phrase and bold italic in one line.', JSON.stringify(c));
  await page.mouse.click(1330, 950); await sleep(250); check('clicking away clears the toolbar', (await bar()) === 0);
  // double-click picks a word even where every letter is its own item (Type 3 fonts)
  const inter = await box('I'); await page.evaluate(() => { const sp = [...document.querySelectorAll('.ep[data-p="0"] .tl > span')].filter((s) => s.textContent === 'I' || s.textContent === 'nt'); });
});

await T('editing keeps the original look of each piece', async () => {
  await open('rich.pdf');
  const cases = [['bold words', 'bold words', 'Helvetica', 700, 'normal'], ['italic words', 'italic words', 'Helvetica', 400, 'italic'], ['$1,234,567.89', '$1,234,567.89', 'Times', 700, 'normal'], ['$1,100,000', '$1,100,000', 'Times', 400, 'italic'], ['const', 'const', 'Courier', 400, 'normal'], ['Quarterly Business', 'Quarterly Business Review', 'Times', 700, 'normal']];
  for (const [txt, word, fam, wt, st] of cases) {
    await selectText(txt, word === txt ? null : word); await page.click('.selbar button:has-text("Edit")'); await sleep(300);
    const o = await overlay(); const okFam = o && FAM[fam].test(o.family);
    check(`“${word}” is re-set as ${fam}${wt === 700 ? ' bold' : ''}${st === 'italic' ? ' italic' : ''}`, !!o && o.text === word && okFam && +o.weight === wt && o.style === st, JSON.stringify(o && { t: o.text, w: o.weight, s: o.style, f: o.family.slice(0, 20) }));
    await page.keyboard.press('Escape'); await sleep(200); await page.keyboard.press('Control+z'); await sleep(250);
  }
});

await T('click edits one word; the rest of the line stays the original pixels', async () => {
  await open('rich.pdf'); await page.click('.ed-tool[data-tool="edittext"]'); await sleep(300);
  const line = await box('Normal Calibri-like'); await sleep(300);
  const clip = { x: line.x - 6, y: line.y - 22, width: line.w + 700, height: 44 }; const before = path.join(OUT, 'te-before.png'); await page.screenshot({ path: before, clip });
  const w = await sub('Normal Calibri-like', 'Calibri-like'); await page.mouse.move(w.x + w.w / 2, w.y); await sleep(200);
  check('hovering shows which word would be edited', (await page.locator('.etr-hover').count()) === 1);
  await page.mouse.click(w.x + w.w / 2, w.y); await sleep(500);
  const o = await overlay(); check('only the clicked word becomes editable', !!o && o.text === 'Calibri-like', JSON.stringify(o && o.text));
  check('the caret is where you clicked (not selecting everything)', (await page.evaluate(() => getSelection().isCollapsed)));
  const geo = await page.evaluate(() => { const c = [...document.querySelectorAll('.ep[data-p="0"] .eo-svg rect')][0]; const r = c && c.getBoundingClientRect(); const gone = [...document.querySelectorAll('.ep[data-p="0"] .tl ins.gone')].map((i) => i.textContent); const items = [...document.querySelectorAll('.ep[data-p="0"] .tl > span')].filter((sp) => sp.querySelector('ins.gone')).length; return { cover: r && { x: r.left, w: r.width }, gone, spans: items }; });
  check('only that word is covered/replaced (the cover is as wide as the word)', !!geo.cover && geo.cover.w >= w.w - 2 && geo.cover.w <= w.w + 8 && Math.abs(geo.cover.x - w.x) < 6, JSON.stringify({ cover: geo.cover, word: { x: w.x, w: w.w } }));
  check('no other text on the line is hidden or replaced', geo.gone.join('') === 'Calibri-like' && geo.spans === 1, JSON.stringify(geo.gone));
  await page.keyboard.press('Escape'); await sleep(300);
});

await T('formatting stays plain while typing', async () => {
  await open('rich.pdf'); await selectText('bold words'); await page.click('.selbar button:has-text("Edit")'); await sleep(300);
  await page.keyboard.type('abc'); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+b'); await page.keyboard.press('Control+i'); await sleep(150);
  let o = await overlay(); check('Ctrl+B / Ctrl+I add no hidden rich formatting', !!o && !/<[a-z]/i.test(o.html) && +o.weight === 700 && o.style === 'normal', JSON.stringify(o && { h: o.html, w: o.weight, s: o.style }));
  await page.evaluate(() => { const n = [...document.querySelectorAll('.eo-t')].find((x) => x.getAttribute('contenteditable') && x.getAttribute('contenteditable') !== 'false'); n.focus(); const dt = new DataTransfer(); dt.setData('text/html', '<b style="font:italic 30px serif;color:red">Pasted</b>'); dt.setData('text/plain', 'Pasted'); n.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
  await sleep(200); o = await overlay(); check('pasted text keeps none of its own fonts', !!o && !/<[a-z]/i.test(o.html) && /Pasted/.test(o.text) && o.style === 'normal', JSON.stringify(o && o.html));
});

await T('undo brings the original text back, selectable again', async () => {
  await open('rich.pdf'); await selectText('bold words'); await page.click('.selbar button:has-text("Edit")'); await sleep(300); await page.keyboard.type('XYZ'); await page.keyboard.press('Escape'); await sleep(300);
  check('replaced characters are hidden from the text layer', (await page.locator('.ep[data-p="0"] .tl ins.gone').count()) >= 1);
  await page.mouse.click(1330, 980); await page.keyboard.press('Control+z'); await sleep(300); await page.keyboard.press('Control+z'); await sleep(300);
  check('after undo nothing is hidden any more', (await page.locator('.ep[data-p="0"] .tl ins.gone').count()) === 0 && (await page.locator('.eo-t').count()) === 0);
  await selectText('bold words'); check('and the original words can be selected again', (await page.evaluate(() => getSelection().toString())) === 'bold words');
});

await T('emptying an edit deletes that text instead of bringing it back', async () => {
  await open('rich.pdf'); await selectText('italic words'); await page.click('.selbar button:has-text("Edit")'); await sleep(300);
  await page.keyboard.press('Backspace'); await page.keyboard.press('Escape'); await sleep(400);
  check('the words stay gone', (await page.locator('.eo-t').count()) === 0 && (await page.locator('.ep[data-p="0"] .tl ins.gone').count()) >= 1);
  const [o] = await runAndDownload(page, '.ed-save .btn.primary'); check('and the saved file does not contain them', !/italic words/.test(ptext(o)) && /bold words/.test(ptext(o)));
});

await T('download: the old text is really gone, nothing else changed', async () => {
  await open('rich.pdf');
  await selectText('bold words'); await page.click('.selbar button:has-text("Edit")'); await sleep(300); await page.keyboard.type('heavy items'); await page.keyboard.press('Escape'); await sleep(250);
  await page.click('.ed-tool[data-tool="edittext"]'); await sleep(250); const w = await sub('Normal Calibri-like', 'Calibri-like'); await page.mouse.click(w.x + w.w / 2, w.y); await sleep(500); await page.keyboard.press('Control+a'); await page.keyboard.type('Arial-like'); await page.keyboard.press('Escape'); await sleep(250);
  await page.click('.ed-tool[data-tool="select"]'); await sleep(250); await selectText('italic words'); await page.click('.selbar button:has-text("Delete")'); await sleep(300);
  // part of a word: only “Business” of the heading
  await selectText('Quarterly Business', 'Business'); await page.click('.selbar button:has-text("Edit")'); await sleep(300); await page.keyboard.type('Biz'); await page.keyboard.press('Escape'); await sleep(250);
  const bands = await bandsFor(['Normal Calibri-like', 'Quarterly Business']);
  const [out] = await runAndDownload(page, '.ed-save .btn.primary'); fs.copyFileSync(out, path.join(OUT, 'te-edited.pdf'));
  const src = path.join(FIX, 'rich.pdf'), t1 = ptext(out), t2 = pypdf(out), t0 = ptext(src);
  for (const wd of ['bold words', 'italic words', 'Calibri-like', 'Business']) check(`“${wd}” is no longer in the file (pdftotext)`, t0.includes(wd) && !t1.includes(wd));
  for (const wd of ['bold words', 'italic words', 'Calibri-like']) check(`“${wd}” is no longer in the file (pypdf)`, !t2.includes(wd));
  check('the new words are there', /heavy items/.test(t1) && /Arial-like/.test(t1) && /Biz/.test(t1), t1.slice(0, 200));
  for (const wd of ['red phrase', 'bold italic', 'Total revenue was', '$1,234,567.89', 'Review', 'Caladea serif', 'monospace', 'INV-2026-0042']) check(`untouched text survives: “${wd}”`, t1.includes(wd));
  check('no cover boxes were added to the page', rects(out) === rects(src), `${rects(src)} → ${rects(out)}`);
  const a = render(src, 'te-orig'), b = render(out, 'te-edit'); const px = JSON.parse(execFileSync('python3', ['-c', 'import sys;from PIL import Image;print(Image.open(sys.argv[1]).size[1])', a], { encoding: 'utf8' })), H = px;
  const diff = pyDiff(a, b, bands.map(([f, g]) => [Math.floor(f * H) - 3, Math.ceil(g * H) + 3]));
  check('every changed pixel is inside an edited line', diff.outside === 0 && diff.inside > 200, JSON.stringify(diff));
  check('no warning about leftovers (everything was removed cleanly)', !toasts.some((t) => /only covered/.test(t)), toasts.join(' | '));
  const fonts = execFileSync('pdffonts', ['-f', 1, '-l', 1, out], { encoding: 'utf8' }); check('the new text uses real PDF fonts (bold sans / serif)', /Helvetica-Bold|Helvetica/.test(fonts) && /Times/.test(fonts), fonts.split('\n').slice(2, 20).map((l) => l.split(/\s+/)[0]).join(' '));
});

if (HAS_LO) await T('download: LibreOffice PDF (1-byte fonts, kerned TJ)', async () => {
  await open('lo.pdf');
  for (const [txt, word] of [['bold phrase', 'bold phrase'], ['Alice Johnson', 'Alice Johnson'], ['$980.50', '$980.50']]) { await selectText(txt, word === txt ? null : word); await page.click('.selbar button:has-text("Delete")'); await sleep(300); }
  const [out] = await runAndDownload(page, '.ed-save .btn.primary'); const src = path.join(FIX, 'lo.pdf'), t1 = ptext(out), t2 = pypdf(out);
  for (const wd of ['bold phrase', 'Alice Johnson', '980.50']) check(`“${wd}” is gone from the file`, !t1.includes(wd) && !t2.includes(wd));
  for (const wd of ['italic phrase', 'underlined phrase', 'Bob Smith', 'Annual Report', 'Justified serif paragraph', 'Ligatures']) check(`untouched text survives: “${wd}”`, t1.includes(wd));
  check('no clean-up warning needed', !toasts.some((t) => /only covered/.test(t)), toasts.join(' | '));
});

await T('text that cannot be removed is covered, and you are told', async () => {
  await open('form-text.pdf'); await selectText('Header text inside a form'); await page.click('.selbar button:has-text("Delete")'); await sleep(300);
  const [out] = await runAndDownload(page, '.ed-save .btn.primary');
  await sleep(300); check('it says the text is only covered', toasts.some((t) => /only covered/.test(t)), toasts.join(' | '));
  const img = render(out, 'te-form'), orig = render(path.join(FIX, 'form-text.pdf'), 'te-form-o'); const hd = execFileSync('python3', ['-c', 'import sys;from PIL import Image, ImageChops;a=Image.open(sys.argv[1]).convert("L");b=Image.open(sys.argv[2]).convert("L");d=ImageChops.difference(a,b);print(sum(1 for v in d.getdata() if v>24))', img, orig], { encoding: 'utf8' });
  check('but it is no longer visible on the page', +hd.trim() > 100, hd.trim());
  check('the other line is untouched', /Normal body line stays/.test(ptext(out)));
});

await T('scanned page with an invisible OCR layer: covered, and the OCR text is removed', async () => {
  await open('ocr-like.pdf'); await selectText('Scanned invoice 12345', 'invoice'); await page.click('.selbar button:has-text("Edit")'); await sleep(300); await page.keyboard.type('receipt'); await page.keyboard.press('Escape'); await sleep(250);
  const [out] = await runAndDownload(page, '.ed-save .btn.primary'); await sleep(300);
  check('you are told the picture is only covered', toasts.some((t) => /only covered/.test(t)), toasts.join(' | '));
  const t = ptext(out); check('the invisible OCR text for that word is gone and the new word is in', !/invoice/.test(t) && /receipt/.test(t) && /Scanned/.test(t) && /12345/.test(t), t);
});

await T('rotated text: selectable and copyable, not editable', async () => {
  await open('rich.pdf'); const b = await box('Rotated margin note'); check('rotated text is on the layer', !!b);
  await page.evaluate(() => { const sp = [...document.querySelectorAll('.ep[data-p="0"] .tl > span')].find((s) => s.textContent.includes('Rotated margin note')); const r = document.createRange(); r.selectNodeContents(sp); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.ep[data-p="0"]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); window.__copied = null; document.addEventListener('copy', (e) => { window.__copied = e.clipboardData.getData('text/plain'); }); });
  await sleep(300); check('the toolbar appears', (await bar()) === 1);
  await page.keyboard.press('Control+c'); await sleep(200); check('it copies', /Rotated margin note reading upward/.test(await page.evaluate(() => window.__copied)));
  toasts = []; await page.click('.selbar button:has-text("Edit")'); await sleep(300);
  check('Edit explains instead of making a wrong-looking replacement', toasts.some((t) => /Rotated text/.test(t)) && (await overlay()) === null, toasts.join('|'));
});

await T('the old words are also reported where they live elsewhere in the file', async () => {
  await open('meta-trace.pdf'); await selectText('Confidential Business Overview', 'Business'); await page.click('.selbar button:has-text("Edit")'); await sleep(300); await page.keyboard.type('Company'); await page.keyboard.press('Escape'); await sleep(250);
  const [out] = await runAndDownload(page, '.ed-save .btn.primary'); await sleep(500);
  check('the page text is replaced', !/Business/.test(ptext(out)) && /Company/.test(ptext(out)), ptext(out));
  check('it tells you the words are still in the properties and bookmarks', toasts.some((t) => /Business/.test(t) && /properties/.test(t) && /bookmarks/.test(t)), toasts.join(' | '));
  const thumb = execFileSync('python3', ['-I', '-c', 'import sys;from pypdf import PdfReader;print("/Thumb" in PdfReader(sys.argv[1]).pages[0])', out], { encoding: 'utf8' }).trim();
  check('the embedded page thumbnail (which still shows the old text) is dropped', thumb === 'False', thumb);
});

await T('scanned pages explain why nothing can be selected', async () => {
  await open('scan.pdf'); await sleep(800); check('a hint points to OCR', toasts.some((t) => /OCR/.test(t)), toasts.join('|'));
  const hint = await page.locator('.ed-props').textContent(); check('and the line under the toolbar says the file is a picture, not "drag across text"', /picture/.test(hint) && /OCR/.test(hint) && !/Drag across page text/.test(hint), hint);
  await page.click('.ed-tool[data-tool="edittext"]'); await sleep(200); check('the Edit text tool says so too', /picture/.test(await page.locator('.ed-props').textContent()));
});

check('no page errors during the whole run', errors.length === 0, errors.slice(0, 3).join(' || '));
await browser.close();
process.exit(summary() ? 1 : 0);
