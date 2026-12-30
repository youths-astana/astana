// node render2.js <page.html[#hash]> <out.mp4> <seconds> [--strict]   — 1080×1920, 30 к/с, без звука; обложка = кадр 0
// После рендера печатает проверки: текст в безопасной зоне (y 250–1450, справа ≥140 px) и движение в паузах (proverka.py).
// --strict: при ✗ код выхода 2.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
(async () => {
  const argv = process.argv.slice(2), strict = argv.includes('--strict');
  const [page, out, secs] = argv.filter(a => a !== '--strict');
  const [file, hash] = page.split('#');
  const fps = 30, N = Math.round(parseFloat(secs) * fps);
  const dir = path.join(path.dirname(path.resolve(out)), 'frames-' + path.basename(out, '.mp4'));
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  p.on('pageerror', e => { console.error('pageerror', e.message); process.exit(1); });
  await p.goto('file://' + path.resolve(file) + (hash ? '#' + hash : ''), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  const ok = await p.evaluate(() => [document.fonts.check('700 40px Unbounded'), document.fonts.check('500 40px "Golos Text"')]);
  if (!ok[0] || !ok[1]) throw new Error('fonts not loaded ' + ok);
  const zone = [];
  for (let i = 0; i < N; i++) {
    await p.evaluate(t => window.seek(t), i / fps);
    await p.screenshot({ path: path.join(dir, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92 });
    if (i % 8 === 0) zone.push([i / fps, await p.evaluate(outOfZone)]);
  }
  await b.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(dir, '%04d.jpg'),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1',
    '-movflags', '+faststart', '-an', out]);
  fs.copyFileSync(path.join(dir, '0000.jpg'), out.replace(/\.mp4$/, '-oblozhka.jpg'));
  console.log('wrote', out, N, 'frames');
  let bad = reportZone(zone);
  try { console.log(execFileSync('python3', [path.join(__dirname, 'proverka.py'), dir, '--fps', String(fps)]).toString().trim()); }
  catch (e) { if (e.status === 1) { console.log(e.stdout.toString().trim()); bad = true; } else console.log('движение: proverka.py не запустилась —', e.message); }
  if (bad && strict) process.exit(2);
})().catch(e => { console.error(e); process.exit(1); });

// Безопасная зона: текст, который виден (непрозрачность > 0,1, хотя бы частью в кадре), должен быть в x ≤ 940 и y 250–1450.
// Выполняется в странице.
function outOfZone() {
  const X1 = 940, Y0 = 250, Y1 = 1450, res = [];
  const op = el => { let o = 1; for (; el && el.nodeType === 1; el = el.parentElement) { const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return 0; o *= parseFloat(s.opacity); } return o; };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const txt = n.textContent.trim(); if (!txt || op(n.parentElement) < 0.1) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    for (const b of r.getClientRects()) {
      if (b.width < 2 || b.right < 0 || b.left > 1080 || b.bottom < 0 || b.top > 1920) continue;
      if (b.right > X1 + 1 || b.top < Y0 - 1 || b.bottom > Y1 + 1) {
        res.push(txt.slice(0, 30) + ' [x ' + Math.round(b.left) + '–' + Math.round(b.right) + ', y ' + Math.round(b.top) + '–' + Math.round(b.bottom) + ']'); break; }
    }
  }
  return res;
}

// ✗, только если текст вне зоны в двух замерах подряд (≥0,5 с): влёт и вылет через край не считаются.
function reportZone(zone) {
  const seen = new Map(); let bad = false;
  for (let k = 1; k < zone.length; k++) for (const s of zone[k][1])
    if (zone[k - 1][1].includes(s) && !seen.has(s)) seen.set(s, zone[k - 1][0]);
  for (const [s, t] of seen) { console.log('зона ✗ ' + t.toFixed(1) + ' с: «' + s); bad = true; }
  if (!bad) console.log('зона ✓');
  return bad;
}
