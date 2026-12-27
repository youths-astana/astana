// node render.js 28-31.html ../../../../../tmp/... — каждая <section class="s"> → PNG 1080×1920 (prefix-1.png, …)
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const [, , file, prefix] = process.argv;
  fs.mkdirSync(path.dirname(prefix), { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  await p.goto('file://' + path.resolve(file), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  const over = await p.$$eval('section.s', ss => ss.map((s, i) => { const b = s.querySelector('.body');
    const r = [...b.children].reduce((m, c) => [Math.min(m[0], c.getBoundingClientRect().top), Math.max(m[1], c.getBoundingClientRect().bottom)], [1e9, 0]);
    const br = b.getBoundingClientRect(); const sr = s.getBoundingClientRect();
    const wide = [...s.querySelectorAll('*')].some(e => e.getBoundingClientRect().right > sr.right - 40);
    return (r[0] < br.top - 1 || r[1] > br.bottom + 1 ? 'story ' + (i + 1) + ': content taller than safe zone; ' : '') + (wide ? 'story ' + (i + 1) + ': something reaches the right edge' : ''); }).filter(Boolean));
  if (over.length) console.log('WARN', over.join(' | '));
  const els = await p.$$('section.s');
  for (let i = 0; i < els.length; i++) await els[i].screenshot({ path: prefix + '-' + (i + 1) + '.png' });
  console.log(els.length + ' stories →', prefix + '-*.png');
  await b.close();
})();
