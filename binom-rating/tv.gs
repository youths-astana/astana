// Трансляция рейтинга на телевизоры школы.
// Страница читает лист «Данные» и считает рейтинг по тем же правилам, что и лист «Топ-100»:
// последние 7 дней, только формативные оценки, у ученика минимум 3 оценки.
// На экран уходят только «Имя Ф.», класс и баллы — полные ФИО страница не получает.

var TV_CONFIG = {
  SPREADSHEET_ID: '',                         // ID таблицы из её ссылки; если пусто — ищем по названию ниже
  SPREADSHEET_NAME: 'Рейтинг ФО — BINOM SCHOOL',
  DATA_SHEET: 'Данные',
  DAYS: 7,
  MIN_GRADES: 3,                              // если в основном скрипте есть CONFIG.MIN_GRADES, берём его
  TOP_SIZE: 100,
  GRADES: [7, 8, 9, 10, 11],                  // параллели для второго слайда
  SURNAME_FIRST: true,                        // в выгрузке «Фамилия Имя Отчество»
  SLIDE_SECONDS: 10,
  REFRESH_MINUTES: 10
};

function doGet(e) {
  var p = (e && e.parameter) || {};
  var demo = p.demo === '1';
  var sec = Math.min(60, Math.max(5, parseInt(p.sec, 10) || TV_CONFIG.SLIDE_SECONDS));
  var boot = {
    lang: { kz: 'kz', both: 'both' }[p.lang] || 'ru',
    demo: demo,
    sec: sec,
    refreshMin: TV_CONFIG.REFRESH_MINUTES,
    data: tvGetData(demo)
  };
  var page = HtmlService.createTemplateFromFile('tv_page');
  page.boot = JSON.stringify(boot).replace(/</g, '\\u003c');
  return page.evaluate()
    .setTitle('Рейтинг ФО — BINOM SCHOOL')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// Вызывается страницей раз в 10 минут.
function tvGetData(demo) {
  if (demo) return tvDemo_();
  try {
    var tz = Session.getScriptTimeZone();
    var today = tvDay_(new Date(), tz);
    var cache = CacheService.getScriptCache();
    var key = 'tv1_' + today;
    var hit = cache.get(key);
    if (hit) return JSON.parse(hit);
    var data = tvBuild_(tvReadRows_(tz).rows, today, tvOptions_());
    cache.put(key, JSON.stringify(data), TV_CONFIG.REFRESH_MINUTES * 60);
    return data;
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

// Запустите один раз из редактора: выдаст разрешения и покажет в журнале, что страница видит.
function tvCheck() {
  var tz = Session.getScriptTimeZone();
  var read = tvReadRows_(tz);
  var data = tvBuild_(read.rows, tvDay_(new Date(), tz), tvOptions_());
  Logger.log('Таблица: ' + read.title);
  Logger.log('Колонки: ' + JSON.stringify(read.columns));
  Logger.log('Оценок прочитано: ' + read.rows.length + ', отброшено СОР/СОЧ и пустых: ' + read.skipped);
  Logger.log('Период: ' + data.from.join('.') + ' – ' + data.to.join('.') + ', в рейтинге: ' + data.ranked);
  data.top.slice(0, 3).forEach(function (r) { Logger.log(r.place + '. ' + r.name + ', ' + r.cls + ' — ' + r.score); });
  Logger.log('Рывок недели: ' + (data.risers.length ? data.risers[0].name + ' +' + (data.risers[0].b - data.risers[0].a).toFixed(1) : 'нет — нужна прошлая неделя'));
  CacheService.getScriptCache().remove('tv1_' + tvDay_(new Date(), tz));
}

function tvOptions_() {
  var min = TV_CONFIG.MIN_GRADES;
  try { if (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.MIN_GRADES) min = CONFIG.MIN_GRADES; } catch (e) {}
  return { min: min, days: TV_CONFIG.DAYS, top: TV_CONFIG.TOP_SIZE, grades: TV_CONFIG.GRADES };
}

function tvOpen_() {
  if (TV_CONFIG.SPREADSHEET_ID) return SpreadsheetApp.openById(TV_CONFIG.SPREADSHEET_ID);
  var props = PropertiesService.getScriptProperties();
  var saved = props.getProperty('TV_SPREADSHEET_ID');
  if (saved) {
    try { return SpreadsheetApp.openById(saved); } catch (e) { props.deleteProperty('TV_SPREADSHEET_ID'); }
  }
  var active = null;
  try { active = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (active) return active;
  var name = TV_CONFIG.SPREADSHEET_NAME.replace(/'/g, "\\'");
  var files = DriveApp.searchFiles("title = '" + name + "' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false");
  var best = null;
  while (files.hasNext()) {
    var f = files.next();
    if (!best || f.getLastUpdated() > best.getLastUpdated()) best = f;
  }
  if (!best) throw new Error('Не нашёл таблицу «' + TV_CONFIG.SPREADSHEET_NAME + '». Впишите её ID в TV_CONFIG.SPREADSHEET_ID.');
  props.setProperty('TV_SPREADSHEET_ID', best.getId());
  return SpreadsheetApp.openById(best.getId());
}

var TV_HEADERS = {
  name: /^(фио|ф\.\s*и\.\s*о|ученик|обучающ|оқушы|аты)/i,
  cls: /^(класс|сынып)/i,
  date: /^(дата|күні)/i,
  score: /(балл|%|оценк|баға|балл)/i,
  kind: /(тип|вид|түр|работ|жұмыс|задан|тапсырма)/i
};
var TV_SUMMATIVE = /(^|[^а-яёәіңғүұқөһa-z])(сор|соч|бжб|тжб)([^а-яёәіңғүұқөһa-z]|$)|суммативн|жиынтық|промежуточн|аралық/i;

function tvReadRows_(tz) {
  var ss = tvOpen_();
  var sh = ss.getSheetByName(TV_CONFIG.DATA_SHEET);
  if (!sh) throw new Error('В таблице «' + ss.getName() + '» нет листа «' + TV_CONFIG.DATA_SHEET + '».');
  var out = tvParse_(sh.getDataRange().getValues(), tz);
  out.title = ss.getName();
  return out;
}

// Отдельно от чтения листа, чтобы логику можно было проверить без Google.
function tvParse_(values, tz) {
  var hr = -1, col = {};
  for (var i = 0; i < Math.min(values.length, 10) && hr < 0; i++) {
    var c = {};
    values[i].forEach(function (h, j) {
      h = String(h).trim();
      if (!h) return;
      ['name', 'cls', 'date', 'kind'].forEach(function (k) { if (c[k] == null && TV_HEADERS[k].test(h)) c[k] = j; });
      // колонку с процентами предпочитаем «Оценке» и «Макс. баллу»
      if (TV_HEADERS.score.test(h) && !/макс|max|ең жоғары/i.test(h) && j !== c.kind) {
        if (c.score == null || /%|процент|пайыз/i.test(h)) c.score = j;
      }
    });
    if (c.name != null && c.date != null && c.score != null) { hr = i; col = c; }
  }
  if (hr < 0) throw new Error('На листе «' + TV_CONFIG.DATA_SHEET + '» не нашёл колонки ФИО, Дата и Балл.');

  var raw = [], skipped = 0, maxPlain = 0;
  for (var r = hr + 1; r < values.length; r++) {
    var row = values[r];
    var name = String(row[col.name] || '').replace(/\s+/g, ' ').trim();
    var day = tvDay_(row[col.date], tz);
    var sc = tvNum_(row[col.score]);
    var kind = col.kind != null ? String(row[col.kind] || '') : '';
    if (!name || day == null || !sc || TV_SUMMATIVE.test(kind)) { skipped++; continue; }
    if (!sc.pct) maxPlain = Math.max(maxPlain, sc.v);
    raw.push({ name: name, cls: col.cls != null ? String(row[col.cls] || '').replace(/\s+/g, '').trim() : '', day: day, sc: sc });
  }
  // 0,96 — доля, 9,6 — из 10, 96 — проценты
  var k = maxPlain <= 1 ? 10 : maxPlain <= 10 ? 1 : 0.1;
  var rows = raw.map(function (x) {
    return { name: x.name, cls: x.cls, day: x.day, s: x.sc.pct ? x.sc.v / 10 : x.sc.v * k };
  });
  var names = {};
  Object.keys(col).forEach(function (key) { names[key] = String(values[hr][col[key]]); });
  return { rows: rows, skipped: skipped, columns: names };
}

function tvNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? { v: v, pct: false } : null;
  var s = String(v == null ? '' : v).trim().replace(/\s/g, '').replace(',', '.');
  if (!s) return null;
  var m = s.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
  if (m) return +m[2] > 0 ? { v: +m[1] / +m[2] * 100, pct: true } : null;
  m = s.match(/^(\d+(?:\.\d+)?)%$/);
  if (m) return { v: +m[1], pct: true };
  m = s.match(/^\d+(?:\.\d+)?$/);
  return m ? { v: +s, pct: false } : null;
}

function tvDay_(v, tz) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return null;
    var s = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return tvYmd_(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10));
  }
  var t = String(v == null ? '' : v).trim();
  var m = t.match(/^(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})/);
  if (m) return tvYmd_(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return tvYmd_(+m[1], +m[2], +m[3]);
  return null;
}

function tvYmd_(y, m, d) {
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return Math.round(Date.UTC(y, m - 1, d) / 864e5);
}

function tvDm_(day) {
  var d = new Date(day * 864e5);
  return [d.getUTCDate(), d.getUTCMonth() + 1];
}

function tvShort_(fio) {
  var p = String(fio).split(' ');
  if (p.length < 2) return p[0];
  if (/^[А-ЯЁӘІҢҒҮҰҚӨҺA-Z]\.$/.test(p[1])) return p[0] + ' ' + p[1];
  var given = TV_CONFIG.SURNAME_FIRST ? p[1] : p[0];
  var family = TV_CONFIG.SURNAME_FIRST ? p[0] : p[1];
  return given + ' ' + family.charAt(0).toUpperCase() + '.';
}

function tvGrade_(cls) {
  var m = String(cls).match(/^(\d{1,2})/);
  return m ? +m[1] : null;
}

function tvR1_(v) { return Math.round(v * 10) / 10; }

function tvBuild_(rows, today, o) {
  function stats(w) {
    var hi = today - o.days * w, lo = hi - o.days + 1, map = {};
    rows.forEach(function (r) {
      if (r.day < lo || r.day > hi) return;
      var key = r.name + '|' + r.cls;
      var m = map[key] || (map[key] = { key: key, name: r.name, cls: r.cls, sum: 0, n: 0 });
      m.sum += r.s; m.n++;
    });
    Object.keys(map).forEach(function (k) { map[k].avg = map[k].sum / map[k].n; });
    return map;
  }
  var weeks = [0, 1, 2, 3, 4, 5].map(stats);
  var cur = weeks[0], prev = weeks[1];
  var ranked = Object.keys(cur).map(function (k) { return cur[k]; })
    .filter(function (m) { return m.n >= o.min; })
    .sort(function (a, b) { return b.avg - a.avg || b.n - a.n || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
  var top = ranked.slice(0, o.top);

  function before(m) {
    var p = prev[m.key];
    return p && p.n >= o.min ? tvR1_(p.avg) : null;
  }
  function brief(m, i) {
    var b = before(m);
    return { place: i + 1, name: tvShort_(m.name), cls: m.cls, score: tvR1_(m.avg),
      delta: b == null ? null : tvR1_(tvR1_(m.avg) - b) };
  }

  var lastDay = null;
  rows.forEach(function (r) { if (r.day <= today && (lastDay == null || r.day > lastDay)) lastDay = r.day; });

  var trend = [];
  if (top.length) {
    for (var w = 5; w >= 0; w--) {
      var s = weeks[w][top[0].key];
      trend.push(s ? tvR1_(s.avg) : null);
    }
  }

  var grades = o.grades.map(function (g) {
    var list = top.filter(function (m) { return tvGrade_(m.cls) === g; });
    var best = list[0];
    return { grade: g, n: list.length, name: best ? tvShort_(best.name) : null,
      cls: best ? best.cls : null, score: best ? tvR1_(best.avg) : null };
  });

  var risers = ranked.map(function (m) { return { m: m, a: before(m), b: tvR1_(m.avg) }; })
    .filter(function (x) { return x.a != null && x.b - x.a >= 0.1 - 1e-9; })
    .sort(function (x, y) { return (y.b - y.a) - (x.b - x.a) || y.b - x.b; })
    .slice(0, 5)
    .map(function (x) { return { name: tvShort_(x.m.name), cls: x.m.cls, a: x.a, b: x.b }; });

  return {
    ok: true, demo: false, min: o.min, topSize: o.top, ranked: ranked.length,
    from: tvDm_(today - o.days + 1), to: tvDm_(today),
    lastGrade: lastDay == null ? null : tvDm_(lastDay),
    top: top.slice(0, 10).map(brief),
    trend: trend, grades: grades, risers: risers
  };
}

function tvDemo_() {
  var top = [['Мирас Б.', '11Г', 9.8, 0.2], ['Аружан Т.', '10А', 9.7, 0], ['Данияр С.', '9Б', 9.6, 0.4],
    ['Камила Ж.', '8А', 9.5, -0.1], ['Алихан Н.', '11А', 9.5, 0.3], ['Томирис А.', '7В', 9.4, 0.6],
    ['Ерасыл К.', '10Б', 9.4, -0.2], ['Амина Р.', '9А', 9.3, 0.1], ['Санжар О.', '8В', 9.3, 0], ['Жасмин Е.', '11Б', 9.2, 0.5]];
  var today = tvDay_(new Date(), Session.getScriptTimeZone());
  return {
    ok: true, demo: true, min: tvOptions_().min, topSize: 100, ranked: 100,
    from: tvDm_(today - 6), to: tvDm_(today), lastGrade: tvDm_(today - 1),
    top: top.map(function (r, i) { return { place: i + 1, name: r[0], cls: r[1], score: r[2], delta: r[3] }; }),
    trend: [9.2, 9.4, 9.3, 9.5, 9.6, 9.8],
    grades: [[7, 'Томирис А.', '7В', 9.4, 12], [8, 'Камила Ж.', '8А', 9.5, 17], [9, 'Данияр С.', '9Б', 9.6, 21],
      [10, 'Аружан Т.', '10А', 9.7, 24], [11, 'Мирас Б.', '11Г', 9.8, 26]]
      .map(function (g) { return { grade: g[0], name: g[1], cls: g[2], score: g[3], n: g[4] }; }),
    risers: [['Нурлан Д.', '7А', 7.9, 9.5], ['Аяулым С.', '8Б', 7.6, 8.9], ['Ернур Т.', '10В', 8.0, 9.2],
      ['Диана К.', '9Г', 7.4, 8.5], ['Алибек М.', '11В', 8.3, 9.3]]
      .map(function (r) { return { name: r[0], cls: r[1], a: r[2], b: r[3] }; })
  };
}
