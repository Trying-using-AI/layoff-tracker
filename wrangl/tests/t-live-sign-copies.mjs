// Post-deploy check of the live bytes under the real https origin: a signature placed on several pages gets a different copy on each.
// usage: curl -o tests/tmp/live.html <url> && node tests/t-live-sign-copies.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, addFiles, runAndDownload, check, summary, sleep } from './lib.mjs';
const BASE = 'https://trying-using-ai.github.io/layoff-tracker/', bytes = fs.readFileSync('tests/tmp/live.html');
const { browser, ctx, page, errors } = await launch({ width: 1360, height: 900 });
await ctx.route(BASE + '**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: bytes }));
await page.goto(BASE + '#/t/sign'); await page.waitForSelector('#toolbody');
check('secure https origin', await page.evaluate(() => location.protocol === 'https:' && isSecureContext));
await addFiles(page, 'report10.pdf'); await page.waitForSelector('.sigp'); await page.waitForSelector('.ep canvas.ep-cv'); await sleep(600);
const cv = page.locator('.sig-cv'); await cv.scrollIntoViewIfNeeded(); const b = await cv.boundingBox();
await page.mouse.move(b.x + 70, b.y + 110); await page.mouse.down(); for (let i = 1; i < 40; i++) await page.mouse.move(b.x + 70 + i * 11, b.y + 105 + Math.sin(i / 2.5) * 40, { steps: 2 }); await page.mouse.up();
await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint');
check('“Vary slightly each time” is ticked by default', await page.locator('.ed-hint label:has-text("Vary slightly") input').isChecked());
await page.click('.ed-hint button:has-text("Several pages")'); await page.fill('.ed-hint input[aria-label="Pages to sign"]', '1-6'); await page.selectOption('.ed-hint select', 'br'); await page.click('.ed-hint .eh-pg button:has-text("Place")'); await sleep(3000);
const srcs = await page.$$eval('.ep .eo-html img.eo-img', (is) => is.map((i) => i.getAttribute('src')));
check('six pages, six different copies', srcs.length === 6 && new Set(srcs).size === 6, `${srcs.length}/${new Set(srcs).size}`);
const pos = await page.evaluate(() => [...document.querySelectorAll('.ep')].slice(0, 6).map((ep) => { const im = ep.querySelector('.eo-img'), a = ep.getBoundingClientRect(), r = im.getBoundingClientRect(); return [((r.right - a.left) / a.width).toFixed(4), ((r.bottom - a.top) / a.height).toFixed(4), (r.width / a.width).toFixed(4)].join(','); }));
check('they are not at exactly the same spot and size', new Set(pos).size >= 5, pos.join(' | '));
const [o] = await runAndDownload(page, '.ed-save .btn.primary');
const rows = execFileSync('pdfimages', ['-list', o], { encoding: 'utf8' }).split('\n').slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/)).filter((c) => c[2] === 'image');
check('the downloaded PDF has an image on each of the 6 pages', rows.length === 6 && new Set(rows.map((c) => c[0])).size === 6, JSON.stringify(rows.map((c) => c[0])));
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' || '));
await browser.close(); process.exit(summary() ? 1 : 0);
