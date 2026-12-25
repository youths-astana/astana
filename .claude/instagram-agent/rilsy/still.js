// node still.js <page.html[#hash]> <out-sheet.jpg> t1 t2 ...   — кадры в заданные секунды, сшитые в лист
const { chromium } = require('playwright');
const path = require('path'), { execFileSync } = require('child_process');
(async () => {
  const [page, out, ...ts] = process.argv.slice(2);
  const [file, hash] = page.split('#');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  p.on('pageerror', e => console.log('pageerror', e.message));
  await p.goto('file://' + path.resolve(file) + (hash ? '#' + hash : ''), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  const files = [];
  for (const t of ts) {
    await p.evaluate(x => window.seek(x), parseFloat(t));
    const f = out.replace(/\.jpg$/, '') + '-' + t + '.jpg';
    await p.screenshot({ path: f, type: 'jpeg', quality: 85 });
    files.push(f);
  }
  await b.close();
  execFileSync('montage', [...files.flatMap(f => ['-label', path.basename(f).replace(/^.*-(\d[\d.]*)\.jpg$/, 't=$1'), f]), '-tile', files.length + 'x1', '-geometry', '360x640+6+6', out]);
  console.log('wrote', out);
})();
