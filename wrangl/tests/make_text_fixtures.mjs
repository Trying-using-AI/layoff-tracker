// Fixtures for the Edit PDF text tests that need a real browser/office engine (real-world producers, not synthetic ones):
//   rich.pdf  made by Chromium: subset CID TrueType + Type 3 fonts, mixed bold/italic/colour in a line, columns, a table, rotated text
//   lo.pdf    made by LibreOffice (if installed): 1-byte WinAnsi TrueType with kerned TJ arrays
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { launch, FIX } from './lib.mjs';
const { browser, page } = await launch();
const html = `<html><head><style>
@page { size: A4; margin: 0 } body { margin: 0; width: 794px; font-family: 'Carlito', sans-serif; color: #222 }
.p { position: absolute; left: 60px; width: 674px } h1 { font: 700 30px 'Liberation Serif'; margin: 0; color:#1a3a8f }
.sans { font: 15px 'Carlito' } .serif { font: 15px 'Liberation Serif' } .inter { font: 15px 'Inter' } .mono { font: 14px 'DejaVu Sans Mono' } .cal { font: 15px 'Caladea' }
.cols { column-count: 2; column-gap: 40px; font: 14px 'Liberation Serif'; text-align: justify }
table { border-collapse: collapse; font: 14px 'Carlito'; width: 100% } td, th { border: 1px solid #999; padding: 4px 8px } td.n { text-align: right }
.caps { letter-spacing: 3px; font: 600 12px 'Inter'; text-transform: uppercase } .fn { font: 8px 'Carlito'; color: #666 }
</style></head><body>
<div class="p" style="top:50px"><h1>Quarterly Business Review</h1></div>
<div class="p sans" style="top:100px">Normal Calibri-like text with <b>bold words</b>, some <i>italic words</i>, a <span style="color:#c0392b">red phrase</span> and <b><i>bold italic</i></b> in one line.</div>
<div class="p serif" style="top:135px">Times-like serif line: Total revenue was <b>$1,234,567.89</b> (up 12%) versus last year&rsquo;s <i>$1,100,000</i>.</div>
<div class="p inter" style="top:170px">Inter sans line with a <b>semi-bold</b> word and a <a style="color:#0645ad;text-decoration:underline">linked phrase</a>.</div>
<div class="p mono" style="top:205px">monospace: const total = items.reduce((a, b) => a + b, 0);</div>
<div class="p cal" style="top:238px">Caladea serif (Cambria-like) paragraph, E = mc<sup>2</sup> and H<sub>2</sub>O are written with scripts.</div>
<div class="p caps" style="top:275px">Section label in spaced capitals</div>
<div class="p cols" style="top:305px;height:150px">Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.</div>
<div class="p" style="top:480px"><table><tr><th>Item</th><th>Qty</th><th>Price</th></tr><tr><td>Widget</td><td class="n">12</td><td class="n">$3.50</td></tr><tr><td><b>Gadget</b></td><td class="n">7</td><td class="n"><b>$10.00</b></td></tr><tr><td>Thing</td><td class="n">100</td><td class="n">$0.25</td></tr></table></div>
<div class="p" style="top:640px;font:600 20px 'Inter';color:#555">Tiny and large: <span class="fn">footnote text at eight points with a long sentence that continues</span></div>
<div class="p" style="top:690px;font:16px 'Carlito'">Left word&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;far right word</div>
<div style="position:absolute;left:30px;top:900px;font:14px 'Carlito';transform:rotate(-90deg);transform-origin:0 0;white-space:nowrap">Rotated margin note reading upward</div>
<div class="p sans" style="top:1000px">Date: 31 December 2026 &nbsp;|&nbsp; Ref: <b>INV-2026-0042</b> &nbsp;|&nbsp; Page 1 of 1</div>
</body></html>`;
await page.setContent(html); await page.waitForTimeout(500);
await page.pdf({ path: path.join(FIX, 'rich.pdf'), width: '794px', height: '1123px', printBackground: true });
await browser.close(); console.log('rich.pdf ok');
const lo = `<html><body style="font-family:'Carlito'; font-size:12pt"><h1 style="font-family:'Caladea'">Annual Report 2026</h1>
<p>Plain text with <b>bold phrase</b>, <i>italic phrase</i>, <u>underlined phrase</u> and a <font color="#c00000">red phrase</font> inside one sentence that is long enough to wrap around to a second line in the page body text.</p>
<p style="font-family:'Liberation Serif'; text-align:justify">Justified serif paragraph. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.</p>
<table border="1" cellpadding="4"><tr><td>Name</td><td>Amount</td></tr><tr><td>Alice Johnson</td><td align="right">$1,250.00</td></tr><tr><td>Bob Smith</td><td align="right">$980.50</td></tr></table>
<p style="font-family:'DejaVu Sans Mono'">mono: price = 1234.56 + tax;</p><p>Ligatures: office affiliate fluffy waffle. Accents: caf&eacute; na&iuml;ve r&eacute;sum&eacute;. Symbols: 100% &amp; (50) #1 @home.</p></body></html>`;
try {
  const tmp = fs.mkdtempSync(path.join(FIX, '.lo-')); fs.writeFileSync(path.join(tmp, 'lo.html'), lo);
  execFileSync('soffice', ['--headless', '--convert-to', 'pdf', '--infilter=HTML (StarWriter)', '--outdir', tmp, path.join(tmp, 'lo.html')], { stdio: 'ignore', timeout: 120000 });
  fs.copyFileSync(path.join(tmp, 'lo.pdf'), path.join(FIX, 'lo.pdf')); fs.rmSync(tmp, { recursive: true }); console.log('lo.pdf ok');
} catch { console.log('lo.pdf skipped (LibreOffice not available)'); }
