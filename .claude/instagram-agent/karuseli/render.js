// node render.js ent.html out/ent — каждая <section class="s"> → PNG 1080×1350 (out/ent-1.png, …)
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const [, , file, prefix] = process.argv;
  fs.mkdirSync(path.dirname(prefix), { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
  await p.goto('file://' + path.resolve(file), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  const n = await p.$$eval('section.s', s => s.length);
  const els = await p.$$('section.s');
  for (let i = 0; i < els.length; i++) await els[i].screenshot({ path: prefix + '-' + (i + 1) + '.png' });
  console.log(n + ' slides →', prefix + '-*.png');
  await b.close();
})();
