// Post-deploy check: serve the bytes the live Pages site is serving, under its real https origin, and exercise Sign PDF.
// usage: curl -o tests/tmp/live.html <url> && node tests/t-live-sign.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, addFiles, runAndDownload, check, summary, sleep } from './lib.mjs';
const ORIGIN = 'https://trying-using-ai.github.io', BASE = ORIGIN + '/layoff-tracker/';
const bytes = fs.readFileSync('tests/tmp/live.html');
const { browser, ctx, page, errors } = await launch({ width: 1360, height: 900 });
await ctx.route(BASE + '**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: bytes }));
await page.goto(BASE + '#/t/sign'); await page.waitForSelector('#toolbody');
check('secure https origin', await page.evaluate(() => location.protocol === 'https:' && isSecureContext));
await addFiles(page, 'report10.pdf'); await page.waitForSelector('.sigp'); await page.waitForSelector('.ep canvas.ep-cv'); await sleep(600);
const perPage = () => page.$$eval('.ep', (eps) => eps.map((e) => e.querySelectorAll('.eo-html img.eo-img').length));
const clickPage = async (n, fy = 0.5) => { const ep = page.locator(`.ep[data-p="${n}"]`); await ep.scrollIntoViewIfNeeded(); await sleep(250); const b = await ep.boundingBox(); await page.mouse.click(b.x + b.width / 2, Math.max(250, Math.min(b.y + b.height * fy, 860))); await sleep(500); };
// 1. the reported bug: user is down on page 3 when they sign
await page.locator('.ep[data-p="2"]').scrollIntoViewIfNeeded();
const cv = page.locator('.sig-cv'); await cv.scrollIntoViewIfNeeded(); const b = await cv.boundingBox();
await page.mouse.move(b.x + 70, b.y + 110); await page.mouse.down(); for (let i = 1; i < 40; i++) await page.mouse.move(b.x + 70 + i * 11, b.y + 105 + Math.sin(i / 2.5) * 40, { steps: 2 }); await page.mouse.up();
await page.click('.sigp-body .seg-b[data-k="swoosh"]'); await sleep(900);
check('flourish preview visible on the live build', await page.locator('.sig-result').isVisible());
await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint'); await sleep(200);
await clickPage(2); let pp = await perPage(); check('signature lands on page 3 (not page 1)', JSON.stringify(pp) === JSON.stringify([0, 0, 1, 0, 0, 0, 0, 0, 0, 0]), JSON.stringify(pp));
// 2. typed, quick style, vary, several pages
await page.locator('.ed-tool[data-tool="sign"]').click(); await sleep(250);
await page.locator('.sigp .seg-b[data-t="type"]').click(); await sleep(2500);
check('18 handwriting faces', (await page.locator('.sig-font').count()) === 18);
await page.fill('.sigp-body input.in', 'Amelia Rose Carter'); await page.click('.sig-style[data-s="exec"]'); await sleep(1500);
await page.locator('.sigp .btn.primary').click(); await page.waitForSelector('.ed-hint');
await page.locator('.ed-hint label:has-text("Vary slightly") .chk-box').click();
await page.click('.ed-hint button:has-text("Several pages")'); await page.fill('.ed-hint input[aria-label="Pages to sign"]', '6-8'); await page.click('.ed-hint .eh-pg button:has-text("Place")'); await sleep(2000);
pp = await perPage(); check('typed "Executive" style on pages 6-8', JSON.stringify(pp) === JSON.stringify([0, 0, 1, 0, 0, 1, 1, 1, 0, 0]), JSON.stringify(pp));
const srcs = await page.$$eval('.ep[data-p="5"] .eo-img, .ep[data-p="6"] .eo-img, .ep[data-p="7"] .eo-img', (is) => is.map((i) => i.getAttribute('src')));
check('"vary" gave each copy its own pixels', new Set(srcs).size === 3);
// 3. export
const [o] = await runAndDownload(page, '.ed-save .btn.primary');
const pages = [...new Set(execFileSync('pdfimages', ['-list', o], { encoding: 'utf8' }).split('\n').slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/)).filter((c) => c[2] === 'image').map((c) => +c[0]))];
check('exported PDF has signatures on pages 3, 6, 7, 8 only', JSON.stringify(pages) === JSON.stringify([3, 6, 7, 8]), JSON.stringify(pages));
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' || '));
await browser.close(); process.exit(summary() ? 1 : 0);
