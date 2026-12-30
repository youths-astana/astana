// Скриншоты страниц qosyl.club из рабочей копии: превью карточек для организаций и проверка вёрстки.
//
//   NODE_PATH=$(npm root -g) node _tools/shots.js <папка> [маршрут ...] [--desktop] [--langs ru,kz]
//
// Маршрут — часть адреса после «#/»: club/alevel, catalog/lang, portfolio, camps. Без маршрута — главная.
// Для каждого маршрута и языка сохраняет <имя>-<язык>.png (вся страница) и <имя>-<язык>-top.png
// (первый экран), печатает ошибки страницы, битые картинки и обрезанный текст (cutText: часть обрезок —
// намеренное многоточие, смотри глазами). Код выхода 2 — есть ошибки, битые картинки или страница шире экрана.
// Телефон — 390×844 @2x, с --desktop — 1280×800 @1x.
// Прокси облака не пускает jsdelivr и тайлы OSM: Leaflet и qrcode-generator скачиваются из npm
// (npm pack, кэш /tmp/qosyl-vendor), тайлы карты заменяются серым квадратом, GoatCounter не вызывается.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const args = process.argv.slice(2);
const desktop = args.includes('--desktop');
const li = args.indexOf('--langs');
const langs = li >= 0 ? args[li + 1].split(',') : ['ru', 'kz'];
const [out, ...routes] = args.filter((a, i) => !a.startsWith('--') && !(li >= 0 && i === li + 1));
if (!out) {
  console.error('Нужно: node _tools/shots.js <папка> [маршрут ...] [--desktop] [--langs ru,kz]');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const ROOT = path.resolve(__dirname, '..');
const VENDOR = '/tmp/qosyl-vendor';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.mjs': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
};
const GRAY_TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN48eY9AAWDAsRbmw5iAAAAAElFTkSuQmCC', 'base64');

// Файл пакета из npm вместо cdn.jsdelivr.net/npm/<пакет>@<версия>/<файл>.
function npmFile(spec, file) {
  if (!/^[a-z0-9._-]+@[0-9][a-z0-9.+-]*$/i.test(spec) || file.split('/').includes('..')) return null;
  const dir = path.join(VENDOR, spec);
  if (!fs.existsSync(path.join(dir, 'package'))) {
    fs.mkdirSync(dir, { recursive: true });
    const tgz = execFileSync('npm', ['pack', spec, '--silent'], { cwd: dir }).toString().trim().split('\n').pop();
    execFileSync('tar', ['-xzf', tgz], { cwd: dir });
  }
  const f = path.join(dir, 'package', file);
  return fs.existsSync(f) ? f : null;
}

async function addRoutes(ctx) {
  await ctx.route('https://cdn.jsdelivr.net/npm/**', (r) => {
    const m = r.request().url().match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/([^/]+)\/([^?#]+)/);
    let f = null;
    try { f = m && npmFile(m[1], m[2]); } catch (e) { f = null; }
    if (!f) return r.abort();
    return r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } });
  });
  await ctx.route(/^https:\/\/([a-c]\.)?tile\.openstreetmap\.org\//, (r) => r.fulfill({ body: GRAY_TILE, contentType: 'image/png' }));
  await ctx.route(/goatcounter|gc\.zgo\.at/, (r) => r.abort());
}

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, path.normalize(p));
  if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const view = desktop
    ? { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }
    : { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const b = await chromium.launch();
  let failed = false;
  for (const route of routes.length ? routes : ['']) {
    for (const L of langs) {
      const ctx = await b.newContext({ ...view, locale: 'ru-RU', reducedMotion: 'reduce' });
      await addRoutes(ctx);
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
      p.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(base)) errors.push(r.status() + ' ' + r.url().slice(base.length)); });
      await p.goto(base + '?lang=' + L + '#/' + route, { waitUntil: 'networkidle' });
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(800);
      const info = await p.evaluate(() => ({
        h1: ((document.querySelector('h1') || {}).textContent || '').trim().slice(0, 80),
        pageWiderThanScreen: document.documentElement.scrollWidth > innerWidth + 1,
        cutText: [...document.querySelectorAll('body *')]
          .filter((e) => e.children.length === 0 && e.clientWidth > 1 && e.clientHeight > 1 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible')
          .map((e) => e.textContent.trim().slice(0, 50)).slice(0, 8),
        brokenImages: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.getAttribute('src')).slice(0, 8),
      }));
      const name = (route || 'home').replace(/[^a-z0-9-]+/gi, '_') + '-' + L;
      await p.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
      await p.screenshot({ path: path.join(out, name + '-top.png') });
      if (errors.length || info.pageWiderThanScreen || info.brokenImages.length) failed = true;
      console.log(name, JSON.stringify({ ...info, errors }));
      await ctx.close();
    }
  }
  await b.close();
  server.close();
  process.exit(failed ? 2 : 0);
})();
