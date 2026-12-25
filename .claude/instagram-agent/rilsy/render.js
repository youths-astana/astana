// node render.js <page.html> <out.mp4> <seconds> [boxes.json]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
(async () => {
  const [html, out, secs, boxes] = process.argv.slice(2);
  const fps = 30, N = Math.round(parseFloat(secs) * fps);
  const dir = path.join(path.dirname(out), 'frames-' + path.basename(out, '.mp4'));
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  if (boxes) await p.addInitScript('window.BOXES = ' + JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(boxes, 'utf8'))).map(([k, v]) => [k, v]))) + ';');
  await p.goto('file://' + path.resolve(html), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  const ok = await p.evaluate(() => [document.fonts.check('700 40px Unbounded'), document.fonts.check('500 40px "Golos Text"')]);
  console.log('fonts', ok);
  if (!ok[0] || !ok[1]) throw new Error('fonts not loaded');
  for (let i = 0; i < N; i++) {
    await p.evaluate(t => window.seek(t), i / fps);
    await p.screenshot({ path: path.join(dir, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92 });
  }
  await b.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(dir, '%04d.jpg'),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1',
    '-movflags', '+faststart', '-an', out]);
  console.log('wrote', out, N, 'frames');
})().catch(e => { console.error(e); process.exit(1); });
