// Post-deploy check: serve the bytes the live Pages site is serving, under its real https origin, and exercise Edit PDF end to end.
// usage: curl -o tests/tmp/live.html <url> && node tests/t-live-edit.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, addFiles, runAndDownload, check, summary, sleep, FIX } from './lib.mjs';
const ORIGIN = 'https://trying-using-ai.github.io', BASE = ORIGIN + '/layoff-tracker/';
const bytes = fs.readFileSync('tests/tmp/live.html');
const { browser, ctx, page, errors } = await launch({ width: 1360, height: 1000 });
await ctx.route(BASE + '**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: bytes }));
await page.goto(BASE + '#/t/edit'); await page.waitForSelector('#toolbody');
check('secure https origin', await page.evaluate(() => location.protocol === 'https:' && isSecureContext));
await addFiles(page, 'rich.pdf'); await page.waitForSelector('.ep[data-p="0"] .tl > span'); await sleep(1500);
const sub = (txt, word) => page.evaluate(([txt, word]) => { const sp = [...document.querySelectorAll('.ep[data-p="0"] .tl > span')].find((s) => s.textContent.includes(txt)); sp.scrollIntoView({ block: 'center' }); const tn = sp.firstChild, i = tn.data.indexOf(word), r = document.createRange(); r.setStart(tn, i); r.setEnd(tn, i + word.length); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width }; }, [txt, word]);
let b = await sub('bold words', 'bold words'); await sleep(300); b = await sub('bold words', 'bold words');
await page.mouse.move(b.x + 1, b.y); await page.mouse.down(); await page.mouse.move(b.x + b.w - 1, b.y, { steps: 8 }); await page.mouse.up(); await sleep(350);
check('drag selects exactly the words', (await page.evaluate(() => getSelection().toString())) === 'bold words');
check('selection toolbar is shown', (await page.locator('.selbar:not([hidden])').count()) === 1);
await page.click('.selbar button:has-text("Edit")'); await sleep(300);
const o = await page.evaluate(() => { const n = [...document.querySelectorAll('.eo-t')].find((x) => x.getAttribute('contenteditable') && x.getAttribute('contenteditable') !== 'false'); const cs = n && getComputedStyle(n); return n && { t: n.textContent, w: cs.fontWeight, s: cs.fontStyle }; });
check('edit keeps it bold', !!o && o.t === 'bold words' && +o.w === 700, JSON.stringify(o));
await page.keyboard.type('heavy items'); await page.keyboard.press('Escape'); await sleep(300);
const [out] = await runAndDownload(page, '.ed-save .btn.primary');
const t = execFileSync('pdftotext', ['-f', 1, '-l', 1, '-layout', out, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
check('the old words are gone from the downloaded file', !/bold words/.test(t) && /heavy items/.test(t) && /red phrase/.test(t), t.slice(0, 160));
const re = (f) => +execFileSync('python3', ['-I', '-c', "import sys,re;from pypdf import PdfReader;print(len(re.findall(rb'\\bre\\b',PdfReader(sys.argv[1]).pages[0].get_contents().get_data())))", f], { encoding: 'utf8' }).trim();
check('no cover box was added', re(out) === re(FIX + '/rich.pdf'));
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' || '));
await browser.close(); process.exit(summary() ? 1 : 0);
