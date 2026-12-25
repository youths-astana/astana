// node render2.js <page.html[#hash]> <out.mp4> <seconds>   — 1080×1920, 30 к/с, без звука; обложка = кадр 0
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
(async () => {
  const [page, out, secs] = process.argv.slice(2);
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
  for (let i = 0; i < N; i++) {
    await p.evaluate(t => window.seek(t), i / fps);
    await p.screenshot({ path: path.join(dir, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92 });
  }
  await b.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(dir, '%04d.jpg'),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1',
    '-movflags', '+faststart', '-an', out]);
  fs.copyFileSync(path.join(dir, '0000.jpg'), out.replace(/\.mp4$/, '-oblozhka.jpg'));
  console.log('wrote', out, N, 'frames');
})().catch(e => { console.error(e); process.exit(1); });
