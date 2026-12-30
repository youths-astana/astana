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
  // кадры независимы (seek(t)), поэтому рендерим в несколько страниц сразу
  const zone = [], K = Math.max(1, Math.min(4, require('os').cpus().length));
  await Promise.all(Array.from({ length: K }, async (_, w) => {
    const p = await (await b.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 })).newPage();
    p.on('pageerror', e => { console.error('pageerror', e.message); process.exit(1); });
    await p.goto('file://' + path.resolve(file) + (hash ? '#' + hash : ''), { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    const ok = await p.evaluate(() => [document.fonts.check('700 40px Unbounded'), document.fonts.check('500 40px "Golos Text"')]);
    if (!ok[0] || !ok[1]) throw new Error('fonts not loaded ' + ok);
    for (let i = w; i < N; i += K) {
      await p.evaluate(t => window.seek(t), i / fps);
      await p.screenshot({ path: path.join(dir, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92 });
      if (i % 8 === 0) zone[i / 8] = [i / fps, await p.evaluate(outOfZone)];
    }
  }));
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
    let L = 0, T = 0, R = 1080, B = 1920;                       // текст, спрятанный overflow: hidden (барабан цифр), не считаем
    for (let el = n.parentElement; el && el !== document.body; el = el.parentElement) if (getComputedStyle(el).overflow === 'hidden') {
      const c = el.getBoundingClientRect(); L = Math.max(L, c.left); T = Math.max(T, c.top); R = Math.min(R, c.right); B = Math.min(B, c.bottom); }
    for (const b0 of r.getClientRects()) {
      const b = { left: Math.max(b0.left, L), top: Math.max(b0.top, T), right: Math.min(b0.right, R), bottom: Math.min(b0.bottom, B) };
      if (b.right - b.left < 2 || b.bottom - b.top < 2) continue;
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
