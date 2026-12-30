(function () {
  'use strict';

  var CATS = window.QOSYL_DATA.CATS;
  // live-data.js собирает _tools/build.py: каталог и конкурсы приходят вместе со страницей,
  // и главная рисуется сразу, не дожидаясь communities.json.
  var LIVE = window.QOSYL_LIVE && Array.isArray(window.QOSYL_LIVE.clubs) && window.QOSYL_LIVE.clubs.length ? window.QOSYL_LIVE : null;
  var LIVE_SIG = LIVE ? JSON.stringify(LIVE.clubs) : '';
  var CLUBS = (LIVE ? LIVE.clubs : (window.QOSYL_DATA.CLUBS || [])).slice(); // потом сверяем с communities.json
  var catLoaded = CLUBS.length > 0; // до загрузки communities.json не показываем нули и «пока пусто»
  var PAGE = 30; // сколько карточек показываем за раз
  var HOME_N = 6; // на главной — сразу 6 карточек, остальные в каталоге
  var CAT_HINTS = window.QOSYL_DATA.CAT_HINTS || {};
  var DISTRICTS = window.QOSYL_DATA.DISTRICTS || [];
  var CAT_ALIAS = window.QOSYL_DATA.CAT_ALIAS || {};
  var STR = window.QOSYL_STR;
  var CFG = window.QOSYL_CONFIG || {};

  var STORE_KEY = 'youths.clubs.v1';
  var LANG_KEY = 'youths.lang';
  var REPORT_KEY = 'youths.reported';
  var DRAFT_KEY = 'qosyl.join.v1'; // черновик заявки организатора
  var SAVED_KEY = 'qosyl.saved';   // сохранённые сообщества — только в этом браузере
  var SEEN_KEY = 'qosyl.seen';     // день прошлого визита — для метки «Новое»
  var RECENT_KEY = 'qosyl.recent'; // недавно открытые карточки — только в этом браузере
  var AGE_KEY = 'qosyl.age';       // возраст из фильтра: открыл сайт снова — выдача уже под тебя
  var LANGS = [{ id: 'ru', label: 'РУ', html: 'ru', name: 'Русский' }, { id: 'kz', label: 'ҚАЗ', html: 'kk', name: 'Қазақша' }, { id: 'en', label: 'EN', html: 'en', name: 'English' }];
  var CENTER = [51.128, 71.43];

  // ---------- storage ----------
  function load(key, fallback) {
    try { var raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function today() {
    var d = new Date(), p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function slugify(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }
  function tri(v) { return { ru: v, kz: v, en: v }; }
  function fmtDate(iso, L) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return iso || '—';
    if (L === 'en') {
      return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    }
    return m[3] + '.' + m[2] + '.' + m[1];
  }
  var pluralRules = {};
  function plural(n, L) {
    var T = STR[L];
    if (!pluralRules[L]) pluralRules[L] = new Intl.PluralRules({ ru: 'ru', kz: 'kk', en: 'en' }[L]);
    return T[pluralRules[L].select(n)] || T.many;
  }
  function catLabel(id, L) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i][L];
    return id;
  }
  function distLabel(id, L) {
    for (var i = 0; i < DISTRICTS.length; i++) if (DISTRICTS[i].id === id) return DISTRICTS[i][L];
    return id;
  }
  // У сети с филиалами в разных районах район — список: "dist": ["esil", "nura"].
  function distsOf(c) { return Array.isArray(c.dist) ? c.dist : c.dist ? [c.dist] : []; }
  function distText(c, L) { return distsOf(c).map(function (id) { return distLabel(id, L); }).join(', '); }
  // Расстояние по прямой, в километрах (формула гаверсинуса).
  function distKm(aLat, aLng, bLat, bLng) {
    var R = 6371, p = Math.PI / 180;
    var dLa = (bLat - aLat) * p, dLo = (bLng - aLng) * p;
    var x = Math.sin(dLa / 2) * Math.sin(dLa / 2) +
      Math.cos(aLat * p) * Math.cos(bLat * p) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  // Близкие расстояния в метрах: «800 м» понятнее, чем «0,8 км».
  // Точность GPS — десятки метров, поэтому ближе 300 м цифру не выдумываем.
  function kmText(d, L) {
    var T = STR[L];
    if (d < 0.3) return T.km_here;
    // 0,95 км округлилось бы до «1000 м» — это уже километр, пишем 900.
    if (d < 1) return Math.min(9, Math.round(d * 10)) * 100 + ' ' + T.m_away;
    var n = d < 10 ? d.toFixed(1) : String(Math.round(d));
    if (L !== 'en') n = n.replace('.', ',');
    return n + ' ' + T.km_away;
  }
  function hasCoords(c) {
    return !isNaN(c.lat) && !isNaN(c.lng) && (c.lat || c.lng);
  }
  // Филиалы: "pts": [[широта, долгота], …]. Без pts точка одна — lat и lng.
  function ptsOf(c) {
    var out = (Array.isArray(c.pts) ? c.pts : []).filter(function (p) {
      return Array.isArray(p) && p[0] && p[1] && !isNaN(p[0]) && !isNaN(p[1]);
    });
    return out.length ? out : hasCoords(c) ? [[c.lat, c.lng]] : [];
  }
  // До ближайшего филиала.
  function kmFrom(lat, lng, c) {
    var best = null;
    ptsOf(c).forEach(function (p) { var d = distKm(lat, lng, p[0], p[1]); if (best == null || d < best) best = d; });
    return best;
  }
  // Расстояние от подростка до сообщества — только когда он сам включил «рядом со мной».
  function kmTo(c) {
    if (!state.near) return null;
    return kmFrom(state.near.lat, state.near.lng, c);
  }
  function digits(s) { return String(s || '').replace(/[^0-9]/g, ''); }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }
  // A photo can be a direct link, a file published next to the site (photos/name.jpg)
  // or an image embedded straight into the data file.
  function photoSrc(u) {
    u = String(u || '').trim();
    if (/^https?:\/\//i.test(u)) return u;
    if (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(u)) return u;
    if (/^[\w][\w\-/]*\.(jpe?g|png|webp|avif|gif)$/i.test(u)) return u;
    return '';
  }

  var LOGO = function (size) {
    return '<svg class="logo" width="' + size + '" height="' + size + '" viewBox="0 0 32 32" fill="none" aria-hidden="true">' +
      '<path d="M16 4 L28 16 L16 28 L4 16 Z" stroke="#2F6BFF" stroke-opacity="0.3" stroke-width="1.4"/>' +
      '<path d="M10 16 C10 12 13 10.5 16 13 C19 10.5 22 12 22 16 C22 19.5 19 21.5 16 24 C13 21.5 10 19.5 10 16 Z" stroke="#2F6BFF" stroke-width="1.7" stroke-linejoin="round"/>' +
      '<circle cx="16" cy="8.5" r="1.9" fill="#2F6BFF"/><circle cx="23.5" cy="16" r="1.9" fill="#2F6BFF"/><circle cx="8.5" cy="16" r="1.9" fill="#2F6BFF"/></svg>';
  };

  var STAR = '<svg class="star" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6 14.9 9l6.6.7-4.9 4.5 1.4 6.5L12 17.4 6 20.7l1.4-6.5L2.5 9.7 9.1 9z"/></svg>';
  // Метки «Популярное» и «Международное» (поле marks в communities.json). Не платные:
  // ставим только по фактам — большая аудитория, конференции в разных странах.
  var MARKS = { popular: ['pop', 'flame', 'mark_popular'], intl: ['intl', 'globe', 'mark_intl'] };
  function marksHTML(c, T) {
    return (Array.isArray(c.marks) ? c.marks : []).filter(function (k) { return MARKS[k]; }).map(function (k) {
      var m = MARKS[k];
      return '<span class="m ' + m[0] + '">' + icon(m[1], 13) + esc(T[m[2]]) + '</span>';
    }).join('');
  }

  // ---------- иконки ----------
  // Свои линейные иконки 24×24 с одной толщиной линии — без внешних библиотек.
  var DOT = function (x, y) { return '<circle cx="' + x + '" cy="' + y + '" r="1.15" fill="currentColor" stroke="none"/>'; };
  var ICON = {
    all: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
    it: '<path d="M8.5 8 4.5 12l4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/>',
    eng: '<rect x="5" y="8.5" width="14" height="10.5" rx="3"/><path d="M12 5.2v3.3M9 19v1.5M15 19v1.5"/><circle cx="12" cy="4.2" r="1"/>' + DOT(9.5, 13.4) + DOT(14.5, 13.4),
    stem: '<path d="M9.5 3.5h5M10.5 3.5V9l-4.9 8.6a2 2 0 0 0 1.8 2.9h9.2a2 2 0 0 0 1.8-2.9L13.5 9V3.5"/><path d="M7.6 14.5h8.8"/>',
    debate: '<path d="M4 6.5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H9.5L6 16.5v-3a2 2 0 0 1-2-2z"/><path d="M16 9h2a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2v2.5L15 18h-3.5a2 2 0 0 1-2-2v-.5"/>',
    lang: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5s1.2-6.1 3.6-8.5z"/>',
    sport: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M3.5 12h17M6.2 5.8c2 1.7 3.1 3.8 3.1 6.2s-1.1 4.5-3.1 6.2M17.8 5.8c-2 1.7-3.1 3.8-3.1 6.2s1.1 4.5 3.1 6.2"/>',
    art: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7h2.1a3.9 3.9 0 0 0 3.9-3.9c0-4-3.8-7.3-8.5-7.3z"/>' + DOT(7.6, 11.4) + DOT(10, 7.7) + DOT(14.6, 7.9),
    media: '<rect x="3" y="6.5" width="13" height="11" rx="2.5"/><path d="m16 10.5 5-3v9l-5-3"/>',
    vol: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
    biz: '<path d="M4 19.5h16"/><path d="m6 15.5 4-4.5 3 3 5.5-6.5"/><path d="M14.5 7.5h4v4"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    pin: '<path d="M12 21s-6.5-5.7-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 15.3 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/>',
    tenge: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 8h7M8.5 10.7h7M12 10.7V17"/>',
    talk: '<path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-4 3.5v-3.5a2 2 0 0 1-1.5-2z"/><path d="M8.5 9.5h7M8.5 12.5h4"/>',
    user: '<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6"/>',
    users: '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19.5c.7-3.2 2.9-5 5.5-5s4.8 1.8 5.5 5"/><circle cx="16.5" cy="8" r="2.6"/><path d="M16.5 13.2c2.1 0 3.7 1.4 4.2 4"/>',
    map: '<path d="M9 4.5 3.5 6.5v13l5.5-2 6 2 5.5-2v-13l-5.5 2-6-2z"/><path d="M9 4.5v13M15 6.5v13"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="4"/>' + DOT(8.6, 8.6) + DOT(15.4, 8.6) + DOT(12, 12) + DOT(8.6, 15.4) + DOT(15.4, 15.4),
    shield: '<path d="M12 3.5 5 6v5.5c0 4.4 3 7.7 7 9 4-1.3 7-4.6 7-9V6z"/><path d="m8.8 12 2.3 2.3 4.2-4.6"/>',
    spark: '<path d="M12 3.5c.6 4.4 2.1 5.9 6.5 6.5-4.4.6-5.9 2.1-6.5 6.5-.6-4.4-2.1-5.9-6.5-6.5 4.4-.6 5.9-2.1 6.5-6.5z"/><path d="M18.5 15.5v4M16.5 17.5h4"/>',
    door: '<path d="M6 20.5V5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 5v15.5"/><path d="M4 20.5h16"/>' + DOT(14.3, 12.5),
    trophy: '<path d="M8 4.5h8v5a4 4 0 0 1-8 0z"/><path d="M8 6.5H5.5A2.5 2.5 0 0 0 8 10M16 6.5h2.5A2.5 2.5 0 0 1 16 10M12 13.5v3M9.5 16.5h5V20h-5z"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    wa: '<path d="M12 3.6a8.4 8.4 0 0 0-7.3 12.6L3.6 20.4l4.3-1.1A8.4 8.4 0 1 0 12 3.6z"/><path fill="currentColor" stroke="none" d="M9.3 7.8c.2-.4.4-.4.6-.4h.5c.2 0 .4 0 .5.4l.7 1.6c.1.2 0 .4-.1.6l-.5.6c-.1.1-.1.3 0 .5.7 1.1 1.5 1.9 2.6 2.5.2.1.3.1.5 0l.6-.6c.2-.2.4-.2.6-.1l1.6.7c.3.1.4.3.4.5v.5c0 .3-.1.5-.4.7-.6.4-1.3.5-2 .4-2.6-.6-4.6-2.6-5.2-5.2-.1-.7 0-1.4.4-2z"/>',
    ig: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor" stroke="none"/>',
    tg: '<path d="M20.5 4.5 3.5 11.2l5.6 2 2 6.3 3.2-3.8 4.4 3.3z"/><path d="m9.1 13.2 11.4-8.7"/>',
    yt: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="M10 9.3v5.4l4.8-2.7z" fill="currentColor" stroke="none"/>',
    tt: '<path d="M14 3.5v11.2a3.6 3.6 0 1 1-3.6-3.6"/><path d="M14 3.5c.5 2.6 2.4 4.4 5.2 4.7"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5S9.6 5.8 12 3.5z"/>',
    sort: '<path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5"/>',
    plane: '<path d="m21 3-6.8 18-3.9-8.3L2 8.8z"/><path d="M21 3 10.3 12.7"/>',
    photo: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17 5-4.5 3.5 3 2.5-2 5 4"/>',
    filter: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    flame: '<path d="M12 21c-3.7 0-6.5-2.6-6.5-6.2 0-3.3 2.3-5.2 3.6-7.6.5 1.5 1.4 2.5 2.5 3.1.3-2.8 1.6-5.3 3.7-7.1-.2 2.8.9 4.8 2.2 6.6.8 1.1 1.5 2.4 1.5 4.1 0 4.2-3 7.1-7 7.1z"/>',
    cal: '<rect x="4" y="5.5" width="16" height="15" rx="3"/><path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4"/><path d="M12 13.5v4M10 15.5h4"/>',
    // Закладка, а не сердце: сердце уже занято «Волонтёрством».
    bookmark: '<path d="M7.5 3.5h9A1.5 1.5 0 0 1 18 5v15.5l-6-4.2-6 4.2V5a1.5 1.5 0 0 1 1.5-1.5z"/>',
    bookmarkf: '<path fill="currentColor" d="M7.5 3.5h9A1.5 1.5 0 0 1 18 5v15.5l-6-4.2-6 4.2V5a1.5 1.5 0 0 1 1.5-1.5z"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    pf: '<rect x="3.5" y="7.5" width="17" height="12.5" rx="2.5"/><path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5M3.5 12.5h17M12 11v3"/>',
    home: '<path d="M3.5 10.5 12 3.5l8.5 7V19a1.5 1.5 0 0 1-1.5 1.5h-4.5v-6h-5v6H5A1.5 1.5 0 0 1 3.5 19z"/>',
    locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>'
  };
  function icon(name, size) {
    var s = size || 22;
    return '<svg class="ic-svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON[name] || ICON.spark) + '</svg>';
  }
  // ---------- рисунки направлений ----------
  // Плитки каталога и обложки карточек без фото. Предметы — из жизни кружков Астаны, а не
  // общие значки: домбра, асыки, жилет волонтёра, робот-тележка, лист олимпиады, лавка ярмарки.
  // Поле 120×80, предметы стоят на нижнем крае. Классы: a — цвет направления, b — фирменный
  // тёмно-синий, c — белый, s — жёлтый Qosyl; l* — линии (styles.css → .art).
  var ART = (function () {
    var C = function (x, y, r, k) { return '<circle class="' + k + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>'; };
    var R = function (x, y, w, h, r, k) { return '<rect class="' + k + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '"/>'; };
    var P = function (d, k) { return '<path class="' + k + '" d="' + d + '"/>'; };
    var G = function (t, inner) { return '<g transform="' + t + '">' + inner + '</g>'; };
    // Асык стоит на торце: выпуклые концы, вогнутые бока и гребень посередине.
    var asyk = function (x, y, k, l) {
      return G('translate(' + x + ' ' + y + ')', P('M3 1.5c3-3 6 1 9 1s6-4 9-1c3.5 3.5-1 8-1 13.500s4.5 10 1 13.500c-3 3-6-1-9-1s-6 4-9 1c-3.5-3.5 1-8 1-13.500S-.5 5 3 1.500z', k) + P('M9 8c4 2 6 4 6 7s-2 5-6 7', 'l n ' + l));
    };
    // Ромб, как в узоре алаша, собранный по клеткам, — рисунок из пикселей на экране.
    var rhomb = ['0001000', '0012100', '0121210', '1213121', '0121210', '0012100', '0001000'].map(function (row, y) {
      return row.split('').map(function (v, x) { return v === '0' ? '' : R((58 + x * 4.6).toFixed(1), (20 + y * 4.6).toFixed(1), 4.7, 4.7, 0, { 1: 'b', 2: 'a', 3: 's' }[v]); }).join('');
    }).join('');
    // Полосатый навес лавки.
    var awning = [0, 1, 2, 3, 4, 5].map(function (n) {
      var x = 15 + n * 15;
      return P('M' + x + ' 16h15v18a7.5 7.5 0 0 1-15 0z', n % 2 ? 'c' : 'a');
    }).join('');
    return {
      // Хан Шатыр, Байтерек, Пирамида
      all: P('M-4 80c14-7 25-20 32-44 3 21 11 36 24 44z', 'a') + P('M28 36c-1 17-6 32-15 44M28 36c2 17 5 32 12 44', 'l lc n') + P('M76 80 100 48l24 32z', 'a') + P('M100 48l24 32h-24z', 'b') + P('M51 80c4-10 5-22 5-34 0-9-10-12-14-24h36c-4 12-14 15-14 24 0 12 1 24 5 34z', 'b') + C(60, 17, 15, 's') + P('M60 46v34', 'l lc n'),
      // мяч и асыки на площадке
      sport: P('M-400 62h920v40H-400z', 'a') + P('M-400 62h920', 'l lc') + C(42, 36, 25, 's') + P('M42 11v50M17 36h50M24 18c8 5 11 11 11 18s-3 13-11 18M60 18c-8 5-11 11-11 18s3 13 11 18', 'l lb') + asyk(70, 33, 'b', 'lc') + asyk(95, 33, 'c', 'lb'),
      // жилет волонтёра с бейджем
      vol: P('M38 8l14-5 8 20 8-20 14 5 13 13c-5 7-7 13-7 22v37H32V43c0-9-2-15-7-22z', 's') + P('M32 48h56v8H32zM32 64h56v8H32z', 'c') + P('M52 3l8 20 8-20M60 23v57', 'l lb') + R(68, 30, 15, 13, 3, 'b') + P('M75.5 40c-4-2.5-5-4-5-5.600a2.5 2.5 0 0 1 5-.8 2.5 2.5 0 0 1 5 .8c0 1.6-1 3.1-5 5.600z', 'c'),
      // казахская Қ и латинская A
      lang: P('M22 6h42a11 11 0 0 1 11 11v22a11 11 0 0 1-11 11H40L27 61V50h-5a11 11 0 0 1-11-11V17A11 11 0 0 1 22 6z', 'b') + P('M36 18v20M51 18 38 29l13 9v5', 'l lc') + P('M66 30h32a11 11 0 0 1 11 11v20a11 11 0 0 1-11 11h-4v8l-11-8H66a11 11 0 0 1-11-11V41a11 11 0 0 1 11-11z', 's') + P('M73 61l9-21 9 21M76 54h12', 'l lb'),
      // домбра
      art: G('translate(40 43) rotate(60)', R(-3.5, -58, 7, 56, 0, 'b') + P('M-5-74H5L4-56H-4z', 'b') + P('M-9-69h9M0-62h9', 'l lb n') + P('M0-16C5 2 20 14 20 30c0 12-9 18-20 18s-20-6-20-18C-20 14-5 2 0-16z', 's') + P('M0 36l5 5-5 5-5-5z', 'a') + C(0, 14, 4, 'b') + R(-7, 29, 14, 3.5, 1.7, 'b') + P('M-3.5-46h7M-3.5-36h7M-3.5-26h7', 'l lc t') + P('M-1.5-62V30M1.5-62V30', 'l lc t')),
      // робот-тележка с соревнований поднимает кубик
      eng: P('M52 48 66 22l24 4', 'l lb w') + C(66, 22, 5.5, 'c') + P('M88 20h22v6H88z', 'b') + R(90, 26, 18, 18, 3, 's') + R(12, 46, 70, 18, 6, 'a') + R(18, 30, 26, 18, 5, 'b') + C(31, 39, 5, 'c') + C(28, 67, 13, 'b') + C(66, 67, 13, 'b') + C(28, 67, 5, 'c') + C(66, 67, 5, 'c') + R(42, 51, 11, 8, 2, 'c'),
      // лист олимпиады с задачей по геометрии и медаль
      stem: G('rotate(-5 48 50)', R(18, 6, 58, 90, 5, 'c') + P('M66 36a19 19 0 1 1-38 0 19 19 0 0 1 38 0z', 'l la n') + P('M40.5 18.1 64.9 42.500H29.100z', 'l lb n') + P('M28 64h38M28 72h26', 'l la n')) + P('M80 2h12l8 24h-12zM112 2h-12l-8 24h12z', 'b') + C(96, 40, 17, 's') + P('M92 36l5-4v16', 'l lb'),
      // трибуна с микрофонами
      debate: P('M50 36c0-13-4-19-12-21M70 36c0-13 4-19 12-21', 'l lb') + R(27, 5, 14, 19, 7, 'b') + R(79, 5, 14, 19, 7, 'b') + P('M30 40h60l-6 40H36z', 'a') + R(20, 32, 80, 11, 5.5, 'b') + P('M60 49l12 12-12 12-12-12z', 's'),
      // камера на штативе
      media: P('M52 52 36 82M52 52l16 30M52 52v30', 'l lb') + R(34, 4, 24, 12, 5, 'b') + P('M82 24l22-11v36L82 38z', 'b') + R(20, 12, 64, 40, 11, 'a') + C(50, 32, 14, 'b') + C(50, 32, 6.5, 'c') + C(74, 22, 4.5, 's'),
      // ноутбук с узором из пикселей
      it: R(20, 8, 80, 60, 8, 'b') + R(26, 14, 68, 48, 3, 'c') + P('M33 24h16M33 32h10M33 40h18M33 48h12', 'l la code') + rhomb + P('M8 68h104v3a9 9 0 0 1-9 9H17a9 9 0 0 1-9-9z', 'a'),
      // лавка на школьной ярмарке
      biz: P('M22 34v46M98 34v46', 'l lb') + awning + R(14, 10, 92, 8, 4, 'b') + R(32, 46, 13, 12, 3, 'c') + R(49, 42, 11, 16, 3, 'a') + C(72, 51, 7, 'c') + C(85, 51, 7, 'a') + R(12, 56, 96, 30, 5, 'b') + C(60, 69, 9, 's') + P('M56 65.5h8M56 69h8M60 69v5.5', 'l lb t'),
      // горы и бумажный самолёт
      camp: P('M0 80 36 32l24 32 18-22 42 38z', 'a') + P('M36 32 25 47l7 4 5-5 6 5 5-3z', 'c') + P('M36 80 84 38l126 66H36z', 'b') + P('M84 38l-10 9 6 5 6-4 5 4 4-4z', 'c') + P('M60 14 104 3 82 31l-7-10z', 'c') + P('M75 21 104 3 82 31z', 'b')
    };
  })();
  // У рисунков шесть тонов на все направления (у меток и чипов --h прежний, CAT_HUE):
  // двенадцать разных пастелей рядом выглядели как готовый набор иконок. Соседи не совпадают.
  var ART_HUE = { all: 255, eng: 255, it: 255, sport: 155, biz: 155, vol: 200, stem: 200, lang: 300, art: 25, debate: 25, media: 70 };
  function artHue(id) { return ART_HUE[id] != null ? ART_HUE[id] : 255; }
  function artSVG(id) {
    return '<svg class="art" viewBox="0 0 120 80" aria-hidden="true" focusable="false">' + (ART[id] || ART.all) + '</svg>';
  }
  // Знак Qosyl для украшений: цвет берёт от родителя.
  function MARK(cls) {
    return '<svg class="' + cls + '" viewBox="0 0 32 32" fill="none" aria-hidden="true">' +
      '<path d="M16 4 L28 16 L16 28 L4 16 Z" stroke="currentColor" stroke-opacity=".6" stroke-width=".7"/>' +
      '<path d="M10 16 C10 12 13 10.5 16 13 C19 10.5 22 12 22 16 C22 19.5 19 21.5 16 24 C13 21.5 10 19.5 10 16 Z" stroke="currentColor" stroke-width=".9" stroke-linejoin="round"/>' +
      '<circle cx="16" cy="8.5" r="1.15" fill="currentColor"/><circle cx="23.5" cy="16" r="1.15" fill="currentColor"/><circle cx="8.5" cy="16" r="1.15" fill="currentColor"/></svg>';
  }
  // Цвет направления — только оттенок в OKLCH; светлоту и насыщенность задаёт CSS,
  // поэтому все десять цветов одной «громкости» и не спорят друг с другом.
  var CAT_HUE = { all: 262, it: 285, eng: 250, stem: 212, debate: 20, lang: 318, sport: 148, art: 352, media: 48, vol: 174, biz: 82 };
  function hueOf(cat) { return CAT_HUE[cat] != null ? CAT_HUE[cat] : 262; }

  // ---------- state ----------
  function initialLang() {
    var fromUrl = new URLSearchParams(window.location.search).get('lang');
    var stored = load(LANG_KEY, null);
    var pick = [fromUrl, stored].filter(function (l) { return l && STR[l]; })[0];
    if (pick) return pick;
    // Казахский телефон — казахский сайт. Английский только по кнопке или ?lang=en:
    // поисковые роботы Google открывают сайт с английским браузером, и раньше
    // в выдаче из-за этого стоял английский заголовок вместо русского.
    var nav = (navigator.language || '').toLowerCase();
    if (nav.indexOf('kk') === 0) return 'kz';
    return 'ru';
  }
  function blankForm() {
    return { name: '', tag: '', about: '', cat: '', dist: '', age: '', cost: '', sched: '', addr: '', langs: '', tel: '', ig: '', tg: '', photo: '', media: '', kw: '', checked: '', lat: '', lng: '', beginner: true, verified: false, featured: false };
  }

  var state = {
    lang: initialLang(),
    q: '',
    cat: 'all',
    dist: 'all',
    free: false,         // только бесплатные
    beg: false,          // только те, что ждут новичков
    ok: false,           // только подтверждённые организаторами
    sort: 'rec',         // сначала «Партнёр» и подтверждённые (кнопку «по алфавиту» убрали)
    view: 'list',        // каталог списком или на карте
    ctType: 'all',       // вид конкурсов на странице «Конкурсы»
    near: null,           // координаты подростка, пока он не ушёл со страницы
    nearState: null,      // null | 'asking' | 'denied'
    mine: load(STORE_KEY, []),
    reported: load(REPORT_KEY, []),
    form: blankForm(),
    formErr: '',
    justSaved: null,
    pin: null,
    copied: false,
    linkCopied: false,
    shown: PAGE, // сколько карточек списка показано
    photo: null, // выбранный и сжатый файл: { dataUrl, blob, kb }
    join: loadDraft(),   // заявка организатора с сайта (#/join)
    joinStep: 0,
    joinErr: {},
    joinStatus: '',      // '' | 'sending' | 'sent' | 'fail'
    saved: (function () { var s = load(SAVED_KEY, []); return Array.isArray(s) ? s.filter(function (x) { return typeof x === 'string'; }) : []; })(),
    recent: (function () { var s = load(RECENT_KEY, []); return Array.isArray(s) ? s.filter(function (x) { return typeof x === 'string'; }).slice(0, 8) : []; })(),
    age: (function () { var n = +load(AGE_KEY, 0); return n >= 5 && n <= 25 ? n : 0; })(),
    ctFocus: null        // конкурс, к которому надо доехать на странице «Конкурсы» (#/contests/<id>)
  };

  // ---------- «новое с прошлого визита» ----------
  // Браузер помнит день прошлого захода (localStorage). Всё, что появилось на сайте
  // позже (поле added у сообществ и конкурсов), помечаем «Новое». Порог на этот заход
  // держим в sessionStorage: перезагрузка — в том числе ради новой версии сайта — его
  // не сдвигает. В первый визит не помечаем ничего: новым было бы всё.
  var SINCE = (function () {
    var since = null;
    try { since = window.sessionStorage.getItem('qosyl.since'); } catch (e) {}
    if (since !== null) return since;
    var prev = load(SEEN_KEY, '');
    since = typeof prev === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(prev) ? prev : '';
    try { window.sessionStorage.setItem('qosyl.since', since); } catch (e) {}
    save(SEEN_KEY, today());
    return since;
  })();
  function isNewIso(iso) { return !!(SINCE && iso && iso > SINCE); }
  function isNew(c) { return isNewIso(c.added); }

  // ---------- набор и формат ----------
  // «Можно ли прийти на этой неделе?» Поля карточки: recruit — 'open' | 'closed' (только со слов
  // организатора), recruit_date — когда он это подтвердил, recruit_note {ru,kz,en} — например
  // «следующий набор в январе», format — 'offline' | 'online' | 'mixed'. Нет recruit — честно
  // просим уточнить у организаторов, а не угадываем.
  var FORMATS = { offline: 1, online: 1, mixed: 1 };
  function recBadge(c, T) {
    if (c.recruit === 'open') return '<span class="m rec on">' + esc(T.rec_open) + '</span>';
    if (c.recruit === 'closed') return '<span class="m rec off">' + esc(T.rec_closed) + '</span>';
    return '';
  }
  function recLineHTML(c, L, T) {
    var note = tr(c.recruit_note, L), when = c.recruit_date || c.checked;
    if (c.recruit === 'open' || c.recruit === 'closed') {
      return '<p class="rec-line ' + (c.recruit === 'open' ? 'on' : 'off') + '"><b>' + esc(c.recruit === 'open' ? T.rec_open : T.rec_closed) + '</b>' +
        '<span>' + esc([note, when ? T.rec_asof.replace('{d}', fmtDate(when, L)) : ''].filter(Boolean).join(' · ')) + '</span></p>';
    }
    // У платформ со своей главной кнопкой (mymun) «набора» нет — там свои конференции.
    return c.cta ? '' : '<p class="join-note rec-ask">' + icon('clock', 18) + esc(T.rec_ask) + '</p>';
  }

  // ---------- сохранённые ----------
  // Закладки без регистрации: список адресов карточек в этом браузере, новые — в начало.
  function isSaved(c) { return !!c && state.saved.indexOf(c.slug) !== -1; }
  function savedClubs() { return state.saved.map(function (s) { return findClub(s); }).filter(Boolean); }
  function toggleSaved(slug) {
    var c = findClub(slug);
    if (!c) return null;
    var i = state.saved.indexOf(c.slug), on = i === -1;
    if (on) state.saved.unshift(c.slug); else state.saved.splice(i, 1);
    save(SAVED_KEY, state.saved);
    statsSend({ path: 'saved/' + (on ? 'add' : 'remove') + '/' + c.slug, title: c.name.ru + (on ? ' — сохранили' : ' — убрали из сохранённых'), event: true });
    return on;
  }
  // Кнопка — только значок: подпись в aria-label и всплывающей подсказке.
  // sv-burst — 8 искр и кольцо, которые разлетаются при сохранении.
  function favInner(on) { return '<span class="sv-ic">' + icon(on ? 'bookmarkf' : 'bookmark', 22) + '</span><span class="sv-burst" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>'; }
  function favAttrs(on, T) { var t = esc(on ? T.fav_on : T.fav_add); return ' aria-label="' + t + '" title="' + t + '"'; }
  function syncSavedNav() {
    var a = document.getElementById('nav-saved');
    if (!a) return;
    var T = STR[state.lang], n = CLUBS.length ? savedClubs().length : state.saved.length;
    a.hidden = !n;
    a.innerHTML = icon('bookmarkf', 18) + '<span class="n">' + n + '</span>';
    a.setAttribute('aria-label', T.nav_saved + ': ' + n);
    a.title = T.nav_saved;
    if (route().screen === 'saved') a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }

  // ---------- «Следить за новыми» ----------
  // Аккаунты Qosyl задаются в config.js (follow). Пока ника нет, блок не показываем.
  function followLinks() {
    var f = CFG.follow || {}, out = [];
    var ig = String(f.instagram || '').trim().replace(/^@/, ''), tg = String(f.telegram || '').trim().replace(/^@/, '');
    if (/^[A-Za-z0-9._]{1,30}$/.test(ig)) out.push(['instagram', 'https://instagram.com/' + ig, 'ig', 'Instagram']);
    if (/^[A-Za-z0-9_]{4,32}$/.test(tg)) out.push(['telegram', 'https://t.me/' + tg, 'tg', 'Telegram']);
    return out;
  }
  function followHTML(where) {
    var links = followLinks(), T = STR[state.lang];
    if (!links.length) return '';
    return '<section class="follow" data-reveal><span class="follow-ic">' + icon('bell', 24) + '</span>' +
      '<div class="follow-txt"><h2>' + esc(T.follow_h) + '</h2><p>' + esc(T.follow_p) + '</p></div>' +
      '<div class="follow-btns">' + links.map(function (l) {
        return '<a class="follow-btn ' + l[0] + '" href="' + esc(l[1]) + '" target="_blank" rel="noopener" data-follow="' + l[0] + '/' + where + '">' + icon(l[2], 19) + esc(l[3]) + '</a>';
      }).join('') + '</div></section>';
  }

  function normalizeUser(u) {
    return {
      id: u.id, cat: u.cat, dist: u.dist || '', slug: u.slug || u.id, verified: !!u.verified, beginner: !!u.beginner, featured: !!u.featured,
      checked: u.checked || '', mine: true, photo: u.photo || '', media: u.media || '',
      name: tri(u.name), tag: tri(u.tag || ''), about: tri(u.about || u.tag || ''),
      age: u.age || '—', cost: tri(u.cost || '—'), sched: tri(u.sched || '—'),
      addr: tri(u.addr || '—'), langs: tri(u.langs || '—'),
      tel: u.tel || '', ig: (u.ig || '').replace(/^@/, ''), tg: (u.tg || '').replace(/^@/, ''),
      lat: Number(u.lat), lng: Number(u.lng),
      kw: [u.name, u.kw, u.tag].join(' ')
    };
  }
  // ---------- цена ----------
  // «Бесплатно» написано словами и на трёх языках, поэтому разбираем текст.
  // Единственное место на сайте, где это решается: помощник берёт отсюда же.
  function costText(c) {
    var v = c.cost || {};
    return [v.ru, v.kz, v.en].join(' ').toLowerCase();
  }
  function isFree(c) {
    if (typeof c.free === 'boolean') return c.free;
    var t = costText(c);
    return /беспла|тегін|тегин|free|no cost/.test(t) || /^[\s0\-—–.,]*$/.test(t) || /\bнет\b|\bжоқ\b/.test(t);
  }
  function isPaid(c) {
    var t = costText(c);
    if (isFree(c)) return false;
    return /\d\s*(₸|тг|тенге|теңге|kzt|тыс)|плат|ақылы|paid|в месяц|per month|ай сайын/.test(t);
  }

  function allClubs() {
    var seen = {}, out = [];
    CLUBS.concat(state.mine.map(normalizeUser)).forEach(function (c) {
      var key = (c.id || '') + '|' + (c.slug || '');
      if (seen[key]) return;
      seen[key] = true;
      if (CAT_ALIAS[c.cat]) c.cat = CAT_ALIAS[c.cat];
      out.push(c);
    });
    return out;
  }
  function findClub(key) {
    return allClubs().filter(function (c) { return c.slug === key || c.id === key; })[0];
  }
  // Большой центр (дворец школьников, комплекс) ведёт десятки кружков сразу.
  // Основная секция у него одна — она задаёт цвет, — а остальные лежат в also,
  // поэтому дворец находится и в «Робототехнике», и в «Спорте».
  function alsoOf(c) {
    return (Array.isArray(c.also) ? c.also : []).filter(function (id) {
      return id !== c.cat && CATS.some(function (k) { return k.id === id; });
    });
  }
  function inCat(c, cat) {
    return cat === 'all' || c.cat === cat || alsoOf(c).indexOf(cat) !== -1;
  }
  // Карточку собрали мы сами по открытым данным, организатор её ещё не подтвердил.
  function isOpen(c) { return !!c.open && !c.verified; }
  function hayOf(c) {
    if (!c.__hay) {
      c.__hay = [c.name.ru, c.name.kz, c.name.en, c.kw,
        alsoOf(c).map(function (id) { return catLabel(id, 'ru') + ' ' + catLabel(id, 'kz') + ' ' + catLabel(id, 'en'); }).join(' '),
        catLabel(c.cat, 'ru'), catLabel(c.cat, 'kz'), catLabel(c.cat, 'en'),
        CAT_HINTS[c.cat] || '',
        distsOf(c).map(function (id) { return distLabel(id, 'ru') + ' ' + distLabel(id, 'kz') + ' ' + distLabel(id, 'en'); }).join(' '),
        c.addr ? [c.addr.ru, c.addr.kz, c.addr.en].join(' ') : '',
        c.about ? [c.about.ru, c.about.kz, c.about.en].join(' ') : '',
        c.tag.ru, c.tag.kz, c.tag.en].join(' ').toLowerCase();
    }
    return c.__hay;
  }

  // ---------- поиск, который прощает ошибки ----------
  // Кириллицу, казахские буквы и латиницу сводим к одной латинской записи.
  // Из-за этого «дебаты», «debate» и «debat» становятся почти одним словом,
  // а «қ» и «к» перестают быть разными буквами.
  var TRANSLIT = {
    'а': 'a', 'ә': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'ғ': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
    'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'i', 'і': 'i', 'к': 'k', 'қ': 'k', 'л': 'l', 'м': 'm',
    'н': 'n', 'ң': 'n', 'о': 'o', 'ө': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
    'ұ': 'u', 'ү': 'u', 'ф': 'f', 'х': 'h', 'һ': 'h', 'ц': 'c', 'ч': 'ch', 'ш': 'sh', 'щ': 'sh',
    'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
  };

  function norm(s) {
    s = String(s == null ? '' : s).toLowerCase();
    var out = '', i, ch;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (TRANSLIT.hasOwnProperty(ch)) out += TRANSLIT[ch];
      else if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch;
      else out += ' ';
    }
    return out;
  }

  function toks(s) {
    return norm(s).split(/\s+/).filter(function (w) { return w.length > 1; });
  }

  function tokOf(c) {
    if (!c.__tok) c.__tok = toks(hayOf(c));
    return c.__tok;
  }

  // Расстояние Левенштейна с ранним выходом: считать больше max незачем.
  function lev(a, b, max) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [], cur = [], i, j, best, cost;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur[0] = i;
      best = i;
      for (j = 1; j <= b.length; j++) {
        cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (cur[j] < best) best = cur[j];
      }
      if (best > max) return max + 1;
      for (j = 0; j <= b.length; j++) prev[j] = cur[j];
    }
    return prev[b.length];
  }

  // Сколько опечаток прощаем. В коротком слове — ни одной: иначе «бег»
  // начинает совпадать с «бокс» и поиск превращается в лотерею.
  // В коротких словах опечатку не прощаем: «бокс» иначе находил «больших».
  function slack(w) { return w.length >= 8 ? 2 : w.length >= 5 ? 1 : 0; }

  function hitsWord(w, tokens) {
    var max = slack(w), i, t;
    for (i = 0; i < tokens.length; i++) {
      t = tokens[i];
      if (t.indexOf(w) !== -1) return true;
      if (!max) continue;
      // Опечатка в начале слова: сравниваем с куском такой же длины.
      if (t.length > w.length &&
        (lev(w, t.slice(0, w.length), max) <= max || lev(w, t.slice(0, w.length + 1), max) <= max)) return true;
      if (Math.abs(t.length - w.length) <= max && lev(w, t, max) <= max) return true;
      // Запрос длиннее слова в карточке: «благотворительность» против
      // ключевого «благотвор». Сравниваем по началу запроса.
      if (w.length > t.length && t.length >= 4 &&
        (w.indexOf(t) === 0 || lev(t, w.slice(0, t.length), slack(t)) <= slack(t))) return true;
    }
    return false;
  }

  // Возраст в карточках пишут по-разному: «14+», «6–18», «от 12 лет».
  // Не смогли разобрать — карточку не прячем: лучше лишняя, чем потерянная.
  function ageRange(s) {
    var t = String(s || '').replace(/[–—]/g, '-');
    var m = /(\d{1,2})\s*-\s*(\d{1,2})/.exec(t);
    if (m) return { min: +m[1], max: +m[2] };
    m = /(\d{1,2})\s*\+/.exec(t); if (m) return { min: +m[1], max: 99 };
    m = /(?:от|from|бастап)\s*(\d{1,2})/i.exec(t); if (m) return { min: +m[1], max: 99 };
    m = /(\d{1,2})/.exec(t); if (m) return { min: +m[1], max: 99 };
    return null;
  }
  function fitsAge(c) {
    var r = ageRange(c.age);
    return !r || (state.age >= r.min && state.age <= r.max);
  }

  // Волонтёрство: этих советуем первыми — в каталоге («Волонтёрство») и в «Портфолио». Решение Дамира 27.12.2026.
  var VOL_FIRST = ['jas-volunteers', 'tumar-global', 'jenis-jastary'];
  function filtered() {
    var list = allClubs();
    if (state.cat !== 'all') list = list.filter(function (c) { return inCat(c, state.cat); });
    if (state.dist !== 'all') list = list.filter(function (c) { return distsOf(c).indexOf(state.dist) !== -1; });
    if (state.free) list = list.filter(isFree);
    if (state.beg) list = list.filter(function (c) { return !!c.beginner; });
    if (state.ok) list = list.filter(function (c) { return !isOpen(c); });
    if (state.age) list = list.filter(fitsAge);
    // Порядок по умолчанию: сначала карточки, которые подтвердили организаторы,
    // потом собранные из открытых данных; внутри секции — те, где она основная.
    if (state.sort === 'az') {
      list = list.slice().sort(function (a, b) { return a.name[state.lang].localeCompare(b.name[state.lang], state.lang === 'kz' ? 'kk' : state.lang); });
    } else {
      list = list.map(function (c, i) { return { c: c, i: i }; }).sort(function (a, b) {
        var oa = isOpen(a.c) ? 1 : 0, ob = isOpen(b.c) ? 1 : 0;
        if (oa !== ob) return oa - ob;
        if (state.cat !== 'all') {
          var ma = a.c.cat === state.cat ? 0 : 1, mb = b.c.cat === state.cat ? 0 : 1;
          if (ma !== mb) return ma - mb;
        }
        return a.i - b.i;
      }).map(function (x) { return x.c; });
    }
    var words = toks(state.q);
    if (words.length) {
      list = list.filter(function (c) {
        var tokens = tokOf(c);
        return words.every(function (w) { return hitsWord(w, tokens); });
      });
    }
    // «Рядом со мной» меняет только порядок, ничего не пряча: сообщество
    // без координат не исчезает, а уходит в конец списка.
    if (state.near) {
      list = list.slice().sort(function (a, b) {
        var da = kmTo(a), db = kmTo(b);
        if (da == null && db == null) return 0;
        if (da == null) return 1;
        if (db == null) return -1;
        return da - db;
      });
    }
    // Сверху — «Партнёр» (платное размещение), за ним закреплённые вручную (поле pin: 1, 2, …),
    // дальше обычный порядок. Закреп работает в порядке по умолчанию; «А–Я» и «рядом» его не трогают.
    var top = list.filter(function (c) { return c.featured; });
    var rest = list.filter(function (c) { return !c.featured; });
    if (state.sort !== 'az' && !state.near) {
      var pinned = rest.filter(function (c) { return c.pin > 0; }).sort(function (a, b) { return a.pin - b.pin; });
      rest = pinned.concat(rest.filter(function (c) { return !(c.pin > 0); }));
      if (state.cat === 'vol') {
        var vf = rest.filter(function (c) { return VOL_FIRST.indexOf(c.slug) !== -1; })
          .sort(function (a, b) { return VOL_FIRST.indexOf(a.slug) - VOL_FIRST.indexOf(b.slug); });
        rest = vf.concat(rest.filter(function (c) { return VOL_FIRST.indexOf(c.slug) === -1; }));
      }
    }
    return top.concat(rest);
  }
  function lastUpdated() {
    return CLUBS.map(function (c) { return c.checked; }).sort().pop();
  }
  function metaLine(c, L) { return [catLabel(c.cat, L), c.age, c.cost[L]].filter(function (x) { return x && x !== '—'; }).join(' · '); }
  function shareUrl(c) {
    var base = CFG.siteUrl || (window.location.origin + window.location.pathname);
    return base.replace(/#.*$/, '') + '#/club/' + encodeURIComponent(c.slug);
  }

  // HTML-код значка «Мы на Qosyl» для сайта организации: ссылка на статическую страницу карточки.
  function badgeCode(c, L, img) {
    var base = (CFG.siteUrl || 'https://qosyl.club/').replace(/[#?].*$/, '').replace(/\/?$/, '/');
    var slug = encodeURIComponent(c.slug);
    var href = base + 'c-' + slug + (L === 'kz' ? '-kz' : '') + '.html?ref=org-' + slug;
    return '<a href="' + href + '" target="_blank" rel="noopener"><img src="' + base + img +
      '" alt="Мы на Qosyl — каталог сообществ Астаны" width="240" height="64" style="border:0"></a>';
  }

  // ---------- routing ----------
  function route() {
    var h = window.location.hash.replace(/^#\/?/, '');
    var parts = h.split('/').map(function (p) { try { return decodeURIComponent(p); } catch (e) { return p; } });
    if (parts[0] === 'club' && parts[1]) return { screen: 'club', id: parts[1] };
    if (parts[0] === 'join') return { screen: 'join', id: parts[1] || '' };
    if (parts[0] === 'camps') return parts[1] ? { screen: 'camp', id: parts[1] } : { screen: 'camps' };
    // #/contests/<id> — та же страница «Конкурсы», но с прокруткой к нужному конкурсу.
    if (parts[0] === 'contests') return { screen: 'contests', id: parts[1] || '' };
    if (parts[0] === 'about' || parts[0] === 'map' || parts[0] === 'add' || parts[0] === 'catalog' || parts[0] === 'privacy' || parts[0] === 'saved' || parts[0] === 'portfolio') return { screen: parts[0] };
    return { screen: 'home' };
  }

  // ---------- фото и видео сообщества ----------
  // Принимаем ссылки на посты и рилсы Instagram, видео YouTube и TikTok и прямые картинки.
  // Всё остальное молча пропускаем: лучше не показать ссылку, чем показать сломанную.
  function parseMedia(u) {
    u = String(u || '').trim();
    var m;
    if ((m = /instagram\.com\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]+)/i.exec(u))) {
      var sub = m[1].toLowerCase() === 'p' ? 'p' : 'reel';
      return { kind: 'ig', sub: sub, id: m[2], url: 'https://www.instagram.com/' + sub + '/' + m[2] + '/' };
    }
    if ((m = /(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/i.exec(u))) {
      return { kind: 'yt', id: m[1], short: /shorts\//i.test(u), url: 'https://www.youtube.com/' + (/shorts\//i.test(u) ? 'shorts/' : 'watch?v=') + m[1] };
    }
    if ((m = /tiktok\.com\/@[\w.-]+\/video\/(\d+)/i.exec(u))) return { kind: 'tt', id: m[1], url: u.split('?')[0] };
    if (/^https?:\/\/[^\s]+\.(jpe?g|png|webp|avif|gif)(\?[^\s]*)?$/i.test(u) || /^photos\/[\w\-/]+\.(jpe?g|png|webp|avif|gif)$/i.test(u)) {
      return { kind: 'img', src: u, url: u };
    }
    return null;
  }
  // Одна ссылка — одна строка; если в строку вставили несколько ссылок подряд, делим их.
  function mediaLines(t) {
    return String(t || '').split(/\n+/).reduce(function (out, line) {
      line = line.trim();
      if (!line) return out;
      var urls = line.match(/https?:\/\/[^\s,]+/g);
      return out.concat(urls && urls.length > 1 ? urls : [line]);
    }, []);
  }
  function mediaList(v) {
    var arr = Array.isArray(v) ? v : mediaLines(v);
    var seen = {};
    return arr.map(parseMedia).filter(function (x) {
      if (!x || seen[x.url]) return false;
      seen[x.url] = true;
      return true;
    }).slice(0, 12);
  }
  function mediaTileHTML(m, i, T) {
    if (m.kind === 'img') {
      return '<button class="m-tile" data-action="lightbox" data-src="' + esc(m.src) + '" aria-label="' + esc(T.media_photo) + '">' +
        '<img src="' + esc(m.src) + '" alt="" loading="lazy" decoding="async"></button>';
    }
    var label = m.kind === 'ig' ? (m.sub === 'reel' ? T.media_reel : T.media_ig) : m.kind === 'yt' ? T.media_yt : T.media_tt;
    return '<button class="m-tile m-' + m.kind + '" data-action="embed" data-i="' + i + '" aria-label="' + esc(label) + '">' +
      (m.kind === 'yt' ? '<img src="https://i.ytimg.com/vi/' + esc(m.id) + '/hqdefault.jpg" alt="" loading="lazy" decoding="async">' : '') +
      '<span class="m-play">' + icon('play', 26) + '</span>' +
      '<span class="m-cap"><b>' + icon(m.kind, 16) + esc(label) + '</b><span>' + esc(T.media_tap) + '</span></span></button>';
  }
  // Встраивание грузится только по нажатию: до этого Instagram, YouTube и TikTok
  // ничего не знают о посетителе — так сайт держит обещание «без слежки».
  function embedHTML(m) {
    if (m.kind === 'ig') return '<iframe class="m-frame" src="https://www.instagram.com/' + m.sub + '/' + encodeURIComponent(m.id) + '/embed/" height="' + (m.sub === 'reel' ? 720 : 580) + '" allowfullscreen title="Instagram"></iframe>';
    if (m.kind === 'yt') return '<iframe class="m-frame' + (m.short ? '' : ' wide') + '" src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(m.id) + '?autoplay=1&amp;rel=0&amp;playsinline=1"' + (m.short ? ' height="640"' : '') + ' allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="YouTube"></iframe>';
    if (m.kind === 'tt') return '<iframe class="m-frame" src="https://www.tiktok.com/embed/v2/' + encodeURIComponent(m.id) + '" height="740" allow="encrypted-media" allowfullscreen title="TikTok"></iframe>';
    return '';
  }

  // ---------- views ----------
  // Обложка без фото. У центра с несколькими направлениями вокруг главного
  // значка «плавают» значки остальных секций — сразу видно, что там много всего.
  function coverArt(c) { return '<span class="cover-art" style="--h:' + artHue(c.cat) + '">' + artSVG(c.cat) + '</span>'; }

  // Адрес для карточки: без «—» и «нет», с обрезкой, чтобы не ломать сетку.
  function shortAddr(c, L) {
    var a = String((c.addr && c.addr[L]) || '').trim();
    if (!a || a === '—' || /^(нет|жоқ|no|none)$/i.test(a)) return '';
    return a.length > 52 ? a.slice(0, 50).replace(/[\s,]+\S*$/, '') + '…' : a;
  }

  // Карточка сообщества. Одна и та же в каталоге, в помощнике и в «похожих»:
  // она самодостаточна, поэтому её нельзя «сломать», вложив в другой блок.
  // При поиске направления, которые совпали с запросом, встают в начало строки
  // «Танцы, вокал, …, робототехника»: строка на карточке обрезается, и без этого
  // непонятно, почему клуб попал в выдачу. Порядок карточек не меняется.
  function tagFirst(t) {
    var words = toks(state.q);
    if (!words.length) return t;
    // Только описания-списки: «Танцы, вокал, театр, … — второй дворец школьников».
    // Обычное предложение с запятыми не трогаем.
    var cut = t.search(/\s[—–]\s|:/), head = cut < 0 ? t : t.slice(0, cut), tail = cut < 0 ? '' : t.slice(cut);
    var parts = head.split(/,\s*/);
    if (parts.length < 3 || parts.some(function (x) { return x.split(/\s+/).length > 4 || x.length > 32; })) return t;
    var hit = [], rest = [];
    parts.forEach(function (x) { (words.every(function (w) { return hitsWord(w, toks(x)); }) ? hit : rest).push(x); });
    if (!hit.length || hit[0] === parts[0]) return t;
    var low = function (x) { return /^\S\p{Ll}/u.test(x) ? x.charAt(0).toLowerCase() + x.slice(1) : x; };
    var up = function (x) { return x.charAt(0).toUpperCase() + x.slice(1); };
    var out = hit.concat(rest).map(function (x, i) { return i ? (x === parts[0] ? low(x) : x) : up(x); });
    return out.join(', ') + tail;
  }
  // Цена на карточке — только сумма: пояснение после запятой или «;» («зависит от
  // направления») есть на странице сообщества.
  function costShort(t) { return String(t).split(/[,;] /)[0]; }
  // «14+» → «от 14 лет», «6-18» → «6–18 лет»: число без подписи читали как рейтинг или номер.
  function ageText(age, T) {
    var a = String(age || '').trim(), m = /^(\d+)\s*\+$/.exec(a);
    if (!a || a === '—') return '';
    if (m) return T.age_from.replace('{n}', m[1]);
    return /^\d+\s*[-–—]\s*\d+$/.test(a) ? T.age_range.replace('{n}', a.replace(/\s*[-–—]\s*/, '–')) : a;
  }
  // Одна метка на карточку, самая важная: партнёр, новое, популярное или международное.
  function cardMark(c, T) {
    if (c.featured) return '<span class="club-mark best">' + STAR + esc(T.featured) + '</span>';
    if (isNew(c)) return '<span class="club-mark">' + esc(T.new_badge) + '</span>';
    var k = (Array.isArray(c.marks) ? c.marks : []).filter(function (x) { return MARKS[x]; })[0];
    return k ? '<span class="club-mark">' + esc(T[MARKS[k][2]]) + '</span>' : '';
  }
  // Карточка: логотип целиком, под ним направление, название, чем занимаются, строка
  // «цена · возраст» и внизу — кто и когда проверил сведения. Остальное — на странице.
  function cardHTML(c, L, T, extra) {
    var photo = photoSrc(c.photo), d = kmTo(c), cost = c.cost[L], also = alsoOf(c), addr = shortAddr(c, L), age = ageText(c.age, T);
    var facts = [
      isFree(c) ? '<b class="free">' + esc(T.f_free) + '</b>' : cost && (isPaid(c) || /\d/.test(cost)) ? '<b>' + esc(costShort(cost)) + '</b>' : '',
      age ? '<span>' + esc(age) + '</span>' : '',
      d != null ? '<span>' + esc(kmText(d, L)) + '</span>' : ''
    ].join('');
    var date = c.checked ? fmtDate(c.checked, L) : '';
    return '<a class="club' + (c.featured ? ' featured' : '') + (isOpen(c) ? ' is-open' : '') + '" href="#/club/' + esc(encodeURIComponent(c.slug)) + '" style="--h:' + hueOf(c.cat) + '">' +
      '<span class="club-cover">' +
      (photo ? '<img src="' + esc(photo) + '" alt="" loading="lazy" decoding="async">' : coverArt(c)) +
      (isSaved(c) ? '<span class="club-fav" role="img" aria-label="' + esc(T.fav_on) + '" title="' + esc(T.fav_on) + '">' + icon('bookmarkf', 17) + '</span>' : '') +
      // На телефоне на картинке только звёздочка в углу: лента со словом закрывала логотип (27.12).
      // Слово «Партнёр» на телефоне стоит в начале строки описания (.club-tag-pt): платное место подписано.
      (c.featured ? '<span class="club-pt" aria-hidden="true">' + STAR + '</span>' : '') +
      '</span>' +
      '<span class="club-body">' +
      '<span class="club-top"><span class="club-cat">' + icon(c.cat, 16) + '<span>' + esc(catLabel(c.cat, L)) + '</span></span>' +
      (also.length ? '<span class="club-also" role="img" aria-label="' + esc(T.also_lbl + ': ' + also.map(function (id) { return catLabel(id, L); }).join(', ')) + '">+' + also.length + '</span>' : '') +
      cardMark(c, T) + '</span>' +
      '<span class="club-name">' + esc(c.name[L]) + '</span>' +
      (c.tag[L] || c.featured ? '<span class="club-tag">' + (c.featured ? '<b class="club-tag-pt">' + esc(T.featured) + '</b>' : '') +
        (c.tag[L] ? esc(tagFirst(c.tag[L])) : '') + '</span>' : '') +
      (facts || c.recruit ? '<span class="club-facts">' + facts + recBadge(c, T) + '</span>' : '') +
      (addr && !/^(астана|astana)$/i.test(addr) ? '<span class="club-addr">' + icon('pin', 15) + '<span>' + esc(addr) + '</span></span>' : '') +
      (c.verified || isOpen(c) ? '<span class="club-foot">' +
      (c.verified ? '<span class="club-ok">' + icon('check', 15) + esc(T.checked + (date ? ' ' + date : '')) + '</span>'
        : isOpen(c) ? '<span class="club-src">' + icon('shield', 15) + esc(T.open_badge + (date ? ' · ' + date : '')) + '</span>' : '') +
      '</span>' : '') + (extra || '') +
      '</span></a>';
  }
  var rowHTML = cardHTML;

  function emptyHTML() {
    var T = STR[state.lang];
    // Выбрана секция, где пока никого нет: говорим это прямо и зовём подсказать.
    var catEmpty = state.cat !== 'all' && !allClubs().some(function (c) { return inCat(c, state.cat); });
    return '<div class="empty" style="--h:' + hueOf(state.cat) + '"><span class="ic">' + icon(catEmpty ? state.cat : 'search', 28) + '</span>' +
      '<h2>' + esc(catEmpty ? T.cat_empty_h : T.empty_h) + '</h2><p>' + esc(catEmpty ? T.cat_empty_p : T.empty_p) + '</p>' +
      '<div class="empty-btns">' + (catEmpty ? '<a class="btn-solid" href="#/join">' + icon('plus', 18) + esc(T.cat_empty_b) + '</a>' : '') +
      '<button class="btn-outline" data-action="reset">' + esc(T.empty_cta) + '</button></div></div>';
  }

  function anyFilter() {
    return !!(state.q.trim() || state.cat !== 'all' || state.dist !== 'all' || state.free || state.beg || state.ok || state.age);
  }

  // Подсказка между подтверждёнными карточками и собранными из открытых данных:
  // честно говорим, откуда информация, прямо в выдаче, а не мелким шрифтом.
  function openSepHTML(T) {
    return '<div class="grid-sep" role="note"><span class="ic">' + icon('shield', 20) + '</span>' +
      '<div><b>' + esc(T.open_sep_h) + '</b><p>' + esc(T.open_sep_p) + '</p></div></div>';
  }

  // Ищут языки — рядом уместны летние поездки с уроками английского (во всех
  // трёх программах они есть). Раздел платный: на плашке «Реклама» и организатор.
  // Программы кончились — плашка пропадает сама, как и раздел лагерей.
  var LANG_Q = /англ|english|ағылшын|язык|тіл|ielts|toefl/i;
  function campAdHTML(q) {
    if (route().screen === 'home' || (state.cat !== 'lang' && !LANG_Q.test(q))) return '';
    if (!CAMPS) { loadCamps().then(function () { if (campList().length) paintResults(); }); return ''; }
    var ps = campList();
    if (!ps.length) return '';
    var L = state.lang, T = STR[L];
    return '<a class="grid-ad" href="#/camps" data-ev="camps/from-lang">' +
      '<span class="ic">' + icon('plane', 20) + '</span>' +
      '<div><b>' + esc(T.camp_ad_h) + '</b><p>' + esc(T.camp_ad_p.replace('{y}', campYear())) + '</p></div>' +
      '<span class="grid-ad-l">' + esc(T.cx_ad + ' · ' + campProv(ps[0]).name) + '</span>' + icon('arrow', 16) + '</a>';
  }

  function resultsHTML() {
    var L = state.lang, T = STR[L], list = filtered();
    var q = state.q.trim();
    if (!catLoaded && !allClubs().length) return '<p class="loading-note" role="status">' + esc(T.loading_clubs) + '</p>';
    var onHome = route().screen === 'home';
    // На главной без фильтров число уже стоит на чипе «Все» — строку не показываем.
    var head = onHome && !anyFilter() ? '<p class="sr-only" aria-live="polite">' + list.length + ' ' + esc(plural(list.length, L)) + '</p>'
      : '<div class="count-row"><span class="count-l"><span class="count" aria-live="polite">' + list.length + ' ' + esc(plural(list.length, L)) + ' ' + esc(T.found) + '</span>' +
      (q ? '<button class="q-pill" data-action="clear-q" aria-label="' + esc(T.q_clear) + '">«' + esc(q) + '» <i aria-hidden="true">✕</i></button>' : '') +
      (anyFilter() ? '<button class="linkish reset-all" data-action="reset">' + esc(T.reset_all) + '</button>' : '') + '</span>' +
      (lastUpdated() ? '<span class="updated">' + esc(T.updated_pre + ' ' + fmtDate(lastUpdated(), L)) + '</span>' : '') +
      (anyFilter() ? '' : '<button class="add-link" data-action="to-own">' + icon('plus', 16) + esc(T.add_short) + '</button>') + '</div>';
    if (!list.length) return head + emptyHTML();
    if (state.view === 'map') return head + catMapHTML(list);
    var shown = list.slice(0, onHome ? HOME_N : state.shown);
    var rest = list.length - shown.length;
    var sepAt = -1;
    if (state.sort === 'rec' && !state.near) {
      for (var i = 0; i < shown.length; i++) if (isOpen(shown[i]) && !shown[i].featured) { sepAt = i; break; }
    }
    var ad = campAdHTML(q), adAt = Math.min(2, shown.length);
    return head + '<div class="grid" data-items>' + shown.map(function (c, i) {
      return (i === adAt && ad ? ad : '') + (i === sepAt ? openSepHTML(T) : '') + cardHTML(c, L, T);
    }).join('') + (adAt === shown.length && ad ? ad : '') + '</div>' +
      (rest > 0 ? (onHome ? '<a class="more" href="#/catalog">' + esc(T.home_all.replace('{n}', list.length)) + '</a>'
        : '<button class="more" data-action="more">' + esc(T.more) + ' (' + rest + ')</button>') : '');
  }

  // Каталог на карте: слева список, справа карта (на телефоне — карта сверху).
  // Сообщества без точки остаются в списке, а под картой сказано, сколько их.
  function catMapHTML(list) {
    var L = state.lang, T = STR[L];
    var noGeo = list.filter(function (c) { return !hasCoords(c); }).length;
    return '<div class="cs-split"><div class="cs-map"><div id="cat-map" class="cat-map"></div>' +
      (noGeo ? '<p class="cs-map-note">' + esc(T.map_nogeo.replace('{n}', noGeo)) + '</p>' : '') + '</div>' +
      '<div class="cs-rows">' + list.map(function (c) {
        var addr = shortAddr(c, L) || catLabel(c.cat, L);
        return '<a class="map-item" data-pin="' + esc(c.id) + '" href="#/club/' + esc(encodeURIComponent(c.slug)) + '" style="--h:' + hueOf(c.cat) + '">' +
          '<span class="ic">' + icon(c.cat, 18) + '</span><b>' + esc(c.name[L]) + '</b><span>' + esc(addr) + '</span></a>';
      }).join('') + '</div></div>';
  }

  // Направления на главной и на странице карты — цветные чипы одной строкой: у каждого свой
  // оттенок --h, выбранный залит цветом направления (разбор 23.12). В самом каталоге —
  // плитки, как до 23.12 (tilesHTML): каталог просили вернуть целиком.
  function catCounts() {
    var cnt = {}, ALL = state.age ? allClubs().filter(fitsAge) : allClubs();
    CATS.forEach(function (k) { cnt[k.id] = ALL.filter(function (c) { return inCat(c, k.id); }).length; });
    cnt.all = ALL.length;
    return cnt;
  }
  function catsHTML() {
    var L = state.lang, T = STR[L], cnt = catCounts();
    var q = state.q.trim();
    // Пустые направления не показываем — кроме выбранного (могли открыть по ссылке).
    var list = CATS.filter(function (c) { return cnt[c.id] || state.cat === c.id; });
    list.sort(function (a, b) { return cnt[b.id] - cnt[a.id]; });
    var chip = function (id, label, n) {
      return '<button class="hchip" data-action="cat" data-id="' + id + '" aria-pressed="' + (state.cat === id && !(id === 'all' && q)) + '" style="--h:' + hueOf(id) + '">' +
        icon(id, 17) + '<span>' + esc(label) + '</span>' + (n ? '<em>' + n + '</em>' : '') + '</button>';
    };
    return chip('all', T.all, catLoaded ? cnt.all : 0) + list.map(function (c) { return chip(c.id, c[L], cnt[c.id]); }).join('');
  }

  // Каталог (#/catalog): направления — плитки с рисунками (30.12, вместо стеклянных значков:
  // просили спокойнее по цвету, но не сухо). Сначала те, где уже есть сообщества.
  // На главной и на странице карты остаётся строка чипов (catsHTML).
  // Длинное слово на плитке переносим только в одном месте: «програм-мирование».
  // Остальные названия помещаются целиком, а автоматические переносы Safari выглядят рвано.
  function softLabel(t) { return esc(t).replace(/программирование/g, 'програм&shy;мирование'); }
  function tilesHTML() {
    var L = state.lang, T = STR[L], cnt = catCounts();
    var full = [], empty = [];
    CATS.forEach(function (c) { (cnt[c.id] ? full : empty).push(c); });
    full.sort(function (a, b) { return cnt[b.id] - cnt[a.id]; });
    var q = state.q.trim();
    function tile(id, label, n) {
      return '<button class="cat' + (n ? '' : ' is-empty') + '" data-action="cat" data-id="' + id + '" aria-pressed="' + (state.cat === id && !(id === 'all' && q)) + '" style="--h:' + artHue(id) + '">' +
        artSVG(id) +
        '<span class="cat-txt"><b>' + softLabel(label) + '</b>' +
        '<small>' + (n ? n + ' ' + esc(plural(n, L)) : catLoaded ? esc(T.cat_none) : '&nbsp;') + '</small></span></button>';
    }
    return tile('all', T.all, cnt.all) + full.concat(empty).map(function (c) { return tile(c.id, c[L], cnt[c.id] || 0); }).join('') + campTileHTML();
  }

  // Возраст: первый чип на главной и пузырь в «Фильтрах». Выбор запоминаем в браузере.
  var AGES = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
  function ageOptions(L) {
    var T = STR[L];
    return '<option value="0"' + (state.age ? '' : ' selected') + '>' + esc(T.age_any) + '</option>' + AGES.map(function (n) {
      return '<option value="' + n + '"' + (state.age === n ? ' selected' : '') + '>' + esc(T.age_n.replace('{n}', n)) + '</option>';
    }).join('');
  }
  function setAge(n) {
    state.age = n; save(AGE_KEY, n); state.shown = PAGE;
    repaintList(); paintChips();
  }

  // Районы показываем только те, что реально есть в каталоге: пустой фильтр
  // раздражает сильнее, чем его отсутствие.
  function districtsInUse() {
    var seen = {};
    allClubs().forEach(function (c) { distsOf(c).forEach(function (d) { seen[d] = true; }); });
    return DISTRICTS.filter(function (d) { return seen[d.id]; });
  }

  function canNear() {
    return !!navigator.geolocation && allClubs().some(hasCoords);
  }

  // Сколько фильтров из панели включено — эта цифра стоит на кнопке «Фильтры».
  function activeFlags() {
    return ['free', 'beg', 'ok'].filter(function (k) { return state[k]; }).length + (state.near ? 1 : 0) + (state.dist !== 'all' ? 1 : 0) + (state.age ? 1 : 0);
  }

  // ---------- строка фильтров ----------
  // На главной над выдачей одна строка: «Фильтры» и цветные направления (листаются вбок).
  // Возраст, «Бесплатно», «Для новичков», «Подтверждено», «Рядом» и район плавно выезжают
  // под строкой по кнопке «Фильтры» (разбор 23.12: фильтры занимали пол-экрана). Та же
  // панель с 25.12 и в каталоге, под его строкой (distRowHTML).
  // Строку не перерисовываем целиком — syncBar меняет только состояния, поэтому
  // направления не теряют прокрутку, открытая панель не мигает, а фокус остаётся на месте.
  var fpOpen = false, chipsResize = false;

  function nearPillState() {
    var T = STR[state.lang];
    if (state.nearState === 'asking') return { act: '', label: T.near_wait, on: false, wait: true };
    if (state.near) return { act: 'near-off', label: T.near, on: true };
    return { act: 'near', label: T.near, on: false };
  }

  function fbtnHTML(T) {
    var on = activeFlags();
    return '<span class="fbtn-ic" aria-hidden="true"><span class="menu-line"></span><span class="menu-line short"></span></span>' + esc(T.filters) +
      (on ? '<span class="fbtn-n">' + on + '</span>' : '') + '<span class="fbtn-chev" aria-hidden="true"></span>';
  }

  // Содержимое выезжающей панели. --i — очередь появления кнопки.
  function panelHTML() {
    var L = state.lang, T = STR[L], ds = districtsInUse(), out = [];
    var at = function () { return ' style="--i:' + out.length + '"'; };
    out.push('<label class="fchip fsel tone-age' + (state.age ? ' on' : '') + '"' + at() + '>' + icon('user', 17) +
      '<select data-age-sel aria-label="' + esc(T.f_age) + '">' + ageOptions(L) + '</select></label>');
    [['free', T.f_free, 'tenge'], ['beg', T.f_beg, 'spark'], ['ok', T.f_ok, 'shield']].forEach(function (f) {
      out.push('<button class="fchip tone-' + f[0] + '" data-action="flag" data-id="' + f[0] + '" aria-pressed="' + !!state[f[0]] + '"' + at() + '>' +
        icon(f[2], 17) + '<span>' + esc(f[1]) + '</span></button>');
    });
    if (canNear()) {
      var np = nearPillState();
      out.push('<button class="fchip tone-near" data-near data-action="' + np.act + '" aria-pressed="' + np.on + '"' + (np.wait ? ' disabled' : '') + at() + '>' +
        icon('locate', 17) + '<span data-near-l>' + esc(np.label) + '</span></button>');
    }
    if (ds.length >= 2) {
      out.push('<label class="fchip fsel tone-dist' + (state.dist !== 'all' ? ' on' : '') + '"' + at() + '>' + icon('map', 17) +
        '<select data-dist-sel aria-label="' + esc(T.f_dist) + '">' + [{ id: 'all', label: T.dist_all }].concat(ds.map(function (d) { return { id: d.id, label: d[L] }; })).map(function (d) {
          return '<option value="' + d.id + '"' + (state.dist === d.id ? ' selected' : '') + '>' + esc(d.label) + '</option>';
        }).join('') + '</select></label>');
    }
    out.push('<button class="fp-reset linkish" data-action="reset-flags"' + (activeFlags() ? '' : ' hidden') + at() + '>' + esc(T.fs_reset) + '</button>');
    return out.join('');
  }

  function nearNoteHTML() {
    var T = STR[state.lang];
    return state.nearState === 'denied' ? '<p class="near-note">' + esc(T.near_no) + '</p>'
      : state.near ? '<p class="near-note">' + esc(T.near_on) + '</p>' : '';
  }

  // Кнопка «Фильтры» и выезжающая под ней панель — общие для главной и каталога.
  function filtersBtnHTML(T) {
    return '<button class="fbtn' + (activeFlags() ? ' on' : '') + '" data-action="fpanel" aria-expanded="' + fpOpen + '" aria-controls="fpanel">' + fbtnHTML(T) + '</button>';
  }
  function fpanelHTML() {
    return '<div class="fpanel' + (fpOpen ? ' open' : '') + '" id="fpanel"><div class="fp-clip"><div class="fp-in" id="fp-in">' + panelHTML() + '</div></div></div>' +
      '<div id="near-note">' + nearNoteHTML() + '</div>';
  }
  function viewsHTML(T) {
    return '<div class="seg" role="group" aria-label="' + esc(T.view_lbl) + '">' + [['list', T.view_list, 'all'], ['map', T.view_map, 'map']].map(function (v) {
      return '<button data-action="view" data-id="' + v[0] + '" aria-pressed="' + (state.view === v[0]) + '">' + icon(v[2], 16) + esc(v[1]) + '</button>';
    }).join('') + '</div>';
  }
  // home — главная: без «Список / Карта».
  function barHTML(home) {
    var T = STR[state.lang];
    return '<div class="fb-row">' + filtersBtnHTML(T) + chipsRowHTML(T) + (home ? '' : viewsHTML(T)) + '</div>' + fpanelHTML();
  }
  // Строка направлений со стрелками по краям (стрелки — только для мыши: с клавиатуры
  // чипы и так прокручиваются за фокусом).
  function chipsRowHTML(T) {
    return '<div class="dchips"><button class="ch-arr l" data-action="chips" data-id="-1" tabindex="-1" aria-hidden="true">' + icon('arrow', 16) + '</button>' +
      '<div class="hchips" id="chips" role="group" aria-label="' + esc(T.cats_h) + '">' + catsHTML() + '</div>' +
      '<button class="ch-arr r" data-action="chips" data-id="1" tabindex="-1" aria-hidden="true">' + icon('arrow', 16) + '</button></div>';
  }

  // Фильтр переключили — обновляем кнопки на месте, без перерисовки.
  function syncBar() {
    var bar = document.getElementById('dist-wrap');
    if (!bar) return;
    var T = STR[state.lang], on = activeFlags();
    var b = bar.querySelector('.fbtn');
    if (b) { b.classList.toggle('on', !!on); b.setAttribute('aria-expanded', String(fpOpen)); b.innerHTML = fbtnHTML(T); }
    Array.prototype.forEach.call(bar.querySelectorAll('[data-action="view"]'), function (v) {
      v.setAttribute('aria-pressed', String(state.view === v.getAttribute('data-id')));
    });
    var fp = document.getElementById('fp-in');
    if (fp) {
      Array.prototype.forEach.call(fp.querySelectorAll('[data-action="flag"]'), function (x) {
        x.setAttribute('aria-pressed', String(!!state[x.getAttribute('data-id')]));
      });
      var nb = fp.querySelector('[data-near]');
      if (nb) {
        var np = nearPillState();
        nb.setAttribute('data-action', np.act);
        nb.setAttribute('aria-pressed', String(np.on));
        nb.disabled = !!np.wait;
        nb.querySelector('[data-near-l]').textContent = np.label;
      }
      var sel = fp.querySelector('[data-dist-sel]');
      if (sel) { sel.value = state.dist; sel.closest('.fsel').classList.toggle('on', state.dist !== 'all'); }
      var asel = fp.querySelector('[data-age-sel]');
      if (asel) { asel.value = String(state.age); asel.closest('.fsel').classList.toggle('on', !!state.age); }
      var rs = fp.querySelector('.fp-reset');
      if (rs) rs.hidden = !on;
    }
    var nn = document.getElementById('near-note');
    if (nn) nn.innerHTML = nearNoteHTML();
  }

  function togglePanel(open, focusBtn) {
    fpOpen = open == null ? !fpOpen : !!open;
    var fp = document.getElementById('fpanel');
    if (fp) fp.classList.toggle('open', fpOpen);
    var b = document.querySelector('.fbtn');
    if (b) {
      b.setAttribute('aria-expanded', String(fpOpen));
      if (focusBtn) b.focus({ preventScroll: true });
    }
  }

  // Края строки направлений: затухание и стрелки там, где за краем есть ещё чипы.
  function chipEdges() {
    var box = document.querySelector('.dchips'), row = box && box.querySelector('.hchips');
    if (!row) return;
    var max = row.scrollWidth - row.clientWidth - 2;
    box.classList.toggle('l', row.scrollLeft > 2);
    box.classList.toggle('r', row.scrollLeft < max);
  }
  function mountChips(root) {
    var row = root && root.querySelector('.dchips .hchips');
    if (!row) return;
    row.addEventListener('scroll', chipEdges, { passive: true });
    if (!chipsResize) { chipsResize = true; window.addEventListener('resize', chipEdges); }
    chipEdges();
    showActiveChip(false);
  }
  // Выбранное направление (по ссылке, после «Сбросить» и т. п.) доводим до видимой части строки.
  function showActiveChip(smooth) {
    var row = document.querySelector('.dchips .hchips'), a = row && row.querySelector('[aria-pressed="true"]');
    if (!a || row.scrollWidth <= row.clientWidth) return;
    var l = a.offsetLeft, r = l + a.offsetWidth;
    if (l < row.scrollLeft + 24 || r > row.scrollLeft + row.clientWidth - 24) {
      row.scrollTo({ left: Math.max(0, l - 40), behavior: smooth && !(FX && FX.reduced) ? 'smooth' : 'auto' });
    }
  }

  // ---------- каталог: панель над выдачей ----------
  // «Фильтры» и «Добавить сообщество» слева, «Список / Карта» справа, а по «Фильтрам»
  // под строкой выезжает та же панель, что на главной (25.12: вместо слоя с пузырями).
  // «Добавить сообщество» прокручивает к карточке для организаторов внизу
  // страницы: многие сами до неё не долистывают.
  function distRowHTML() {
    var T = STR[state.lang];
    var add = '<button class="addbtn" data-action="to-own">' + icon('plus', 17) + esc(T.nav_add) + '</button>';
    return '<div class="cs-bar-in"><div class="filters">' + filtersBtnHTML(T) + '</div>' +
      '<div class="cs-tools">' + add + viewsHTML(T) + '</div></div>' + fpanelHTML();
  }

  // Каталог целиком: своя тёмная шапка с названием, цифрами, поиском и плитками
  // направлений (тёмно-синий тянется до самой выдачи), под ней панель фильтров
  // и выдача. На главной он идёт сразу за бренд-блоком, а по адресу #/catalog
  // открывается отдельно.
  // Каталог на главной: без второго поиска, цифр и плиток — заголовок, чипы и 6 карточек.
  function homeCatalogHTML() {
    var L = state.lang, T = STR[L];
    return '<section class="catalog is-home" id="catalog"><div class="wrap cs-body">' +
      '<div class="hc-head"><h2 class="hc-h">' + esc(T.home_list_h) + '</h2>' +
      '<a class="hc-all" href="#/map">' + esc(T.home_map) + '</a></div>' +
      '<div class="fbar" id="dist-wrap">' + barHTML(true) + '</div>' +
      '<div id="results">' + resultsHTML() + '</div></div></section>';
  }
  function catalogHTML(page) {
    var L = state.lang, T = STR[L], ALL = allClubs();
    var H = page ? 'h1' : 'h2';
    var stats = [
      [ALL.length, plural(ALL.length, L)],
      [ALL.filter(isFree).length, T.cs_free],
      [ALL.filter(function (c) { return !isOpen(c); }).length, T.cs_ok]
    ];
    return '<section class="catalog' + (page ? ' is-page' : '') + '" id="catalog">' +
      '<div class="cs-top"><div class="wrap cs-top-in" data-kids>' +
      '<' + H + ' class="cs-h"><span class="cs-word">' + esc(T.cs_word) + '</span></' + H + '>' +
      '<p class="cs-lead">' + esc(T.catalog_lead) + '</p>' +
      '<form class="hero-search cs-search" role="search" data-search>' + icon('search', 22) +
      '<label class="sr-only" for="cq">' + esc(T.search_label) + '</label>' +
      '<input id="cq" type="search" autocomplete="off" enterkeyhint="search" value="' + esc(state.q) + '" placeholder="' + esc(T.search_ph) + '">' +
      '<button class="hero-go" type="submit">' + esc(T.search_go) + '</button></form>' +
      (catLoaded ? '<ul class="cs-nums">' + stats.map(function (x) { return '<li><b data-count="' + x[0] + '">' + x[0] + '</b> ' + esc(x[1]) + '</li>'; }).join('') + '</ul>' : '') +
      '</div>' +
      '<div class="wrap"><h2 class="cats-h" id="cats-h">' + esc(T.cats_h) + '</h2>' +
      '<div class="cats" id="chips" role="group" aria-labelledby="cats-h" data-kids>' + tilesHTML() + '</div></div></div>' +
      '<div class="wrap cs-body">' +
      '<div class="cs-sent" aria-hidden="true"></div>' +
      '<div class="cs-bar" id="dist-wrap">' + distRowHTML() + '</div>' +
      '<div id="results">' + resultsHTML() + '</div></div></section>';
  }

  // Плитки направлений в бренд-блоке стоят по кругу и вращаются (motion.js → ring).
  // На компьютере кольцо справа от текста, на телефоне — под цифрами.
  // Это украшение-дубль ряда направлений в каталоге, поэтому скрыто от дикторов.
  function heroRing(L, T, cnt) {
    var list = CATS.filter(function (c) { return cnt[c.id]; }).concat(CATS.filter(function (c) { return !cnt[c.id]; }));
    // При загрузке впереди стоит «Спорт» — кольцо начинает крутиться с него.
    list.sort(function (a, b) { return (b.id === 'sport') - (a.id === 'sport'); });
    var short = T.cat_short || {};
    // Вторая плитка — жёлтые «Лагеря»: ведёт в раздел поездок.
    var camp = '<span class="ring-card camp" data-action="go-camps" style="--h:85;--sd:0.9s" title="' + esc(T.cx_tile_b) + '">' +
      '<span class="float-tile">' + icon('plane', 48) + '<b>' + esc(T.nav_camps) + '</b></span>' +
      '<span class="ring-back"></span></span>';
    return '<div class="hero-ring" data-ring aria-hidden="true"><div class="ring-stage"><div class="ring-cam"><div class="ring-spin">' +
      list.map(function (c, i) {
        return (i === 1 ? camp : '') + '<span class="ring-card" data-action="go-cat" data-id="' + c.id + '" style="--h:' + hueOf(c.id) + ';--sd:' + ((i < 1 ? i : i + 1) * 0.9).toFixed(1) + 's" title="' + esc(c[L]) + '">' +
          '<span class="float-tile">' + (cnt[c.id] ? '<span class="n">' + cnt[c.id] + '</span>' : '') + icon(c.id, 48) + '<b>' + esc(short[c.id] || c[L]) + '</b></span>' +
          '<span class="ring-back"></span></span>';
      }).join('') + '</div></div></div></div>';
  }

  function heroFoundHTML() {
    var T = STR[state.lang];
    if (!state.q.trim()) return '';
    return '<button class="hero-found" data-action="to-catalog">' + esc(T.hero_found + ' ' + filtered().length + ' — ' + T.hero_look) + icon('down', 16) + '</button>';
  }

  function homeView() {
    var L = state.lang, T = STR[L];
    // Первый экран: что это за сайт и один поиск. Плитки, цифры и вращающееся кольцо
    // убраны: они повторяли каталог (разбор дизайна 23.12). Справа на широком экране —
    // три ближайших дедлайна (heroSideHTML), на телефоне они ниже, под клубами.
    var hero = '<section class="hero hero-lite">' +
      '<div class="wrap hero-in"><div class="hero-copy">' +
      '<h1 class="hero-h">' + esc(T.hero_h1) + '</h1>' +
      '<p class="hero-lead">' + esc(T.hero_sub) + '</p>' +
      '<form class="hero-search" role="search" data-search>' + icon('search', 22) +
      '<label class="sr-only" for="q">' + esc(T.search_label) + '</label>' +
      '<input id="q" type="search" autocomplete="off" enterkeyhint="search" value="' + esc(state.q) + '" placeholder="' + esc(T.search_ph) + '">' +
      '<button class="hero-go" type="submit">' + esc(T.search_go) + '</button></form>' +
      '<div id="hero-found">' + heroFoundHTML() + '</div>' + pfHeroHTML() + '</div>' +
      '<aside class="hero-side" id="hero-side" aria-label="' + esc(T.dl_h) + '">' + heroSideHTML() + '</aside>' +
      '</div></section>';

    var helper = window.QOSYL_HELPER ? window.QOSYL_HELPER.blockHTML() : '';

    // Сначала клубы, потом подбор, дедлайны конкурсов и лагеря: за списком приходят.
    return '<div class="home">' + hero + recentHTML() + homeCatalogHTML() +
      '<div class="sec wrap">' + pfPromoHTML() + '</div>' +
      (helper ? '<div class="wrap hp-helper">' + helper + '</div>' : '') +
      '<div id="home-pulse">' + homePulseHTML() + '</div>' +
      (followLinks().length ? '<div class="sec wrap">' + followHTML('home') + '</div>' : '') +
      '<div class="sec wrap">' + ownBlock() + '</div></div>';
  }

  // Справа от поиска (только на широком экране): три ближайших дедлайна с датой-плиткой.
  // Здесь раньше крутилось кольцо направлений: оно повторяло чипы, а задние плитки
  // выглядели пустыми квадратами. Сроки меняются каждую неделю — с ними есть зачем вернуться.
  function heroSideHTML() {
    var L = state.lang, T = STR[L];
    var soon = liveContests().filter(function (x) { return !x.m.closed; }).slice(0, 3);
    if (!soon.length) return '';
    return '<div class="hs-head"><h2 class="hs-h">' + esc(T.dl_h) + '</h2><a class="hs-all" href="#/contests">' + esc(T.dl_all) + '</a></div>' +
      '<ol class="hs-list">' + soon.map(function (x) {
        var c = x.c, m = x.m, d = dayStart(m.d), t = CT_TYPES[c.type] || CT_TYPES.biz;
        var left = m.n < 0 ? T.dl_now : leftText(m.n, L);
        return '<li><a href="#/contests/' + esc(encodeURIComponent(c.id)) + '" style="--h:' + t[0] + '">' +
          '<span class="hs-date"><b>' + (d ? d.getDate() : '') + '</b><span>' + esc(d ? shortMonth(d, L) : '') + '</span></span>' +
          '<span class="hs-txt"><span class="hs-name">' + esc(tr(c.name, L)) + '</span>' +
          '<span class="hs-meta"><span' + (m.n <= 7 ? ' class="hot"' : '') + '>' + esc(left.charAt(0).toUpperCase() + left.slice(1)) + '</span> · ' +
          esc(T['ct_t_' + c.type] || '') + '</span></span></a></li>';
      }).join('') + '</ol>';
  }
  function shortMonth(d, L) {
    if (L === 'kz') return KZ_MONTHS[d.getMonth()].slice(0, 3);
    try { return d.toLocaleDateString(L === 'en' ? 'en-GB' : 'ru-RU', { month: 'short' }).replace('.', ''); } catch (e) { return ''; }
  }

  // «Недавно открывали»: карточки, которые смотрели в этом браузере. Подросток открыл
  // клуб, ушёл подумать — вернулся, и клуб в одно касание, не надо искать заново.
  function noteRecent(slug) {
    if (!slug || state.recent[0] === slug) return;
    state.recent = [slug].concat(state.recent.filter(function (s) { return s !== slug; })).slice(0, 8);
    save(RECENT_KEY, state.recent);
  }
  function recentHTML() {
    var L = state.lang, T = STR[L];
    var list = state.recent.map(function (s) { return findClub(s); }).filter(Boolean).slice(0, 6);
    if (!list.length) return '';
    return '<div class="recent wrap"><span class="recent-h">' + icon('clock', 15) + esc(T.recent_h) + '</span><div class="recent-list">' +
      list.map(function (c) {
        return '<a class="since-chip" href="#/club/' + esc(encodeURIComponent(c.slug)) + '" style="--h:' + hueOf(c.cat) + '">' + icon(c.cat, 15) + '<span>' + esc(c.name[L]) + '</span></a>';
      }).join('') + '</div></div>';
  }

  // Полоса под бренд-блоком: что появилось с прошлого визита и ближайшие дедлайны.
  // Ради неё и возвращаются: каталог меняется медленно, а сроки идут каждую неделю.
  function homePulseHTML() {
    var L = state.lang, T = STR[L];
    var newClubs = SINCE ? allClubs().filter(isNew).sort(function (a, b) { return String(b.added).localeCompare(String(a.added)); }) : [];
    var live = liveContests();
    var newCt = SINCE ? live.filter(function (x) { return isNewIso(x.c.added); }) : [];
    var soon = live.filter(function (x) { return !x.m.closed; }).slice(0, 3);
    if (!newClubs.length && !newCt.length && !soon.length) return '';
    var since = '';
    if (newClubs.length || newCt.length) {
      var chips = newClubs.slice(0, 6).map(function (c) {
        return '<a class="since-chip" href="#/club/' + esc(encodeURIComponent(c.slug)) + '" style="--h:' + hueOf(c.cat) + '">' + icon(c.cat, 15) + '<span>' + esc(c.name[L]) + '</span></a>';
      });
      if (newClubs.length > 6) chips.push('<a class="since-chip more" href="#/catalog">+' + (newClubs.length - 6) + '</a>');
      if (newCt.length) chips.push('<a class="since-chip ct" href="#/contests">' + icon('trophy', 15) + '<span>' + esc('+' + newCt.length + ' ' + ctWord(newCt.length, L)) + '</span></a>');
      since = '<div class="since"><p class="since-h">' + icon('spark', 16) + esc(T.since_h.replace('{d}', longDate(SINCE, L))) + '</p>' +
        '<div class="since-list">' + chips.join('') + '</div></div>';
    }
    var dl = soon.length ? '<div class="dl"><div class="dl-head"><h2 class="dl-h">' + esc(T.dl_h) + '</h2>' +
      '<a class="dl-all" href="#/contests">' + esc(T.dl_all) + '</a></div>' +
      '<div class="dl-list">' + soon.map(function (x) { return dlCardHTML(x, L, T); }).join('') + '</div></div>' : '';
    return '<section class="hp-strip wrap" data-reveal>' + since + dl + '</section>';
  }
  function ctWord(n, L) {
    if (!pluralRules[L]) pluralRules[L] = new Intl.PluralRules({ ru: 'ru', kz: 'kk', en: 'en' }[L]);
    var T = STR[L];
    return T['ct_w_' + pluralRules[L].select(n)] || T.ct_w_many;
  }
  // Короткая карточка дедлайна на главной: ведёт на «Конкурсы» и доезжает до своего конкурса.
  function dlCardHTML(x, L, T) {
    var c = x.c, m = x.m, t = CT_TYPES[c.type] || CT_TYPES.biz;
    var hot = m.n <= 7 ? 'hot' : m.n <= 21 ? 'warm' : 'calm';
    var left = m.n < 0 ? T.dl_now : leftText(m.n, L);
    return '<a class="dl-card" href="#/contests/' + esc(encodeURIComponent(c.id)) + '" style="--h:' + t[0] + '">' +
      '<span class="dl-top"><span class="dl-type">' + icon(t[1], 14) + esc(T['ct_t_' + c.type] || '') + '</span>' +
      (isNewIso(c.added) ? '<span class="dl-new">' + esc(T.new_badge) + '</span>' : '') + '</span>' +
      '<span class="dl-name">' + esc(tr(c.name, L)) + '</span>' +
      '<span class="dl-due due-' + hot + '"><b>' + esc(left.charAt(0).toUpperCase() + left.slice(1)) + '</b>' +
      '<span>' + esc(T['ct_k_' + m.k] + ' ' + longDate(m.d, L) + (m.to ? ' – ' + longDate(m.to, L) : '')) + '</span></span></a>';
  }

  // Сохранённые сообщества (#/saved): те же карточки, что в каталоге.
  function savedView() {
    var L = state.lang, T = STR[L], list = savedClubs();
    return '<section class="screen wrap saved-pg">' +
      '<a class="back" href="#/">' + esc(T.back) + '</a>' +
      '<div class="saved-head" data-kids><h1 class="saved-h">' + icon('bookmarkf', 28) + '<span>' + esc(T.saved_h) + '</span>' +
      (list.length ? '<span class="saved-n">' + list.length + '</span>' : '') + '</h1>' +
      '<p class="saved-p">' + esc(T.saved_p) + '</p></div>' +
      (list.length
        ? '<div class="grid" data-items>' + list.map(function (c) { return cardHTML(c, L, T); }).join('') + '</div>'
        : '<div class="empty"><span class="ic">' + icon('bookmark', 28) + '</span><h2>' + esc(T.saved_empty_h) + '</h2><p>' + esc(T.saved_empty_p) + '</p>' +
          '<div class="empty-btns"><a class="btn-solid" href="#/catalog">' + esc(T.saved_empty_b) + '</a></div></div>') +
      (followLinks().length ? '<div class="sec">' + followHTML('saved') + '</div>' : '') +
      '</section>';
  }

  // ---------- «Портфолио» (#/portfolio, 26.12.2026) ----------
  // Отдельный раздел, чтобы не мешать каталогу. Ученик отмечает класс, цель и интересы
  // и видит план: ближайшие сроки, экзамены с датами и бесплатной подготовкой,
  // волонтёрство и разговорные клубы ближе к своему району, конкурсы по интересам,
  // свои достижения и готовый запрос для ИИ. Анкета хранится только в этом браузере.
  // Даты экзаменов и программ — в portfolio.json (обновлять вручную по официальным сайтам).
  var PF_KEY = 'qosyl.pf';
  var PF = null, pfLoading = null, pfData = null;
  var PF_GRADES = [7, 8, 9, 10, 11];
  var PF_GOALS = ['kz', 'abroad', 'both'];
  // Интерес (направление каталога) → типы конкурсов (CT_TYPES).
  var PF_CT = { it: ['it', 'olymp'], eng: ['sci', 'it'], stem: ['sci', 'olymp'], debate: ['mun'], lang: ['program', 'mun'], sport: [], art: ['social'], media: ['social'], vol: ['social'], biz: ['biz'] };
  function pfGet() {
    if (pfData) return pfData;
    var p = load(PF_KEY, null);
    if (!p || typeof p !== 'object') p = {};
    pfData = {
      g: PF_GRADES.indexOf(+p.g) !== -1 ? +p.g : 0,
      goal: PF_GOALS.indexOf(p.goal) !== -1 ? p.goal : '',
      i: Array.isArray(p.i) ? p.i.filter(function (x) { return PF_CT[x]; }) : [],
      d: typeof p.d === 'string' ? p.d : '',
      a: Array.isArray(p.a) ? p.a.filter(function (x) { return x && typeof x.t === 'string' && x.t.trim(); }).slice(0, 60) : []
    };
    return pfData;
  }
  function pfSave() { save(PF_KEY, pfGet()); }
  function loadPF() {
    if (pfLoading) return pfLoading;
    pfLoading = fetch('portfolio.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (d) { PF = d && Array.isArray(d.exams) ? d : { exams: [], programs: [] }; });
    return pfLoading;
  }
  // Ближайшая сессия экзамена: сначала та, на которую ещё можно записаться, потом та, что ещё не прошла.
  function pfSession(x) {
    var ss = x.sessions || [], i;
    for (i = 0; i < ss.length; i++) if (ss[i].reg && daysTo(ss[i].reg) >= 0) return { s: ss[i], k: 'reg', d: ss[i].reg };
    for (i = 0; i < ss.length; i++) if (daysTo(ss[i].to || ss[i].d) >= 0) return { s: ss[i], k: 'event', d: ss[i].d };
    return null;
  }
  function pfExams(p) { return PF ? PF.exams.filter(function (x) { return (x.goal || []).indexOf(p.goal) !== -1; }) : []; }
  function pfTip(x, p) { var t = x.tip || {}; return t[p.g >= 11 ? '11' : p.g === 10 ? '10' : 'low']; }
  // Возраст по классу: в 7 классе обычно 13 лет, в 11 — 17. Берём и год постарше: день рождения мог пройти.
  function pfFits(c, p) {
    if (!p.g) return true;
    var r = ageRange(c.age), a = p.g + 6;
    return !r || (a >= r.min && a <= r.max) || (a + 1 >= r.min && a + 1 <= r.max);
  }
  // Сначала — те, для кого это главное направление (tier), внутри — ближе к центру
  // выбранного района. Онлайн-сообщества — после тех, что рядом.
  function pfNear(list, p, tier) {
    var dc = null;
    DISTRICTS.forEach(function (d) { if (d.id === p.d) dc = d; });
    return list.map(function (c, i) {
      var k = !dc ? 0 : ptsOf(c).length ? kmFrom(dc.lat, dc.lng, c) : distsOf(c).indexOf(p.d) !== -1 ? 0 : c.format === 'online' ? 12 : 99;
      return { c: c, i: i, t: tier(c), k: k };
    }).filter(function (x) { return x.t !== -1; })
      .sort(function (a, b) { return a.t - b.t || a.k - b.k || a.i - b.i; }).map(function (x) { return x.c; });
  }
  // Платные курсы (подготовка к экзаменам и т. п.) — только в каталоге, в «Портфолио»
  // их нет (Дамир 29.12.2026). Такой карточке ставим pf: false.
  function pfPool(p) { return allClubs().filter(function (c) { return c.pf !== false && pfFits(c, p); }); }
  function pfVol(p) {
    return pfNear(pfPool(p), p, function (c) {
      var k = VOL_FIRST.indexOf(c.slug);
      return k !== -1 ? k : c.cat === 'vol' ? 3 : inCat(c, 'vol') ? 4 : -1;
    });
  }
  // Разговорные клубы: сначала прямо так названные (American Corner), потом языковые
  // и дебатные клубы, потом дворцы школьников, где языки — одно из многих направлений.
  var PF_SPEAK = /speaking|discussion club|разговорн|сөйлесу клуб/i;
  function pfSpeak(p) {
    return pfNear(pfPool(p), p, function (c) {
      return PF_SPEAK.test((c.kw || '') + ' ' + c.name.ru + ' ' + ((c.about && c.about.ru) || '')) ? 0 : c.cat === 'lang' || c.cat === 'debate' ? 1 : inCat(c, 'lang') || inCat(c, 'debate') ? 2 : -1;
    });
  }
  function pfContests(p) {
    var types = {};
    p.i.forEach(function (k) { (PF_CT[k] || []).forEach(function (t) { types[t] = 1; }); });
    var open = liveContests().filter(function (x) { return !x.m.closed; });
    return p.i.length ? open.filter(function (x) { return types[x.c.type]; }) : open;
  }
  function pfRange(s, L) { return longDate(s.d, L) + (s.to ? ' – ' + longDate(s.to, L) : ''); }

  // Страница в стиле «Конкурсов»: тёмно-синий фон с живыми точками, крупное слово
  // и цифры. Анкета — белая карточка; выбранные кнопки заливаются тёмно-синим.
  function pfView() {
    var T = STR[state.lang];
    var again = function () { if (route().screen === 'portfolio') pfRepaint(); };
    if (!PF) loadPF().then(again);
    if (!CONTESTS) loadContests().then(again);
    if (!CAMPS) loadCamps().then(again);
    return '<div class="ct pf">' +
      '<div class="ct-bg" aria-hidden="true"><div class="ct-bg-in" data-dots></div></div>' +
      '<section class="ct-top wrap" data-kids>' +
      '<p class="hero-kicker"><span class="pulse"></span>' + esc(T.pf_kick) + '</p>' +
      '<h1 class="ct-h' + (T.pf_h.length > 8 ? ' long' : '') + '"><span class="ct-word">' + esc(T.pf_h) + '</span></h1>' +
      '<p class="ct-lead">' + esc(T.pf_p) + '</p>' +
      '<ul class="cs-stats ct-stats" id="pf-stats">' + pfStatsHTML() + '</ul>' +
      '</section>' +
      '<div class="wrap ct-body pf-body">' +
      '<div class="pf-form" id="pf-form" data-reveal>' + pfFormHTML() + '</div>' +
      '<div id="pf-plan">' + pfPlanHTML() + '</div>' +
      '<section class="pf-duo" data-reveal>' +
      '<div class="pf-ach" id="pf-ach">' + pfAchHTML() + '</div>' +
      '<p class="pf-to-ai"><span>' + icon('down', 16) + esc(T.pf_to_ai) + '</span></p>' +
      '<div class="pf-ai" id="pf-ai">' + pfAiHTML() + '</div>' +
      '</section>' +
      '</div></div>';
  }
  // Цифры под заголовком считаются по анкете: что подходит именно тебе.
  function pfStatsHTML() {
    var T = STR[state.lang], p = pfGet();
    var st = [
      [CONTESTS ? pfContests(p).length : '—', p.i.length ? T.pf_st_ct_i : T.pf_st_ct],
      [pfVol(p).length, T.pf_st_vol],
      [CAMPS && PF ? pfCamps(p).length + pfProgs(p).length : '—', T.pf_st_abroad]
    ];
    return st.map(function (x) { return '<li><b>' + x[0] + '</b><span>' + esc(x[1]) + '</span></li>'; }).join('');
  }
  // Наши летние программы (camps.json): по возрасту, если он указан.
  function pfCamps(p) {
    return campList().filter(function (c) {
      var r = ageRange(c.age), a = p.g + 6;
      return !p.g || !r || (a >= r.min && a <= r.max) || (a + 1 >= r.min && a + 1 <= r.max);
    });
  }
  function pfProgs(p) {
    return PF && PF.programs ? PF.programs.filter(function (x) { return !p.g || (x.grades || []).indexOf(p.g) !== -1; }) : [];
  }

  function pfFormHTML() {
    var L = state.lang, T = STR[L], p = pfGet();
    function chip(act, id, label, on, h) {
      return '<button type="button" class="pf-chip" data-action="' + act + '" data-id="' + esc(id) + '" aria-pressed="' + on + '"' +
        (h != null ? ' style="--h:' + h + '"' : '') + '>' + label + '</button>';
    }
    function q(id, label, body) {
      return '<div class="pf-q"><p class="pf-ql" id="pf-ql-' + id + '">' + esc(label) + '</p><div class="pf-chips" role="group" aria-labelledby="pf-ql-' + id + '">' + body + '</div></div>';
    }
    return q('g', T.pf_q_grade, PF_GRADES.map(function (g) { return chip('pf-grade', g, esc(T.pf_grade_n.replace('{n}', g)), p.g === g); }).join('')) +
      q('goal', T.pf_q_goal, PF_GOALS.map(function (k) { return chip('pf-goal', k, esc(T['pf_goal_' + k]), p.goal === k); }).join('')) +
      q('i', T.pf_q_int, CATS.map(function (c) { return chip('pf-int', c.id, icon(c.id, 16) + esc(catLabel(c.id, L)), p.i.indexOf(c.id) !== -1, hueOf(c.id)); }).join('')) +
      '<div class="pf-q"><label class="pf-ql" for="pf-dist">' + esc(T.pf_q_dist) + '</label>' +
      '<select id="pf-dist" class="pf-sel" data-pf-dist><option value="">' + esc(T.pf_dist_any) + '</option>' +
      DISTRICTS.map(function (d) { return '<option value="' + esc(d.id) + '"' + (p.d === d.id ? ' selected' : '') + '>' + esc(d[L]) + '</option>'; }).join('') +
      '</select></div>' +
      '<p class="pf-priv">' + icon('shield', 15) + esc(T.pf_priv) + '</p>';
  }
  function pfSyncForm() {
    var p = pfGet();
    Array.prototype.forEach.call(document.querySelectorAll('#pf-form [data-action]'), function (b) {
      var k = b.getAttribute('data-action'), id = b.getAttribute('data-id');
      b.setAttribute('aria-pressed', String(k === 'pf-grade' ? p.g === +id : k === 'pf-goal' ? p.goal === id : p.i.indexOf(id) !== -1));
    });
  }
  function pfHead(ic, h, sub) {
    return '<div class="pf-sec-head"><h2 class="pf-sec-h">' + icon(ic, 22) + '<span>' + esc(h) + '</span></h2>' + (sub ? '<p class="pf-sec-p">' + esc(sub) + '</p>' : '') + '</div>';
  }
  function pfPlanHTML() {
    var L = state.lang, T = STR[L], p = pfGet();
    if (!p.g || !p.goal) return '<p class="pf-wait">' + icon('spark', 20) + '<span>' + esc(T.pf_start) + '</span></p>';
    if (!PF) return '<p class="pf-wait" role="status">' + esc(T.pf_loading) + '</p>';
    return pfClubsHTML('vol', T.pf_vol_h, T.pf_vol_p, pfVol(p), 'vol', p, L, T) +
      pfContestsHTML(p, L, T) + pfCampsHTML(p, L, T) + pfProgramsHTML(p, L, T) +
      pfClubsHTML('talk', T.pf_speak_h, T.pf_speak_p, pfSpeak(p), 'lang', p, L, T) +
      pfExamsHTML(p, L, T);
  }
  function pfLinks(list, L) {
    var ls = (list || []).filter(function (x) { return safeUrl(x.u); });
    return ls.length ? '<div class="pf-links">' + ls.map(function (x) {
      return '<a href="' + esc(x.u) + '" target="_blank" rel="noopener">' + esc(tr(x.n, L)) + icon('arrow', 15) + '</a>';
    }).join('') + '</div>' : '';
  }
  function pfExamsHTML(p, L, T) {
    var xs = pfExams(p);
    if (!xs.length) return '';
    return '<section class="pf-sec" data-reveal>' + pfHead('cal', T.pf_exams_h, T.pf_exams_p) + '<div class="pf-cards">' + xs.map(function (x) {
      var ss = (x.sessions || []).filter(function (s) { return daysTo(s.to || s.d) >= 0; });
      var tip = pfTip(x, p);
      return '<article class="pf-card">' +
        '<h3>' + esc(x.name) + '</h3><p>' + esc(tr(x.what, L)) + '</p>' +
        (tip ? '<p class="pf-tip">' + icon('spark', 17) + '<span>' + esc(tr(tip, L)) + '</span></p>' : '') +
        (ss.length ? '<ul class="pf-dl">' + ss.map(function (s) {
          var reg = s.reg ? (daysTo(s.reg) >= 0 ? T.pf_reg_until.replace('{d}', longDate(s.reg, L)) : T.pf_reg_closed) : '';
          return '<li>' + (s.n ? '<b>' + esc(tr(s.n, L)) + '</b> · ' : '') + esc(T.pf_test + ' ' + pfRange(s, L)) + (reg ? ' · <span>' + esc(reg) + '</span>' : '') + '</li>';
        }).join('') + '</ul>' : '') +
        (x.later ? '<p class="pf-later">' + esc(tr(x.later, L)) + '</p>' : '') +
        pfLinks(x.links, L) + '</article>';
    }).join('') + '</div></section>';
  }
  function pfClubsHTML(ic, h, sub, list, cat, p, L, T) {
    var near = cat === 'vol' && list.length ? ' ' + (p.d ? T.pf_vol_near : T.pf_vol_first) : p.d && list.length ? ' ' + T.pf_near : '';
    return '<section class="pf-sec" data-reveal>' + pfHead(ic, h, sub + near) +
      (list.length ? '<div class="grid pf-grid">' + list.slice(0, 3).map(function (c) { return cardHTML(c, L, T); }).join('') + '</div>' +
        (list.length > 3 ? '<button class="pf-more" type="button" data-action="go-cat" data-id="' + cat + '">' + esc(T.pf_all) + icon('arrow', 16) + '</button>' : '')
        : '<p class="pf-wait">' + esc(T.pf_none_age) + '</p>') + '</section>';
  }
  function pfContestsHTML(p, L, T) {
    if (!CONTESTS) return '';
    var list = pfContests(p).slice(0, 3);
    return '<section class="pf-sec" data-reveal>' + pfHead('trophy', T.pf_ct_h, p.i.length ? T.pf_ct_p : T.pf_ct_pick) +
      (list.length ? '<div class="ct-grid">' + list.map(function (x) { return ctCardHTML(x, L, T); }).join('') + '</div>'
        : '<p class="pf-wait">' + esc(T.pf_ct_none) + '</p>') +
      '<a class="pf-more" href="#/contests">' + esc(T.pf_ct_all) + icon('arrow', 16) + '</a></section>';
  }
  // Наши летние языковые программы — первыми среди поездок. Карточки те же, что
  // в «Лагерях 2027», с пометкой «Реклама».
  function pfCampsHTML(p, L, T) {
    var xs = pfCamps(p);
    if (!xs.length) return '';
    return '<section class="pf-sec pf-camps" data-reveal>' + pfHead('plane', T.pf_camps_h, T.pf_camps_p) +
      '<div class="pf-cx">' + xs.map(function (c) { return campCardHTML(c, L, T); }).join('') + '</div>' +
      '<a class="pf-more" href="#/camps">' + esc(T.pf_camps_all) + icon('arrow', 16) + '</a></section>';
  }

  function pfProgramsHTML(p, L, T) {
    var xs = pfProgs(p);
    if (!xs.length) return '';
    return '<section class="pf-sec" data-reveal>' + pfHead('globe', T.pf_prog_h, T.pf_prog_p) + '<div class="pf-cards">' + xs.map(function (x) {
      return '<article class="pf-card"><h3>' + esc(tr(x.name, L)) + '</h3><p>' + esc(tr(x.what, L)) + '</p>' +
        (x.status ? '<p class="pf-status">' + icon('cal', 17) + '<span>' + esc(tr(x.status, L)) + '</span></p>' : '') +
        (x.need ? '<p>' + esc(tr(x.need, L)) + '</p>' : '') + pfLinks(x.links, L) + '</article>';
    }).join('') + '</div></section>';
  }

  function pfAchHTML() {
    var L = state.lang, T = STR[L], p = pfGet(), y = new Date().getFullYear(), years = [];
    for (var k = 0; k < 6; k++) years.push(y - k);
    return '<div class="pf-sec-head pf-nhead"><span class="pf-n" aria-hidden="true">1</span><div><h2 class="pf-sec-h">' + esc(T.pf_ach_h) + '</h2><p class="pf-sec-p">' + esc(T.pf_ach_p) + '</p></div></div>' +
      '<form class="pf-add" data-pf-ach autocomplete="off">' +
      '<label class="sr-only" for="pf-ach-t">' + esc(T.pf_ach_lbl) + '</label>' +
      '<input id="pf-ach-t" name="t" maxlength="140" required placeholder="' + esc(T.pf_ach_ph) + '">' +
      '<label class="sr-only" for="pf-ach-y">' + esc(T.pf_ach_year) + '</label>' +
      '<select id="pf-ach-y" name="y" class="pf-sel">' + years.map(function (n) { return '<option>' + n + '</option>'; }).join('') + '</select>' +
      '<button class="btn-solid" type="submit">' + icon('plus', 17) + esc(T.pf_ach_add) + '</button></form>' +
      (p.a.length
        ? '<ul class="pf-ach-list">' + p.a.map(function (a, i) {
            return '<li><b>' + esc(a.y || '') + '</b><span>' + esc(a.t) + '</span>' +
              '<button type="button" class="pf-del" data-action="pf-ach-del" data-id="' + i + '" aria-label="' + esc(T.pf_ach_del + ': ' + a.t) + '" title="' + esc(T.pf_ach_del) + '">×</button></li>';
          }).join('') + '</ul>' +
          '<button type="button" class="pf-more" data-action="pf-ach-copy">' + icon('copy', 16) + esc(T.pf_ach_copy) + '</button>'
        : '<p class="pf-wait">' + esc(T.pf_ach_empty) + '</p>');
  }
  function pfAchText(p, L) {
    return p.a.map(function (a) { return (a.y ? a.y + ' — ' : '') + a.t; }).join('\n');
  }
  function pfPrompt(L) {
    var T = STR[L], p = pfGet();
    var ints = p.i.map(function (id) { return catLabel(id, L); }).join(', ');
    return T.pf_ai_tpl
      .replace('{g}', p.g ? String(p.g) : T.pf_ai_g0)
      .replace('{goal}', p.goal ? T['pf_ai_goal_' + p.goal] : T.pf_ai_goal_both)
      .replace('{ints}', ints || T.pf_ai_none)
      .replace('{ach}', p.a.length ? '\n' + pfAchText(p, L) : T.pf_ai_none);
  }
  function pfInHTML() {
    var L = state.lang, T = STR[L], p = pfGet();
    var it = [
      '<li>' + esc(p.g ? T.pf_grade_n.replace('{n}', p.g) : T.pf_in_nog) + '</li>',
      p.goal ? '<li>' + esc(T['pf_goal_' + p.goal]) + '</li>' : '',
      '<li>' + esc(T.pf_in_int.replace('{n}', p.i.length)) + '</li>',
      '<li class="pf-in-ach' + (p.a.length ? '' : ' none') + '" data-pf-ach-count>' + icon('check', 15) + esc(p.a.length ? T.pf_in_ach.replace('{n}', p.a.length) : T.pf_in_ach0) + '</li>'
    ];
    return '<div class="pf-in"><b>' + esc(T.pf_in_h) + '</b><ul>' + it.join('') + '</ul></div>';
  }
  function pfAiHTML() {
    var T = STR[state.lang];
    return '<div class="pf-ai-txt"><div class="pf-nhead"><span class="pf-n" aria-hidden="true">2</span><h2>' + esc(T.pf_ai_h) + '</h2></div><p>' + esc(T.pf_ai_p) + '</p>' +
      pfInHTML() +
      '<p class="pf-ai-warn">' + icon('shield', 17) + '<span>' + esc(T.pf_ai_warn) + '</span></p></div>' +
      '<div class="pf-ai-act"><button type="button" class="own-btn" data-action="pf-ai">' + icon('copy', 20) + esc(T.pf_ai_b) + '</button>' +
      '<details class="pf-ai-see"><summary>' + esc(T.pf_ai_show) + '</summary><pre>' + esc(pfPrompt(state.lang)) + '</pre></details></div>';
  }
  function pfRepaint(what) {
    if (route().screen !== 'portfolio') return;
    var pl = document.getElementById('pf-plan'), ach = document.getElementById('pf-ach'), ai = document.getElementById('pf-ai');
    var st = document.getElementById('pf-stats');
    if (st) st.innerHTML = pfStatsHTML();
    if (what !== 'ach' && pl) {
      pl.innerHTML = pfPlanHTML(); reveal(pl, true); fitLogos(pl);
      // План собирается заново: разделы мягко проявляются по очереди, а не вспыхивают.
      pl.classList.remove('swap'); void pl.offsetWidth; pl.classList.add('swap');
      mountCamps(document.getElementById('app'));
    }
    if (what === 'ach' && ach) ach.innerHTML = pfAchHTML();
    if (ai) {
      var pre = ai.querySelector('.pf-ai-see pre');
      if (pre) pre.textContent = pfPrompt(state.lang);
      var inl = ai.querySelector('.pf-in');
      if (inl) {
        inl.outerHTML = pfInHTML();
        // Достижение добавили или удалили — счётчик в запросе для ИИ коротко подсвечивается.
        var cnt = what === 'ach' && ai.querySelector('[data-pf-ach-count]');
        if (cnt) cnt.classList.add('bump');
      }
    }
  }
  // «Портфолио» на главной. Дамир 27.12: «порфолио не понятно и не видно на главном сайте».
  // Поэтому вход стоит на первом экране, под поиском, а сразу после каталога —
  // три шага, что там происходит.
  function pfHeroHTML() {
    var T = STR[state.lang];
    return '<a class="pf-hero" href="#/portfolio" data-ev="home/pf-hero">' +
      '<span class="pf-hero-ic">' + icon('pf', 22) + '</span>' +
      '<span class="pf-hero-t"><b><i>' + esc(T.pf_hero_new) + '</i>' + esc(T.pf_hero_h) + '</b><span>' + esc(T.pf_hero_p) + '</span></span>' +
      '<span class="pf-hero-go"><span>' + esc(T.pf_promo_b) + '</span>' + icon('arrow', 16) + '</span></a>';
  }
  function pfPromoHTML() {
    var T = STR[state.lang];
    var step = function (n) {
      return '<li><span class="pf-how-n" aria-hidden="true">' + n + '</span><b>' + esc(T['pf_how_' + n + 'h']) + '</b><span>' + esc(T['pf_how_' + n + 'p']) + '</span></li>';
    };
    return '<section class="pf-how" data-reveal>' +
      '<p class="hero-kicker"><span class="pulse"></span>' + esc(T.pf_kick) + '</p>' +
      '<h2 class="pf-how-h">' + esc(T.pf_how_h) + '</h2>' +
      '<ol class="pf-how-steps">' + step(1) + step(2) + step(3) + '</ol>' +
      '<div class="pf-how-foot"><a class="pf-how-go" href="#/portfolio" data-ev="home/pf-how">' + esc(T.pf_promo_b) + icon('arrow', 16) + '</a>' +
      '<span class="pf-how-priv">' + icon('shield', 15) + esc(T.pf_how_priv) + '</span></div></section>';
  }

  // Каталог отдельной страницей (#/catalog): та же выдача, что на главной,
  // но без бренд-блока — открыл и сразу выбираешь.
  function catalogView() {
    return '<div class="home is-catalog">' + catalogHTML(true) + '<div class="sec wrap">' + ownBlock() + '</div></div>';
  }

  // Призыв для организаторов: ведёт на форму прямо на сайте.
  function ownBlock() {
    var T = STR[state.lang];
    return '<section class="own own-lite" id="own" data-reveal>' +
      '<div class="own-txt"><h2>' + esc(T.own_h) + '</h2><p>' + esc(T.own_p) + '</p></div>' +
      '<a class="own-btn" href="#/join">' + icon('plus', 20) + esc(T.own_b) + '</a></section>';
  }

  function aboutParas(text) {
    return String(text || '').split(/\n+/).map(function (p) { return p.trim(); }).filter(Boolean)
      .map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
  }
  // То же для страницы сообщества: первый абзац — вводный (крупнее), подряд идущие
  // строки «— …» собираются в список с метками цвета направления.
  function aboutRich(text) {
    var lines = String(text || '').split(/\n+/).map(function (p) { return p.trim(); }).filter(Boolean);
    var out = '', list = [], first = true;
    var flush = function () { if (list.length) { out += '<ul class="cp-list">' + list.join('') + '</ul>'; list = []; } };
    lines.forEach(function (p) {
      var m = p.match(/^[—–\-•·]\s*(.+)$/);
      if (m) { list.push('<li>' + esc(m[1].replace(/[;,.]$/, '')) + '</li>'); return; }
      flush();
      out += '<p' + (first ? ' class="lead"' : '') + '>' + esc(p) + '</p>';
      first = false;
    });
    flush();
    return out;
  }

  function clubView(id) {
    var L = state.lang, T = STR[L];
    var c = findClub(id);
    if (!c) {
      return '<section class="screen tight wrap"><a class="back" href="#/">' + esc(T.back) + '</a>' +
        '<div class="empty"><span class="ic">' + icon('search', 28) + '</span><h2>' + esc(T.not_found_h) + '</h2><p>' + esc(T.not_found_p) + '</p>' +
        '<div class="empty-btns"><a class="btn-outline" href="#/">' + esc(T.empty_cta) + '</a></div></div></section>';
    }
    noteRecent(c.slug);
    var h = hueOf(c.cat);
    var photo = photoSrc(c.photo);
    var tel = digits(c.tel);
    var geo = hasCoords(c);
    var url = shareUrl(c);
    var reported = state.reported.indexOf(c.id) !== -1;
    var media = mediaList(c.media);
    var slug = esc(encodeURIComponent(c.slug));
    var ALL = allClubs();
    var similar = ALL.filter(function (s) { return inCat(s, c.cat) && s.id !== c.id; })
      .concat(ALL.filter(function (s) { return s.cat !== c.cat && s.beginner && s.id !== c.id; }))
      .slice(0, 3);

    // Цена и возраст — главное, их показываем крупными плитками первыми.
    var facts = [['tenge', T.f_cost, c.cost[L], 'key' + (isFree(c) ? ' free' : '')], ['user', T.f_age, c.age, 'key'], ['clock', T.f_sched, c.sched[L]],
      ['globe', T.f_format, FORMATS[c.format] ? T['fmt_' + c.format] : ''], ['pin', T.f_addr, c.addr[L]]];
    if (distsOf(c).length) facts.push(['map', distsOf(c).length > 1 ? T.f_dists : T.f_dist, distText(c, L)]);
    facts.push(['talk', T.f_langs, c.langs[L]]);
    facts = facts.filter(function (f) { return f[2] && f[2] !== '—' && !/^нет$/i.test(String(f[2]).trim()); });

    // Фото от организаторов бывают любых пропорций и часто это логотип: показываем
    // картинку целиком, а пустые поля заполняем её же размытой копией.
    // fit: "cover" — обложку-логотип с запасом полей растягиваем на всю ширину без
    // размытой подложки: тёмный логотип на белом размывался бы в серые полосы.
    var cover = '<div class="cp-cover" data-reveal>' + (photo
      ? (c.fit === 'cover'
        ? '<img class="cp-img fill" src="' + esc(photo) + '" alt="' + esc(c.name[L]) + '">'
        : '<img class="cp-bg" src="' + esc(photo) + '" alt="" aria-hidden="true"><img class="cp-img" src="' + esc(photo) + '" alt="' + esc(c.name[L]) + '">')
      : coverArt(c)) +
      // «Сохранить» — круглая закладка в правом нижнем углу обложки (как в Instagram);
      // список сохранённого открывается значком в шапке.
      '<button class="cp-save" type="button" data-action="fav" data-id="' + esc(c.slug) + '" aria-pressed="' + isSaved(c) + '"' + favAttrs(isSaved(c), T) + '>' + favInner(isSaved(c)) + '</button>' +
      '</div>';

    var head = '<header class="cp-head"><span class="cp-cat">' + icon(c.cat, 18) + esc(catLabel(c.cat, L)) + '</span>' +
      '<h1 class="cp-title">' + esc(c.name[L]) + '</h1>' +
      (c.tag[L] ? '<p class="cp-tag">' + esc(c.tag[L]) + '</p>' : '') +
      '<div class="cp-badges">' +
      recBadge(c, T) +
      (c.featured ? '<span class="m best">' + STAR + esc(T.featured) + '</span>' : '') + marksHTML(c, T) +
      (isFree(c) ? '<span class="m free">' + esc(T.f_free) + '</span>' : '') +
      (c.beginner ? '<span class="m beg">' + esc(T.beginner) + '</span>' : '') +
      (c.verified ? '<span class="m ok">' + icon('check', 13) + esc(T.verified) + '</span>'
        : isOpen(c) ? '<span class="m src">' + esc(T.open_badge) + '</span>' : '') +
      (isNew(c) ? '<span class="m new">' + icon('spark', 13) + esc(T.new_badge) + '</span>' : '') +
      '</div>' +
      '</header>';

    // Все направления центра — кнопками: нажал и попал в каталог этой секции.
    var dirs = alsoOf(c).length ? '<div class="cp-dirs"><h2 class="sr-only">' + esc(T.also_h) + '</h2>' + [c.cat].concat(alsoOf(c)).map(function (id) {
      return '<button class="dir" data-action="go-cat" data-id="' + id + '" style="--h:' + hueOf(id) + '">' + icon(id, 16) + esc(catLabel(id, L)) + '</button>';
    }).join('') + '</div>' : '';

    var factsHTML = facts.length ? '<dl class="cp-facts">' + facts.map(function (f) {
      return '<div class="cp-fact' + (f[3] ? ' ' + f[3] + (String(f[2]).length > 22 ? ' long' : '') : '') + '"><span class="ic">' + icon(f[0], 20) + '</span><div><dt>' + esc(f[1]) + '</dt><dd>' + esc(f[2]) + '</dd></div></div>';
    }).join('') + '</dl>' : '';

    var about = c.about[L] ? '<section class="cp-sec cp-about-sec"><h2>' + esc(T.about_h2) + '</h2><div class="cp-about">' + aboutRich(c.about[L]) + '</div></section>' : '';

    var mediaSec = '<section class="cp-sec cp-media-sec"><h2>' + esc(T.media_h) + '</h2>' +
      (media.length
        ? '<div class="media" id="media">' + media.map(function (m, i) { return mediaTileHTML(m, i, T); }).join('') + '</div>' +
          (media.some(function (m) { return m.kind !== 'img'; }) ? '<p class="media-note">' + esc(T.media_note) + '</p>' : '')
        : '<div class="media-empty"><span class="ic">' + icon('ig', 24) + '</span><b>' + esc(T.media_empty_h) + '</b>' +
          '<p>' + esc(T.media_empty_p) + ' <a href="#/join/' + slug + '">' + esc(T.media_empty_b) + ' →</a></p></div>') +
      '</section>';

    // Точки на карте нет, но адрес есть — даём поиск по адресу в 2ГИС, Яндекс Картах и Google.
    var findQ = encodeURIComponent(c.name.ru + ', ' + (shortAddr(c, 'ru') || '') + ', Астана');
    // Адрес — просто «Астана»: искать его на карте бессмысленно, раздел не показываем.
    var cityOnly = /^(астана|astana)$/i.test(String(c.addr[L] || '').trim());
    var mapSec = !geo && !cityOnly && shortAddr(c, L) && !/онлайн|online/i.test(c.addr[L]) ? '<section class="cp-sec cp-map-sec"><h2>' + esc(T.where_h) + '</h2>' +
      '<div class="maplinks"><a class="maplink" href="https://2gis.kz/astana/search/' + findQ + '" target="_blank" rel="noopener" data-track="2gis">' + icon('map', 18) + esc(T.twogis_find) + '</a>' +
      '<a class="maplink" href="https://yandex.kz/maps/?text=' + findQ + '" target="_blank" rel="noopener" data-track="yandex">' + icon('locate', 18) + esc(T.ymaps) + '</a>' +
      '<a class="maplink" href="https://www.google.com/maps/search/?api=1&amp;query=' + findQ + '" target="_blank" rel="noopener" data-track="gmaps">' + icon('pin', 18) + esc(T.gmaps) + '</a></div></section>' : '';
    if (geo) mapSec = '<section class="cp-sec cp-map-sec"><h2>' + esc(T.where_h) + '</h2><div class="mini-map" id="mini-map"></div>' +
      '<div class="maplinks"><a class="maplink" href="https://2gis.kz/astana/geo/' + c.lng + ',' + c.lat + '" target="_blank" rel="noopener" data-track="2gis">' + icon('map', 18) + esc(T.twogis) + '</a>' +
      '<a class="maplink" href="https://yandex.kz/maps/?pt=' + c.lng + ',' + c.lat + '&amp;z=17&amp;l=map" target="_blank" rel="noopener" data-track="yandex">' + icon('locate', 18) + esc(T.ymaps) + '</a>' +
      '<a class="maplink" href="https://www.google.com/maps/search/?api=1&amp;query=' + c.lat + ',' + c.lng + '" target="_blank" rel="noopener" data-track="gmaps">' + icon('pin', 18) + esc(T.gmaps) + '</a></div></section>';

    var hasContact = tel || c.ig || c.tg;
    var web = safeUrl(c.web);
    var cta = c.cta ? safeUrl(c.cta.url) : '';
    // Карточка из открытых данных: телефонов в ней нет, только ссылка на сайт
    // организации и честная пометка, откуда взяты сведения.
    var openNote = isOpen(c) ? '<div class="open-note"><h2>' + icon('shield', 18) + esc(T.open_note_h) + '</h2><p>' + esc(T.open_note_p) + '</p>' +
      (Array.isArray(c.src) && c.src.length ? '<p class="src-h">' + esc(T.src_h) + '</p><ul class="src-list">' + c.src.filter(function (x) { return x && safeUrl(x.u); }).map(function (x) {
        return '<li><a href="' + esc(x.u) + '" target="_blank" rel="noopener nofollow">' + esc(x.n || x.u.replace(/^https?:\/\//, '').split('/')[0]) + ' ↗</a></li>';
      }).join('') + '</ul>' : '') +
      '<a class="btn-solid claim" href="#/join/' + slug + '">' + icon('check', 18) + esc(T.claim_b) + '</a>' +
      '<button class="linkish" data-action="remove-req" data-id="' + esc(c.id) + '">' + esc(T.remove_b) + '</button></div>' : '';
    var join = isOpen(c) && !hasContact
      ? '<div class="join-card"><h2>' + esc(T.how_h) + '</h2>' +
        (web ? '<a class="btn-web" href="' + esc(web) + '" target="_blank" rel="noopener" data-track="website">' + icon('globe', 20) + esc(T.web_link) + '</a>' : '') +
        '<p class="join-note">' + esc(T.open_contact) + '</p>' +
        (c.beginner ? '<p class="join-note">' + icon('spark', 18) + esc(T.beg_note) + '</p>' : '') + '</div>'
      : '<div class="join-card"><h2>' + esc(T.join_h) + '</h2>' + recLineHTML(c, L, T) +
      // Своя главная кнопка (поле cta: {url, label}) — для платформ и сайтов без WhatsApp.
      (cta ? '<a class="btn-cta" data-track="website" href="' + esc(cta) + '" target="_blank" rel="noopener">' + icon('search', 21) + esc(tr(c.cta.label, L) || T.web_link) + '</a>' : '') +
      (tel ? '<a class="btn-wa" data-track="whatsapp" href="https://wa.me/' + tel + '?text=' + encodeURIComponent(clubGreet(c, L)) + '" target="_blank" rel="noopener">' + icon('wa', 22) + 'WhatsApp <small>· ' + esc(T.write) + '</small></a>' : '') +
      (hasContact
        ? '<div class="chat"><p class="chat-lbl">' + esc(T.bubble_lbl) + '</p>' +
          '<div class="bubble"><span id="greet-text">' + esc(clubGreet(c, L)) + '</span><time aria-hidden="true">✓✓</time></div>' +
          '<button class="chat-copy" data-action="copy-greet">' + icon('copy', 16) + esc(T.greet_copy) + '</button></div>'
        : '<p class="join-note">' + esc(T.no_contact) + '</p>') +
      ((c.ig || c.tg || web) ? '<div class="soc">' +
        (c.ig ? '<a data-track="instagram" href="https://instagram.com/' + esc(encodeURIComponent(c.ig)) + '" target="_blank" rel="noopener">' + icon('ig', 19) + 'Instagram</a>' : '') +
        (c.tg ? '<a data-track="telegram" href="https://t.me/' + esc(encodeURIComponent(c.tg)) + '" target="_blank" rel="noopener">' + icon('tg', 19) + 'Telegram</a>' : '') +
        (web ? '<a data-track="website" href="' + esc(web) + '" target="_blank" rel="noopener">' + icon('globe', 19) + esc(T.web_short) + '</a>' : '') +
        '</div>' : '') +
      (tel ? '<a class="tel" data-track="phone" href="tel:+' + tel + '">' + esc(c.tel) + '</a>' : '') +
      (c.beginner ? '<p class="join-note">' + icon('spark', 18) + esc(T.beg_note) + '</p>' : '') +
      '</div>';

    var trust = '<div class="trust"><span class="date">' + icon('shield', 18) + esc((isOpen(c) ? T.collected : T.checked) + ': ' + fmtDate(c.checked, L)) + '</span><div class="grow"></div>' +
      (reported
        ? '<span class="thanks" role="status">' + esc(T.reported) + '</span>'
        : '<button class="linkish" data-action="report" data-id="' + esc(c.id) + '">' + esc(T.report) + '</button>') + '</div>';

    var share = '<div class="share"><div class="qr" id="qr" aria-hidden="true"></div><div style="min-width:0">' +
      '<h2>' + esc(T.share_h) + '</h2><p class="share-url">' + esc(url.replace(/^https?:\/\//, '')) + '</p>' +
      '<div class="share-actions"><button data-action="copy-link" data-url="' + esc(url) + '">' + esc(state.linkCopied ? T.link_copied : T.copy_link) + '</button>' +
      '<button data-action="qr-dl" data-slug="' + esc(c.slug) + '">' + esc(T.qr_dl) + '</button></div></div></div>';

    // «Значок для вашего сайта»: организация ставит у себя картинку со ссылкой на свою карточку.
    // Метка ?ref=org-<slug> — GoatCounter покажет её как источник перехода.
    var badge = '<details class="badge-box"><summary><span class="badge-sum">' + esc(T.badge_h) + '</span></summary>' +
      '<p class="badge-p">' + esc(T.badge_p) + '</p>' +
      [['badge-qosyl.png', T.badge_dark, 'dark'], ['badge-qosyl-light.png', T.badge_light, 'light']].map(function (b) {
        return '<div class="badge-opt badge-' + b[2] + '"><img src="' + b[0] + '" alt="' + esc(T.badge_h + ': ' + b[1]) + '" width="240" height="64" loading="lazy">' +
          '<button data-action="copy-badge" data-code="' + esc(badgeCode(c, L, b[0])) + '">' + icon('copy', 16) + '<span>' + esc(T.badge_copy) + ' · ' + esc(b[1].toLowerCase()) + '</span></button></div>';
      }).join('') +
      '<p class="badge-hint">' + esc(T.badge_hint) + '</p></details>';

    // Закреплённая кнопка записи внизу экрана на телефоне: до «Как присоединиться» ~2,5 экрана.
    // Нет WhatsApp — ведём туда, где записаться (своя кнопка, сайт, Instagram, Telegram).
    var srcUrl = Array.isArray(c.src) ? (c.src.map(function (x) { return x && safeUrl(x.u); }).filter(Boolean)[0] || '') : '';
    var stick = tel ? '<a class="cp-stick wa" data-track="whatsapp" href="https://wa.me/' + tel + '?text=' + encodeURIComponent(clubGreet(c, L)) + '" target="_blank" rel="noopener">' + icon('wa', 22) + esc(T.wa_sticky) + '</a>'
      : cta ? '<a class="cp-stick" data-track="website" href="' + esc(cta) + '" target="_blank" rel="noopener">' + icon('arrow', 20) + esc(tr(c.cta.label, L) || T.where_join) + '</a>'
      : web ? '<a class="cp-stick" data-track="website" href="' + esc(web) + '" target="_blank" rel="noopener">' + icon('globe', 20) + esc(T.where_join) + '</a>'
      : c.ig ? '<a class="cp-stick" data-track="instagram" href="https://instagram.com/' + esc(encodeURIComponent(c.ig)) + '" target="_blank" rel="noopener">' + icon('ig', 20) + esc(T.where_join) + '</a>'
      : c.tg ? '<a class="cp-stick" data-track="telegram" href="https://t.me/' + esc(encodeURIComponent(c.tg)) + '" target="_blank" rel="noopener">' + icon('tg', 20) + esc(T.where_join) + '</a>'
      : srcUrl ? '<a class="cp-stick" data-track="website" href="' + esc(srcUrl) + '" target="_blank" rel="noopener nofollow">' + icon('globe', 20) + esc(T.where_join) + '</a>' : '';

    var upd = isOpen(c) ? '' : '<a class="upd-link" href="#/join/' + slug + '">' + icon('plus', 16) + esc(T.update_link) + '</a>';

    // theme — своя гамма карточки по логотипу (например, "yellow" у «Жеңіс жастары»), иначе цвет направления.
    var theme = /^[a-z]+$/.test(c.theme || '') ? ' t-' + c.theme : '';
    return '<article class="screen tight wrap cp-page' + theme + '" style="--h:' + h + '">' +
      '<a class="back" href="#/">' + esc(T.back) + '</a>' +
      '<div class="cp">' + cover +
      // Блоки страницы выезжают по очереди, каждый — когда доходит до экрана.
      // Именно data-items, а не data-kids: на телефоне у колонок display: contents,
      // и следить можно только за самими блоками.
      '<div class="cp-main" data-items>' + head + dirs + factsHTML + about + mapSec + mediaSec + '</div>' +
      '<aside class="cp-side" data-items>' + openNote + join + trust + share + upd + badge + '</aside>' +
      '</div>' +
      (similar.length ? '<section class="sec"><div class="sec-head" data-reveal><h2 class="sec-h">' + esc(T.similar_h) + '</h2></div>' +
        '<div class="grid" data-items>' + similar.map(function (s) { return cardHTML(s, L, T); }).join('') + '</div></section>' : '') +
      '</article>' + (stick ? '<div class="cp-stick-bar">' + stick + '</div>' : '');
  }

  function aboutView() {
    var T = STR[state.lang];
    return '<article class="screen wrap"><div class="about"><div class="about-hero">' + LOGO(58) +
      '<h1>' + esc(T.about_h1) + '</h1>' +
      '<p class="lead-lg">' + esc(T.about_lead) + '</p></div>' +
      '<div class="about-list">' +
      T.about_s.concat(CFG.goatcounter ? [{ h: T.stats_h, p: T.stats_p }] : [])
        .map(function (s) { return '<section data-reveal><h2>' + esc(s.h) + '</h2><p>' + esc(s.p) + '</p></section>'; }).join('') +
      '</div>' +
      '<div class="cta" data-reveal><h2>' + esc(T.cta_h) + '</h2><p>' + esc(T.cta_p) + '</p><div class="cta-btns">' +
      '<a class="cta-w" href="#/join">' + esc(T.cta_b1) + '</a>' +
      '<a class="cta-o" href="#/">' + esc(T.cta_b2) + '</a></div></div>' +
      '</div></article>';
  }

  // Политика конфиденциальности (#/privacy): что собираем, зачем, где храним и как удалить.
  // Тексты — в i18n.js (priv_*), по закону РК о персональных данных.
  function privacyView() {
    var T = STR[state.lang];
    return '<article class="screen wrap"><div class="about priv"><div class="about-hero">' + LOGO(58) +
      '<h1>' + esc(T.priv_h) + '</h1>' +
      '<p class="lead-lg">' + esc(T.priv_lead) + '</p><p class="priv-upd">' + esc(T.priv_upd) + '</p></div>' +
      '<div class="about-list">' + T.priv_s.map(function (x) {
        return '<section data-reveal><h2>' + esc(x.h) + '</h2><p>' + esc(x.p) + '</p></section>';
      }).join('') + '</div></div></article>';
  }

  // ---------- форма для организаторов (#/join) ----------
  // Заявка уходит в ту же Google Форму, что и раньше (номера полей — в config.js),
  // поэтому проверять её Дамир продолжает там же. Черновик хранится в браузере
  // организатора, чтобы случайное обновление страницы не стёрло пять минут работы.
  function blankJoin() {
    return { name: '', cat: '', tag: '', about: '', age: '', cost: '', sched: '', addr: '', dist: '', langs: [], langOther: '', beginner: '',
      tel: '', ig: '', tg: '', media: '', cover: '', contact: '', consent: false, top: '', upd: '', code: '', hp: '' };
  }
  function loadDraft() {
    var d = load(DRAFT_KEY, null);
    if (!d || typeof d !== 'object') return blankJoin();
    var b = blankJoin();
    Object.keys(b).forEach(function (k) { if (d[k] != null) b[k] = d[k]; });
    if (!Array.isArray(b.langs)) b.langs = [];
    b.hp = '';
    return b;
  }
  // Код сообщества в черновик не попадает: компьютер бывает общий.
  function saveDraft() {
    var copy = {};
    Object.keys(state.join).forEach(function (k) { if (k !== 'code' && k !== 'hp') copy[k] = state.join[k]; });
    save(DRAFT_KEY, copy);
  }
  function clearDraft() { try { window.localStorage.removeItem(DRAFT_KEY); } catch (e) { /* хранилище недоступно */ } }

  // Карточка уже на сайте — открываем форму с её данными, чтобы организатор
  // только дописал недостающее (чаще всего — фото и видео).
  // Карточку из открытых данных организатор подтверждает без кода: кода у него
  // ещё нет. Дамир проверяет такую заявку звонком по номеру с сайта организации.
  function claiming(d) {
    var c = d.upd && findClub(d.upd);
    return !!(c && isOpen(c));
  }
  function joinFromClub(c) {
    var d = blankJoin(), L = 'ru';
    d.upd = c.slug;
    d.name = c.name[L] || '';
    d.cat = c.cat || '';
    d.tag = c.tag[L] || '';
    d.about = c.about[L] || '';
    d.age = c.age && c.age !== '—' ? c.age : '';
    ['cost', 'sched', 'addr'].forEach(function (k) { var v = c[k] && c[k][L]; d[k] = v && v !== '—' ? v : ''; });
    d.dist = distsOf(c)[0] || '';
    d.tel = c.tel || '';
    d.ig = c.ig || '';
    d.tg = c.tg || '';
    d.media = mediaList(c.media).map(function (m) { return m.url; }).join('\n');
    d.beginner = c.beginner ? 'yes' : '';
    return d;
  }

  var JOIN_STEPS = 4;
  function jfLabel(text, optional) {
    var T = STR[state.lang];
    return '<span class="jf-l">' + esc(text) + (optional ? ' <span class="opt">' + esc(T.j_opt) + '</span>' : '') + '</span>';
  }
  function jfNote(key, hint) {
    var err = state.joinErr[key];
    return err ? '<span class="jf-err" role="alert">' + esc(err) + '</span>' : (hint ? '<span class="jf-hint">' + esc(hint) + '</span>' : '');
  }
  function jfInput(key, label, o) {
    o = o || {};
    var v = state.join[key] || '';
    return '<label class="jf-f' + (state.joinErr[key] ? ' bad' : '') + '">' + jfLabel(label, o.optional) +
      (o.area
        ? '<textarea data-j="' + key + '" rows="' + (o.rows || 4) + '" placeholder="' + esc(o.ph || '') + '">' + esc(v) + '</textarea>'
        : '<input data-j="' + key + '" type="' + (o.type || 'text') + '" value="' + esc(v) + '" placeholder="' + esc(o.ph || '') + '"' +
          (o.auto ? ' autocomplete="' + o.auto + '"' : '') + (o.mode ? ' inputmode="' + o.mode + '"' : '') + '>') +
      jfNote(key, o.hint) + (o.after || '') + '</label>';
  }
  function mediaCountText() {
    var T = STR[state.lang];
    var lines = mediaLines(state.join.media);
    if (!lines.length) return '';
    var ok = mediaList(lines).length;
    return T.j_media_ok + ': ' + ok + ' / ' + lines.length;
  }

  function wizardHTML() {
    var L = state.lang, T = STR[L], d = state.join, step = state.joinStep;
    var titles = [T.j_s1, T.j_s2, T.j_s3, T.j_s4];
    var body = '';
    if (step === 0) {
      // Изменить чужую карточку можно только с кодом, который знают организатор
      // и владелец сайта. Сайт код не проверяет — он лишь передаёт его вместе
      // с заявкой, а сверяет Дамир по своему закрытому списку (в репозиторий
      // список не попадает, иначе его увидел бы любой).
      body = (d.upd && !claiming(d) ? jfInput('code', T.j_code, { ph: 'QS-XXXX-XXXX', hint: T.j_code_hint, auto: 'off' }) : '') +
        jfInput('name', T.j_name, { ph: T.j_name_ph, auto: 'organization' }) +
        '<div class="jf-f' + (state.joinErr.cat ? ' bad' : '') + '">' + jfLabel(T.j_cat) +
        '<div class="jf-cats" role="group" aria-label="' + esc(T.j_cat) + '">' +
        CATS.map(function (c) {
          return '<button type="button" class="jf-cat" data-action="j-cat" data-id="' + c.id + '" aria-pressed="' + (d.cat === c.id) + '" style="--h:' + hueOf(c.id) + '">' +
            '<span class="ic">' + icon(c.id, 19) + '</span>' + esc(c[L]) + '</button>';
        }).join('') +
        '<button type="button" class="jf-cat" data-action="j-cat" data-id="other" aria-pressed="' + (d.cat === 'other') + '" style="--h:262"><span class="ic">' + icon('plus', 19) + '</span>' + esc(T.j_cat_other) + '</button>' +
        '</div>' + jfNote('cat') + '</div>' +
        jfInput('tag', T.j_tag, { ph: T.j_tag_ph }) +
        jfInput('about', T.j_about, { area: true, rows: 5, ph: T.j_about_ph, hint: T.j_about_hint });
    } else if (step === 1) {
      body = '<div class="jf-row two">' + jfInput('age', T.j_age, { ph: '12–17' }) +
        jfInput('cost', T.j_cost, { ph: T.j_cost_ph, after: '<span class="jf-pills" style="margin-top:2px"><button type="button" class="pill" data-action="j-free" aria-pressed="' + (d.cost === T.f_free) + '">' + esc(T.f_free) + '</button></span>' }) + '</div>' +
        '<div class="jf-row two">' + jfInput('sched', T.j_sched, { ph: T.j_sched_ph }) + jfInput('addr', T.j_addr, { ph: T.j_addr_ph, auto: 'street-address' }) + '</div>' +
        '<div class="jf-f">' + jfLabel(T.j_dist, true) + '<div class="jf-pills">' +
        DISTRICTS.map(function (x) {
          return '<button type="button" class="pill" data-action="j-dist" data-id="' + x.id + '" aria-pressed="' + (d.dist === x.id) + '">' + esc(x[L]) + '</button>';
        }).join('') + '</div></div>' +
        '<div class="jf-f' + (state.joinErr.langs ? ' bad' : '') + '">' + jfLabel(T.j_langs) + '<div class="jf-pills">' +
        [['kz', 'Қазақша'], ['ru', 'Русский'], ['en', 'English']].map(function (l) {
          return '<button type="button" class="pill" data-action="j-lang" data-id="' + l[0] + '" aria-pressed="' + (d.langs.indexOf(l[0]) !== -1) + '">' + l[1] + '</button>';
        }).join('') + '</div>' +
        '<input data-j="langOther" type="text" value="' + esc(d.langOther) + '" placeholder="' + esc(T.j_lang_other) + '" style="max-width:280px">' +
        jfNote('langs') + '</div>' +
        '<div class="jf-f' + (state.joinErr.beginner ? ' bad' : '') + '">' + jfLabel(T.j_beg) + '<div class="jf-pills">' +
        '<button type="button" class="pill" data-action="j-beg" data-id="yes" aria-pressed="' + (d.beginner === 'yes') + '">' + esc(T.j_yes) + '</button>' +
        '<button type="button" class="pill" data-action="j-beg" data-id="no" aria-pressed="' + (d.beginner === 'no') + '">' + esc(T.j_no) + '</button>' +
        '</div>' + jfNote('beginner') + '</div>';
    } else if (step === 2) {
      body = jfInput('tel', T.j_tel, { type: 'tel', ph: '+7 701 234 56 78', hint: T.j_tel_hint, auto: 'tel', mode: 'tel' }) +
        '<div class="jf-row two">' + jfInput('ig', 'Instagram', { ph: '@club.astana', optional: true }) + jfInput('tg', 'Telegram', { ph: '@club_astana', optional: true }) + '</div>' +
        jfInput('media', T.j_media, { area: true, rows: 4, optional: true, ph: 'https://www.instagram.com/p/…\nhttps://youtu.be/…', hint: T.j_media_hint,
          after: '<span class="jf-hint" id="media-count" aria-live="polite">' + esc(mediaCountText()) + '</span>' }) +
        jfInput('cover', T.j_cover, { optional: true, ph: 'https://…', hint: T.j_cover_hint });
    } else {
      body = jfInput('contact', T.j_contact, { ph: T.j_contact_ph, hint: T.j_contact_hint, auto: 'name' }) +
        '<div class="jf-f">' + jfLabel(T.j_top, true) + '<div class="jf-pills">' +
        '<button type="button" class="pill" data-action="j-top" data-id="no" aria-pressed="' + (d.top === 'no') + '">' + esc(T.j_top_no) + '</button>' +
        '<button type="button" class="pill" data-action="j-top" data-id="yes" aria-pressed="' + (d.top === 'yes') + '">' + esc(T.j_top_yes) + '</button>' +
        '</div></div>' +
        '<button type="button" class="jf-check' + (state.joinErr.consent ? ' bad' : '') + '" data-action="j-consent" aria-pressed="' + !!d.consent + '"><i>' + (d.consent ? icon('check', 15) : '') + '</i><span>' + esc(T.j_consent) + '</span></button>' +
        jfNote('consent') +
        '<a class="priv-link" href="#/privacy" target="_blank" rel="noopener">' + esc(T.priv_more) + '</a>' +
        '<label class="hp" aria-hidden="true">Website<input data-j="hp" type="text" tabindex="-1" autocomplete="off"></label>';
    }
    var sending = state.joinStatus === 'sending';
    var club = d.upd && findClub(d.upd);
    return '<div class="wiz-top"><span class="wiz-step">' + esc(T.j_step + ' ' + (step + 1) + ' ' + T.j_of + ' ' + JOIN_STEPS) + '</span>' +
      '<span class="wiz-saved">' + esc(T.j_saved) + '</span></div>' +
      '<div class="wiz-bar" aria-hidden="true">' + [0, 1, 2, 3].map(function (i) { return '<i' + (i <= step ? ' class="on"' : '') + '></i>'; }).join('') + '</div>' +
      '<h2 id="wiz-h" tabindex="-1">' + esc(titles[step]) + '</h2>' +
      (club ? '<p class="upd-banner">' + esc((isOpen(club) ? T.j_claim_p : T.j_update_p).replace('{name}', club.name[L])) + '</p>' : '') +
      '<div class="jf">' + body + '</div>' +
      (state.joinStatus === 'fail'
        ? '<p class="wiz-fail" role="alert">' + esc(T.j_fail) + (safeUrl(CFG.orgFormUrl) ? ' <a href="' + esc(CFG.orgFormUrl) + '" target="_blank" rel="noopener">' + esc(T.j_fail_alt) + '</a>' : '') + '</p>'
        : '') +
      '<div class="wiz-nav">' +
      (step > 0 ? '<button type="button" class="wiz-back" data-action="j-back">← ' + esc(T.j_back) + '</button>' : '') +
      (step < JOIN_STEPS - 1
        ? '<button type="button" class="wiz-next" data-action="j-next">' + esc(T.j_next) + icon('arrow', 18) + '</button>'
        : '<button type="button" class="wiz-next" data-action="j-send"' + (sending ? ' disabled' : '') + '>' + esc(sending ? T.j_sending : T.j_send) + (sending ? '' : icon('arrow', 18)) + '</button>') +
      '</div>';
  }

  function sentHTML() {
    var T = STR[state.lang];
    return '<div class="wiz-ok"><span class="big">' + icon('check', 40) + '</span>' +
      '<h2 id="wiz-h" tabindex="-1">' + esc(T.j_ok_h) + '</h2><p>' + esc(T.j_ok_p) + '</p>' +
      '<div class="empty-btns"><a class="btn-solid" href="#/">' + esc(T.j_ok_b) + '</a>' +
      '<button class="btn-outline" data-action="j-again">' + esc(T.j_ok_more) + '</button></div></div>';
  }

  function joinView() {
    var T = STR[state.lang];
    var li = function (p) { return '<li><span class="ok-ic">' + icon('check', 15) + '</span>' + esc(p) + '</li>'; };
    return '<section class="screen wrap join"><a class="back" href="#/">' + esc(T.back) + '</a>' +
      '<div class="join-grid"><aside class="join-aside">' +
      '<p class="sec-kicker">' + esc(T.join_k) + '</p><h1>' + esc(T.join_h1) + '</h1><p class="lead">' + esc(T.join_lead) + '</p>' +
      '<ul class="join-perks">' + [T.perk1, T.perk2, T.perk3, T.perk4].map(li).join('') + '</ul>' +
      '<div class="join-how"><h2>' + esc(T.join_how_h) + '</h2><ol>' +
      [T.join_how1, T.join_how2, T.join_how3].map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ol></div>' +
      '</aside><div class="wiz" id="wiz">' + (state.joinStatus === 'sent' ? sentHTML() : wizardHTML()) + '</div></div></section>';
  }

  // Перерисовываем только саму форму и возвращаем фокус туда, где он был.
  function paintWiz(focusHead) {
    var box = document.getElementById('wiz');
    if (!box) return;
    var a = document.activeElement;
    var key = a && a.getAttribute && (a.getAttribute('data-action') ? '[data-action="' + a.getAttribute('data-action') + '"]' + (a.getAttribute('data-id') ? '[data-id="' + a.getAttribute('data-id') + '"]' : '') : null);
    box.innerHTML = state.joinStatus === 'sent' ? sentHTML() : wizardHTML();
    if (focusHead) {
      var hd = document.getElementById('wiz-h');
      if (hd) hd.focus({ preventScroll: true });
      var top = box.getBoundingClientRect().top + window.pageYOffset - 84;
      if (window.pageYOffset > top) window.scrollTo(0, top);
      return;
    }
    if (key) { var again = box.querySelector(key); if (again) again.focus({ preventScroll: true }); }
  }

  function joinCheck(step) {
    var T = STR[state.lang], d = state.join, e = {};
    function req(k) { if (!String(d[k] || '').trim()) e[k] = T.j_req; }
    if (step === 0) { if (d.upd && !claiming(d) && !String(d.code || '').trim()) e.code = T.j_req_code; req('name'); if (!d.cat) e.cat = T.j_req_cat; req('tag'); req('about'); }
    if (step === 1) {
      req('age'); req('cost'); req('sched'); req('addr');
      if (!d.langs.length && !String(d.langOther || '').trim()) e.langs = T.j_req_lang;
      if (d.beginner !== 'yes' && d.beginner !== 'no') e.beginner = T.j_req_beg;
    }
    if (step === 2 && digits(d.tel).length < 10) e.tel = T.j_req_tel;
    if (step === 3) { req('contact'); if (!d.consent) e.consent = T.j_req_consent; }
    return e;
  }

  // Описание — единственное большое поле формы, поэтому в него же кладём всё,
  // для чего в Google Форме нет отдельного вопроса: точную секцию, район,
  // ссылки на фото и видео и пометку, что это обновление существующей карточки.
  function joinCarrier(d) {
    var head = [];
    var cat = d.cat === 'other' ? 'Другое' : catLabel(d.cat, 'ru');
    head.push('Секция на сайте: ' + cat);
    if (d.dist) head.push('Район: ' + distLabel(d.dist, 'ru'));
    if (d.upd && claiming(d)) head.push('ПОДТВЕРЖДЕНИЕ карточки из открытых источников: ' + d.upd + ' · перед публикацией позвонить по номеру с официального сайта');
    else if (d.upd) head.push('ОБНОВЛЕНИЕ карточки: ' + d.upd + ' · код: ' + (String(d.code || '').trim().toUpperCase() || 'НЕ УКАЗАН'));
    var links = mediaLines(d.media);
    var tail = [];
    if (links.length) tail.push('Фото и видео:\n' + links.join('\n'));
    if (String(d.cover || '').trim()) tail.push('Обложка: ' + d.cover.trim());
    tail.push('Отправлено с qosyl.club');
    return head.join('\n') + '\n\n' + String(d.about || '').trim() + '\n\n' + tail.join('\n\n');
  }

  // Защита от ботов по времени: отправка быстрее TOO_FAST после открытия формы — не человек.
  var TOO_FAST = 2500, joinOpenedAt = Date.now();
  function joinSubmit() {
    var F = CFG.form, d = state.join;
    if (state.joinStatus === 'sending') return;
    // Скрытое поле заполняют только роботы: делаем вид, что всё отправилось.
    if (d.hp) { state.joinStatus = 'sent'; paintWiz(true); return; }
    if (Date.now() - joinOpenedAt < TOO_FAST) { toast(STR[state.lang].too_fast); return; }
    if (!F || !F.action || !window.fetch) { state.joinStatus = 'fail'; paintWiz(); return; }
    var E = F.entries, p = new URLSearchParams();
    p.append(E.name, d.name.trim());
    p.append(E.cat, F.cat[d.cat] || F.cat.other);
    p.append(E.tag, d.tag.trim());
    p.append(E.about, joinCarrier(d));
    p.append(E.age, d.age.trim());
    p.append(E.cost, d.cost.trim());
    p.append(E.sched, d.sched.trim());
    p.append(E.addr, d.addr.trim());
    d.langs.forEach(function (l) { if (F.langs[l]) p.append(E.langs, F.langs[l]); });
    if (String(d.langOther || '').trim()) {
      p.append(E.langs, '__other_option__');
      p.append(E.langs + '.other_option_response', d.langOther.trim());
    }
    p.append(E.beginner, d.beginner === 'yes' ? F.yes : F.no);
    p.append(E.tel, d.tel.trim());
    if (d.ig.trim()) p.append(E.ig, d.ig.trim().replace(/^@/, ''));
    if (d.tg.trim()) p.append(E.tg, d.tg.trim().replace(/^@/, ''));
    p.append(E.contact, d.contact.trim());
    p.append(E.consent, F.consent);
    if (d.top) p.append(E.top, d.top === 'yes' ? F.topYes : F.topNo);
    p.append('pageHistory', F.pages);
    p.append('fvv', '1');
    state.joinStatus = 'sending';
    paintWiz();
    // Google не разрешает читать ответ с чужого сайта (no-cors), поэтому
    // успехом считаем то, что запрос ушёл без сетевой ошибки.
    fetch(F.action, { method: 'POST', mode: 'no-cors', body: p }).then(function () {
      state.joinStatus = 'sent';
      statsSend({ path: 'join/sent' + (d.upd ? '/update' : ''), title: 'Заявка с сайта', event: true });
      state.join = blankJoin();
      state.joinStep = 0;
      clearDraft();
      paintWiz(true);
    }, function () {
      state.joinStatus = 'fail';
      paintWiz();
    });
  }

  // ---------- оживление ----------
  // Плавное появление блоков при прокрутке. instant — для частичных перерисовок
  // (поиск, фильтры), где анимация на каждое нажатие клавиши только мешала бы.
  // Как AnimatedContent из React Bits: блок выезжает снизу и проявляется.
  // [data-kids] — дети контейнера появляются по очереди, с шагом 80 мс, когда
  // до экрана доходит сам контейнер. [data-items] — каждый ребёнок появляется
  // сам, когда доходит до экрана (длинная выдача), а вошедшие вместе — по очереди.
  var revealIO = null, itemIO = null, STAGGER = 80, RISE_MS = 800;
  function settle(el, delay) {
    setTimeout(function () { el.classList.add('done'); if (el.style) el.style.transitionDelay = ''; }, RISE_MS + delay + 40);
  }
  function showKids(box) {
    // Очередь — в том порядке, в каком дети видны на экране (CSS order), а не в разметке:
    // на телефоне плитка «Лагеря» стоит второй, хотя в разметке последняя, и появлялась позже всех.
    // Больше 8 шагов не ждём — длинный ряд не должен проявляться секунду.
    var kids = Array.prototype.map.call(box.children, function (k, i) {
      return { el: k, i: i, o: parseInt(window.getComputedStyle(k).order, 10) || 0 };
    }).sort(function (a, b) { return a.o - b.o || a.i - b.i; });
    kids.forEach(function (x, n) { x.el.style.setProperty('--k', Math.min(n, 8)); });
    box.classList.add('in');
    settle(box, Math.min(box.children.length - 1, 8) * STAGGER);
  }
  function reveal(root, instant) {
    if (!root) return;
    var els = root.querySelectorAll('[data-reveal]:not(.in), [data-kids]:not(.in)');
    var items = root.querySelectorAll('[data-items] > :not(.in)');
    if (instant || !revealIO) {
      for (var i = 0; i < els.length; i++) els[i].classList.add('in', 'done');
      for (var k = 0; k < items.length; k++) items[k].classList.add('in', 'done');
      return;
    }
    for (var j = 0; j < els.length; j++) revealIO.observe(els[j]);
    for (var m = 0; m < items.length; m++) itemIO.observe(items[m]);
  }
  // Появление при прокрутке снова включено (23.12: просили анимации подольше). Чтобы не было
  // пустого экрана, как в первой версии, блоки поднимаются всего на 30–44 px и начинают
  // проявляться сразу, а не с задержкой.
  if ('IntersectionObserver' in window && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    revealIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        revealIO.unobserve(en.target);
        if (en.target.hasAttribute('data-kids')) showKids(en.target);
        else en.target.classList.add('in');
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
    // Карточка до появления сдвинута вниз на --rise, а наблюдатель смотрит на сдвинутую.
    // Запас снизу возвращает срабатывание туда, где карточка встанет на место.
    itemIO = new IntersectionObserver(function (entries) {
      var n = 0;
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        itemIO.unobserve(en.target);
        var d = n++ * STAGGER;
        en.target.style.transitionDelay = d + 'ms';
        en.target.classList.add('in');
        // Внутри карточки обложка и строки появляются ещё ~0,6 с — ждём и их.
        settle(en.target, d + 600);
      });
    }, { rootMargin: '0px 0px 40px 0px' });
    document.documentElement.classList.add('js-reveal');
    window.addEventListener('beforeprint', function () { reveal(document, true); });
  }

  // Цифры в бренд-блоке «набегают» от нуля при первом показе главной.
  function countUp(root) {
    if (!root || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    var els = root.querySelectorAll('[data-count]');
    var t0 = null, dur = 900;
    function frame(t) {
      if (t0 == null) t0 = t;
      var k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      for (var i = 0; i < els.length; i++) els[i].textContent = String(Math.round(Number(els[i].getAttribute('data-count')) * e));
      if (k < 1) window.requestAnimationFrame(frame);
    }
    if (els.length) window.requestAnimationFrame(frame);
  }

  function toCatalog() {
    // На странице каталога над выдачей шапка с плитками — после поиска ведём сразу к списку.
    var el = document.querySelector('.catalog.is-page .cs-bar') || document.getElementById('catalog');
    if (!el) return;
    var y = el.getBoundingClientRect().top + window.pageYOffset - 70;
    var smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    window.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' });
  }

  function openLightbox(src) {
    closeLightbox();
    var T = STR[state.lang];
    var box = document.createElement('div');
    box.className = 'lb';
    box.id = 'lb';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.innerHTML = '<img src="' + esc(src) + '" alt=""><button class="lb-x" data-action="lb-close" aria-label="' + esc(T.close) + '">✕</button>';
    box.addEventListener('click', function (e) { if (e.target === box || e.target.closest('.lb-x')) closeLightbox(); });
    document.body.appendChild(box);
    box.querySelector('.lb-x').focus();
  }
  function closeLightbox() {
    var box = document.getElementById('lb');
    if (box) box.parentNode.removeChild(box);
  }

  // ---------- страница «Карта» ----------
  // Слева (на телефоне — сверху) заголовок, цветные направления и список, справа — карта
  // во всю высоту экрана. Направления фильтруют и точки, и список; точка и строка
  // подсвечивают друг друга. «Рядом со мной» сортирует список по расстоянию.
  function mapClubs() {
    return allClubs().filter(function (c) { return state.cat === 'all' || inCat(c, state.cat); });
  }
  function mapSubHTML() {
    var L = state.lang, T = STR[L], list = mapClubs(), on = list.filter(hasCoords).length, off = list.length - on;
    return '<b>' + esc(T.map_on.replace('{n}', on + ' ' + plural(on, L))) + '</b>' + (off ? '<span>' + esc(T.map_off.replace('{m}', off)) + '</span>' : '');
  }
  function mapListHTML() {
    var L = state.lang, T = STR[L], me = state.near;
    var rows = mapClubs().map(function (c, i) { return { c: c, i: i, geo: !!hasCoords(c) }; });
    rows.sort(function (a, b) {
      if (a.geo !== b.geo) return a.geo ? -1 : 1;
      if (me && a.geo) return kmTo(a.c) - kmTo(b.c);
      return a.i - b.i;
    });
    var rest = rows.length - state.shown;
    return rows.slice(0, state.shown).map(function (r) {
      var c = r.c;
      var addr = c.addr[L] && c.addr[L] !== '—' && !/^нет$/i.test(c.addr[L]) ? c.addr[L] : catLabel(c.cat, L);
      var km = me && r.geo ? '<i class="mi-km">' + esc(kmText(kmTo(c), L)) + '</i>' : '';
      return '<a class="map-item' + (r.geo ? '' : ' off') + '"' + (r.geo ? ' data-pin="' + esc(c.id) + '"' : '') + ' href="#/club/' + esc(encodeURIComponent(c.slug)) + '" style="--h:' + hueOf(c.cat) + '">' +
        '<span class="ic">' + icon(c.cat, 18) + '</span>' +
        '<span class="mi-t"><b>' + esc(c.name[L]) + '</b><span>' + esc(addr) + '</span></span>' +
        (km || (isFree(c) ? '<em class="mi-free">' + esc(T.f_free) + '</em>' : '')) + '</a>';
    }).join('') +
    (rest > 0 ? '<button class="more" data-action="more-map">' + esc(T.more) + ' (' + rest + ')</button>' : '');
  }
  function mapNearHTML() {
    var T = STR[state.lang], np = nearPillState();
    return icon('locate', 17) + '<span>' + esc(np.label) + '</span>';
  }

  function pinHTML() {
    var L = state.lang, T = STR[L];
    var c = state.pin && findClub(state.pin);
    if (!c) return '';
    return '<div class="pin-card"><span class="txt"><b>' + esc(c.name[L]) + '</b><span>' + esc(metaLine(c, L)) + '</span></span>' +
      '<a class="btn-solid" href="#/club/' + esc(encodeURIComponent(c.slug)) + '">' + esc(T.open) + '</a></div>';
  }

  function mapView() {
    var T = STR[state.lang];
    return '<section class="mp">' +
      '<div class="mp-head wrap">' +
      '<a class="back" href="#/catalog">' + esc(T.back) + '</a>' +
      '<h1 class="mp-h">' + esc(T.map_h1) + '</h1>' +
      '<p class="mp-sub" id="mp-sub">' + mapSubHTML() + '</p>' +
      '<div class="mp-tools">' + chipsRowHTML(T) +
      (canNear() ? '<button class="mp-near" data-action="map-near" aria-pressed="' + !!state.near + '">' + mapNearHTML() + '</button>' : '') + '</div>' +
      (state.nearState === 'denied' ? '<p class="near-note">' + esc(T.near_no) + '</p>' : '') +
      '</div>' +
      '<div class="mp-map"><div class="map" id="map"></div><div id="pin">' + pinHTML() + '</div></div>' +
      '<div class="mp-list wrap"><div class="map-list" id="map-list">' + mapListHTML() + '</div></div>' +
      '</section>';
  }
  function repaintMap() {
    var sub = document.getElementById('mp-sub');
    if (sub) sub.innerHTML = mapSubHTML();
    var ml = document.getElementById('map-list');
    if (ml) ml.innerHTML = mapListHTML();
    var nb = document.querySelector('.mp-near');
    if (nb) {
      var np = nearPillState();
      nb.setAttribute('aria-pressed', String(!!state.near));
      nb.disabled = !!np.wait;
      nb.innerHTML = mapNearHTML();
    }
    state.pin = null;
    var pe = document.getElementById('pin');
    if (pe) pe.innerHTML = '';
    drawPins(true);
  }
  // Точку выбрали на карте — карточка внизу карты и подсвеченная строка списка.
  function selectPin(id) {
    state.pin = id;
    var pe = document.getElementById('pin');
    if (pe) pe.innerHTML = pinHTML();
    var rows = document.querySelectorAll('#map-list [data-pin]');
    for (var i = 0; i < rows.length; i++) {
      var on = rows[i].getAttribute('data-pin') === id;
      rows[i].classList.toggle('hl', on);
      // На компьютере список рядом с картой — доводим строку до глаз. На телефоне список
      // под картой, и прокрутка увела бы карту с экрана.
      if (on && window.innerWidth >= 1000) rows[i].scrollIntoView({ block: 'nearest', behavior: FX && FX.reduced ? 'auto' : 'smooth' });
    }
    // На телефоне карточка метки внизу карты могла спрятаться под нижним меню — подкручиваем.
    var card = id && window.innerWidth < 1000 && pe && pe.firstElementChild;
    if (card) {
      var limit = window.innerHeight - 100, bottom = card.getBoundingClientRect().bottom;
      if (bottom > limit) window.scrollBy({ top: bottom - limit, behavior: FX && FX.reduced ? 'auto' : 'smooth' });
    }
  }
  // Навели на строку списка — её точка на карте подпрыгивает.
  function hotPin(id, on) {
    ((maps.marks && maps.marks[id]) || []).forEach(function (m) {
      var el = m.getElement && m.getElement();
      if (!el) return;
      el.classList.toggle('hot', on);
      m.setZIndexOffset(on ? 900 : 0);
    });
  }

  // ---------- creator panel (Russian only — it is for the site admin) ----------
  var FORM_FIELDS = [
    { key: 'name', label: 'Название сообщества', ph: 'Например: Дебатный клуб «Сөз»', wide: true },
    { key: 'tag', label: 'Одна строка для каталога', ph: 'Собираем роботов и учим их ездить по линии', wide: true },
    { key: 'age', label: 'Возраст', ph: '12–17' },
    { key: 'cost', label: 'Стоимость', ph: 'Бесплатно' },
    { key: 'sched', label: 'Когда', ph: 'Сб, 11:00–13:00' },
    { key: 'addr', label: 'Адрес', ph: 'ул. Кенесары, 40' },
    { key: 'langs', label: 'Языки', ph: 'Русский, казахский' },
    { key: 'tel', label: 'Телефон / WhatsApp', ph: '+7 701 234 56 78', type: 'tel' },
    { key: 'ig', label: 'Instagram без @', ph: 'robocode.ast' },
    { key: 'tg', label: 'Telegram без @', ph: 'robocode_ast' },
    { key: 'checked', label: 'Дата проверки', ph: today(), type: 'date' },
    { key: 'kw', label: 'Ключевые слова для поиска', ph: 'робот arduino инженер', wide: true }
  ];

  // Suggests a section from the words in the form (name, tagline, keywords, description).
  function guessCat(f) {
    var text = [f.name, f.tag, f.kw, f.about].join(' ').toLowerCase();
    if (text.replace(/\s/g, '').length < 3) return null;
    var best = null, bestScore = 0;
    Object.keys(CAT_HINTS).forEach(function (id) {
      var score = 0;
      CAT_HINTS[id].split(' ').forEach(function (w) { if (w && text.indexOf(w) !== -1) score += w.length; });
      if (score > bestScore) { bestScore = score; best = id; }
    });
    return bestScore >= 4 ? best : null;
  }

  function guessHTML() {
    var f = state.form, g = guessCat(f);
    if (!g) return '';
    var label = catLabel(g, 'ru');
    return '<div class="guess" role="status"><span>' +
      (f.cat === g ? 'Похоже на секцию «' + esc(label) + '» — совпадает с выбранной.' : 'По описанию это похоже на секцию «' + esc(label) + '».') +
      '</span>' + (f.cat !== g ? '<button data-action="form-cat" data-id="' + g + '">Поставить</button>' : '') + '</div>';
  }

  // Ближайший центр района к поставленной точке. Это ПОДСКАЗКА: район
  // сохраняется только тем, что выбрано руками. Далёкую точку не угадываем.
  function guessDist(f) {
    var la = Number(f.lat), ln = Number(f.lng);
    if (isNaN(la) || isNaN(ln) || (!la && !ln)) return null;
    var best = null, bestKm = 25;
    DISTRICTS.forEach(function (d) {
      var km = distKm(la, ln, d.lat, d.lng);
      if (km < bestKm) { bestKm = km; best = d.id; }
    });
    return best;
  }

  function formDistsHTML() {
    var f = state.form, g = guessDist(f);
    return DISTRICTS.map(function (d) {
      var on = f.dist === d.id;
      return '<button class="chip' + (!on && d.id === g ? ' hint' : '') + '" data-action="form-dist" data-id="' + d.id + '" aria-pressed="' + on + '">' + esc(d.ru) + '</button>';
    }).join('');
  }

  function formCatsHTML() {
    var f = state.form, g = guessCat(f);
    return CATS.map(function (c) {
      var on = f.cat === c.id;
      return '<button class="chip' + (!on && c.id === g ? ' hint' : '') + '" data-action="form-cat" data-id="' + c.id + '" aria-pressed="' + on + '">' + esc(c.ru) + '</button>';
    }).join('');
  }

  function updateGuess() {
    var box = document.getElementById('guess'), cats = document.getElementById('form-cats');
    if (box) box.innerHTML = guessHTML();
    if (cats) cats.innerHTML = formCatsHTML();
    updateDists();
  }
  function updateDists() {
    var el = document.getElementById('form-dists');
    if (el) el.innerHTML = formDistsHTML();
  }

  // Кириллические названия дают пустой slug, поэтому добавляем метку времени,
  // иначе файлы разных сообществ перезапишут друг друга.
  function photoName() {
    var base = slugify(state.form.name);
    return (base || 'photo-' + Date.now().toString(36)) + '.jpg';
  }

  function photoBlockHTML() {
    var f = state.form, ph = state.photo;
    var current = photoSrc(f.photo);
    return '<p class="label">Фото сообщества</p>' +
      '<div class="photo-box" id="photo-box">' +
        '<label class="file-btn">' + (ph ? 'Выбрать другое фото' : 'Выбрать фото с компьютера') +
          '<input type="file" accept="image/*" data-photo hidden></label>' +
        (ph
          ? '<img class="photo-prev" src="' + ph.dataUrl + '" alt="">' +
            '<p class="hint">Сжато до ' + ph.kb + ' КБ. Дальше выбери, как положить фото на сайт:</p>' +
            '<div class="photo-actions">' +
              '<button class="btn-small' + (ph.kb > 150 ? '' : ' ghost') + '" data-action="photo-download">1. Скачать файл и положить в папку photos</button>' +
              '<button class="btn-small' + (ph.kb > 150 ? ' ghost' : '') + '" data-action="photo-embed">2. Встроить фото прямо в код</button>' +
            '</div>' +
            (ph.kb > 150
              ? '<p class="warn">Фото тяжёлое (' + ph.kb + ' КБ). Лучше вариант 1: если встроить его в код, файл data.js вырастет примерно на ' + Math.round(ph.kb * 1.35) + ' КБ.</p>'
              : '')
          : '<p class="hint">Файл уменьшается до 1400 px и сжимается сам. Ссылки на Google Диск, Instagram и Pinterest не работают: это ссылки на страницу, а не на картинку.</p>') +
        (current
          ? '<p class="photo-now">В карточке сейчас: <code>' + esc(f.photo.slice(0, 60) + (f.photo.length > 60 ? '…' : '')) + '</code> ' +
            '<button class="linkish" data-action="photo-clear">убрать</button></p>'
          : '') +
        '<label class="field"><span>Или прямая ссылка на картинку</span>' +
        '<input data-field="photo" type="url" value="' + esc(/^data:/.test(f.photo) ? '' : f.photo || '') + '" placeholder="https://…/foto.jpg"></label>' +
      '</div>';
  }

  function updatePhotoBlock() {
    var box = document.getElementById('photo-box');
    if (box) box.outerHTML = photoBlockHTML().replace('<p class="label">Фото сообщества</p>', '');
  }

  // Большие снимки с телефона ужимаются, иначе файл сайта распухает.
  function handlePhotoFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 1400, w = img.width, h = img.height;
        if (w > max || h > max) { var k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        cv.toBlob(function (blob) {
          var fr = new FileReader();
          fr.onload = function () {
            state.photo = { dataUrl: fr.result, blob: blob, kb: Math.round(blob.size / 1024) };
            updatePhotoBlock();
          };
          fr.readAsDataURL(blob);
        }, 'image/jpeg', 0.75);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function coordText() {
    var f = state.form;
    return (f.lat && f.lng) ? ('широта ' + f.lat + ' · долгота ' + f.lng) : 'координаты не выбраны';
  }

  function exportEntry(m) {
    return {
      id: m.id, cat: m.cat, dist: m.dist || '', slug: m.slug, verified: !!m.verified, beginner: !!m.beginner, featured: !!m.featured, checked: m.checked,
      name: tri(m.name), tag: tri(m.tag || ''), about: tri(m.about || m.tag || ''),
      age: m.age || '—', cost: tri(m.cost || '—'), sched: tri(m.sched || '—'),
      addr: tri(m.addr || '—'), langs: tri(m.langs || '—'),
      tel: m.tel || '', ig: m.ig || '', tg: m.tg || '', photo: m.photo || '',
      media: mediaList(m.media).map(function (x) { return x.url; }),
      lat: Number(m.lat), lng: Number(m.lng), kw: m.kw || ''
    };
  }
  function jsonOut() {
    return state.mine.map(function (m) { return JSON.stringify(exportEntry(m), null, 2); }).join(',\n');
  }

  // Полный каталог: то, что уже на сайте, плюс добавленное в этом браузере.
  // Повторы убираем: одно и то же сообщество может быть и там, и там.
  function catalogueFile() {
    var seen = {}, out = [];
    CLUBS.concat(state.mine.map(exportEntry)).forEach(function (c) {
      var key = (c.id || '') + '|' + (c.slug || '');
      if (seen[key]) return;
      seen[key] = true;
      out.push(c);
    });
    return JSON.stringify(out, null, 1);
  }

  function downloadCatalogue() {
    var blob = new Blob([catalogueFile()], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'communities.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function addView() {
    var f = state.form;
    var mine = state.mine;
    var saved = state.justSaved && findClub(state.justSaved);
    return '<section class="screen tight creator">' +
      '<a class="back" href="#/">← Каталог</a>' +
      '<p class="eyebrow" style="font-size:10.5px">панель создателя</p>' +
      '<h1 class="title">Добавить сообщество</h1>' +
      '<p class="intro">Заявки приходят в Google Форму — с формы на сайте (#/join) или напрямую. Ссылки на фото и видео лежат в конце описания заявки. Ты переносишь ответы сюда. Оно сразу появляется в каталоге и пином на карте — но только в этом браузере. Чтобы его увидели все, скопируй код внизу в массив CLUBS файла data.js и опубликуй сайт.</p>' +
      (saved ? '<div class="saved" role="status"><span>Сообщество добавлено — оно уже в каталоге и на карте.</span>' +
        '<a class="a1" href="#/club/' + esc(encodeURIComponent(saved.slug)) + '">Страница сообщества</a><a class="a2" href="#/map">На карте</a></div>' : '') +
      '<p class="label">Секция</p>' +
      '<div id="guess">' + guessHTML() + '</div>' +
      '<div class="chips" id="form-cats" style="margin:0 0 22px">' + formCatsHTML() + '</div>' +
      '<p class="label">Район <span class="label-note">необязательно — нужен для фильтра «рядом с домом»</span></p>' +
      '<div class="chips" id="form-dists" style="margin:0 0 22px">' + formDistsHTML() + '</div>' +
      '<div class="fields">' + FORM_FIELDS.map(function (fd) {
        return '<label class="field' + (fd.wide ? ' wide' : '') + '"><span>' + esc(fd.label) + '</span>' +
          '<input data-field="' + fd.key + '" type="' + (fd.type || 'text') + '" value="' + esc(f[fd.key] || '') + '" placeholder="' + esc(fd.ph) + '"></label>';
      }).join('') + '</div>' +
      '<label class="field" style="margin-bottom:18px"><span>Описание</span>' +
      '<textarea data-field="about" rows="4" placeholder="Кто ходит, как проходит первое занятие, можно ли прийти одному">' + esc(f.about) + '</textarea></label>' +
      '<label class="field" style="margin-bottom:18px"><span>Фото и видео — ссылки, по одной в строке</span>' +
      '<textarea data-field="media" rows="3" placeholder="https://www.instagram.com/p/…">' + esc(f.media) + '</textarea></label>' +
      photoBlockHTML() +
      '<div class="toggles">' + [['beginner', 'Подходит новичкам'], ['verified', 'Я связался с организатором'], ['featured', '★ Партнёр — размещение оплачено']].map(function (tg) {
        return '<button class="toggle" data-action="toggle" data-id="' + tg[0] + '" aria-pressed="' + !!f[tg[0]] + '"><i></i>' + tg[1] + '</button>';
      }).join('') + '</div>' +
      '<p class="label">Координаты — нажми на карту</p>' +
      '<div class="pick-box"><div class="pick" id="pick"></div><div class="coords" id="coords">' + esc(coordText()) + '</div></div>' +
      '<p class="form-err" id="form-err" role="alert"' + (state.formErr ? '' : ' hidden') + '>' + esc(state.formErr) + '</p>' +
      '<button class="save-btn" data-action="save">Добавить в каталог</button>' +
      (mine.length ? '<div class="block"><p class="block-h">Добавлено мной (' + mine.length + ')</p><div style="display:flex;flex-direction:column;gap:6px">' +
        mine.map(function (m) {
          return '<div class="mine-item"><span class="txt"><b>' + esc(m.name) + '</b><span>' + esc(catLabel(m.cat, 'ru') + ' · ' + (m.age || '—') + ' · ' + (m.cost || '—')) + '</span></span>' +
            '<a href="#/club/' + esc(encodeURIComponent(m.slug)) + '">Открыть</a><button data-action="delete" data-id="' + esc(m.id) + '">Удалить</button></div>';
        }).join('') + '</div></div>' +
        '<div class="block" style="margin-bottom:0">' +
        '<p class="block-h">Перенести на сайт</p>' +
        '<p class="intro" style="margin-bottom:14px">Скачай файл каталога и загрузи его на GitHub вместо старого <code>communities.json</code>. ' +
        'В файле уже всё: и то, что на сайте, и добавленное здесь (' + mine.length + ').</p>' +
        '<button class="btn-small" data-action="download-catalogue">Скачать communities.json</button>' +
        '<div class="json-head" style="margin-top:22px"><p>Или скопировать код вручную</p><button data-action="copy-json">' + (state.copied ? 'Скопировано' : 'Скопировать') + '</button></div>' +
        '<textarea class="json" readonly rows="8">' + esc(jsonOut()) + '</textarea></div>' : '') +
      '</section>';
  }

  // ---------- maps ----------
  var maps = { view: null, pins: null, pick: null, pickMark: null, mini: null, cat: null };

  // Пин в цвет направления; у добавленных в этом браузере — тёмная обводка.
  // Метка — цветная «капля» с белым значком направления; острый край смотрит в точку.
  function pinIcon(mine, hue, cat) {
    return window.L.divIcon({
      className: 'qpin-wrap',
      html: '<span class="qpin' + (mine ? ' mine' : '') + '" style="--h:' + (hue == null ? 255 : hue) + '">' + icon(cat || 'pin', 14) + '</span>',
      iconSize: [28, 28], iconAnchor: [14, 34], tooltipAnchor: [0, -30], popupAnchor: [0, -30]
    });
  }
  // «Ты здесь» — синяя пульсирующая точка (координаты живут только в памяти вкладки).
  function meIcon() {
    return window.L.divIcon({ className: 'qme-wrap', html: '<span class="qme"></span>', iconSize: [18, 18], iconAnchor: [9, 9] });
  }
  function tiles() {
    return window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    });
  }
  function destroyMaps() {
    if (maps.view) { maps.view.remove(); maps.view = null; maps.pins = null; maps.marks = null; }
    if (maps.pick) { maps.pick.remove(); maps.pick = null; maps.pickMark = null; }
    if (maps.mini) { maps.mini.remove(); maps.mini = null; }
    if (maps.cat) { maps.cat.remove(); maps.cat = null; }
  }
  // fit — подогнать масштаб под точки (после смены направления или «рядом со мной»).
  function drawPins(fit) {
    if (!maps.view) return;
    var L = state.lang, me = state.near, pts = [];
    maps.pins.clearLayers();
    maps.marks = {};
    mapClubs().filter(hasCoords).forEach(function (c) {
      maps.marks[c.id] = ptsOf(c).map(function (p) {
        var m = window.L.marker(p, { icon: pinIcon(c.mine, hueOf(c.cat), c.cat), title: c.name[L] }).addTo(maps.pins);
        m.bindTooltip(c.name[L], { direction: 'top' });
        m.on('click', function () { selectPin(c.id); });
        pts.push(p);
        return m;
      });
    });
    if (me) {
      window.L.marker([me.lat, me.lng], { icon: meIcon(), interactive: false, zIndexOffset: 1000 }).addTo(maps.pins);
      // Рядом со мной: показываем себя и пять ближайших, а не весь город.
      pts.sort(function (a, b) { return distKm(me.lat, me.lng, a[0], a[1]) - distKm(me.lat, me.lng, b[0], b[1]); });
      pts = pts.slice(0, 5).concat([[me.lat, me.lng]]);
    }
    if (!fit) return;
    if (pts.length > 1) maps.view.fitBounds(pts, { padding: [46, 46], maxZoom: 14 });
    else if (pts.length === 1) maps.view.setView(pts[0], 14);
  }
  function mountViewMap() {
    var el = document.getElementById('map');
    if (!el || !window.L) return;
    maps.view = window.L.map(el, { zoomControl: false }).setView(CENTER, 11);
    window.L.control.zoom({ position: 'topright' }).addTo(maps.view);
    tiles().addTo(maps.view);
    maps.pins = window.L.layerGroup().addTo(maps.view);
    maps.view.on('click', function () { if (state.pin) selectPin(null); });
    drawPins(state.cat !== 'all' || !!state.near);
  }
  // Маленькая карта на странице сообщества. На телефоне её нельзя таскать
  // пальцем, иначе она перехватывает прокрутку страницы.
  function mountMiniMap(c) {
    var el = document.getElementById('mini-map');
    if (!el || !window.L || !c || !hasCoords(c)) return;
    var mobile = window.L.Browser && window.L.Browser.mobile;
    var pts = ptsOf(c);
    maps.mini = window.L.map(el, { zoomControl: !mobile, scrollWheelZoom: false, dragging: !mobile, tap: false }).setView(pts[0], 14);
    tiles().addTo(maps.mini);
    pts.forEach(function (p) { window.L.marker(p, { icon: pinIcon(false, hueOf(c.cat), c.cat) }).addTo(maps.mini); });
    if (pts.length > 1) maps.mini.fitBounds(pts, { padding: [26, 26], maxZoom: 14 });
  }
  // Карта каталога: точки только тех сообществ, что сейчас в выдаче, и масштаб
  // подгоняется под них. На телефоне карту двигают двумя пальцами — одним
  // пальцем страница листается, как обычно.
  function mountCatMap() {
    var el = document.getElementById('cat-map');
    if (!el || !window.L || maps.cat) return;
    var L = state.lang, T = STR[L];
    var mobile = window.L.Browser && window.L.Browser.mobile;
    maps.cat = window.L.map(el, { scrollWheelZoom: false, dragging: !mobile, tap: false }).setView(CENTER, 11);
    tiles().addTo(maps.cat);
    var pts = [];
    filtered().filter(hasCoords).forEach(function (c) {
      ptsOf(c).forEach(function (p) {
        var m = window.L.marker(p, { icon: pinIcon(false, hueOf(c.cat), c.cat), title: c.name[L] }).addTo(maps.cat);
        m.bindPopup('<a class="pop" href="#/club/' + esc(encodeURIComponent(c.slug)) + '"><b>' + esc(c.name[L]) + '</b>' +
          '<span>' + esc(catLabel(c.cat, L)) + ' · ' + esc(T.open) + ' →</span></a>', { closeButton: false });
        m.on('click', function () { highlightRow(c.id); });
        pts.push(p);
      });
    });
    if (pts.length > 1) maps.cat.fitBounds(pts, { padding: [34, 34], maxZoom: 14 });
    else if (pts.length === 1) maps.cat.setView(pts[0], 14);
  }
  function highlightRow(id) {
    var rows = document.querySelectorAll('.cs-rows [data-pin]'), hit = null;
    for (var i = 0; i < rows.length; i++) {
      var on = rows[i].getAttribute('data-pin') === id;
      rows[i].classList.toggle('hl', on);
      if (on) hit = rows[i];
    }
    if (hit && window.matchMedia('(min-width: 900px)').matches) hit.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function setPickMarker() {
    var f = state.form, lat = Number(f.lat), lng = Number(f.lng);
    if (!maps.pick) return;
    if (f.lat && f.lng && !isNaN(lat) && !isNaN(lng)) {
      if (!maps.pickMark) maps.pickMark = window.L.marker([lat, lng], { icon: pinIcon() }).addTo(maps.pick);
      else maps.pickMark.setLatLng([lat, lng]);
    } else if (maps.pickMark) { maps.pick.removeLayer(maps.pickMark); maps.pickMark = null; }
  }
  function mountPickMap() {
    var el = document.getElementById('pick');
    if (!el || !window.L) return;
    var f = state.form;
    maps.pick = window.L.map(el).setView([Number(f.lat) || CENTER[0], Number(f.lng) || CENTER[1]], 11);
    tiles().addTo(maps.pick);
    maps.pick.on('click', function (e) {
      state.form.lat = e.latlng.lat.toFixed(5);
      state.form.lng = e.latlng.lng.toFixed(5);
      document.getElementById('coords').textContent = coordText();
      setPickMarker();
      updateDists();
    });
    setPickMarker();
  }

  function renderQR(url) {
    var box = document.getElementById('qr');
    if (!box) return;
    if (typeof window.qrcode !== 'function') { box.classList.add('qr-fallback'); return; }
    var qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }
  function downloadQR(slug) {
    var svg = document.querySelector('#qr svg');
    if (!svg) return;
    var src = svg.outerHTML;
    if (src.indexOf('xmlns=') === -1) src = src.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    // Add a white quiet zone so the code scans when printed on a poster.
    var blob = new Blob([src], { type: 'image/svg+xml' });
    var img = new Image();
    var u = URL.createObjectURL(blob);
    img.onload = function () {
      var size = 1024, pad = 96, cv = document.createElement('canvas');
      cv.width = cv.height = size + pad * 2;
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, pad, pad, size, size);
      URL.revokeObjectURL(u);
      var a = document.createElement('a');
      a.download = 'qr-' + slug + '.png';
      a.href = cv.toDataURL('image/png');
      a.click();
    };
    img.src = u;
  }

  function copyText(text) {
    // Современный способ иногда отказывает (нет фокуса, старый браузер) — тогда старый.
    function legacy() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
    }
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(legacy);
    }
    return legacy();
  }

  var toastTimer = null;
  function toast(text) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 3200);
  }

  // Координаты берём у браузера и держим только в памяти вкладки: ни на сервер,
  // ни в localStorage, ни в статистику они не уходят — туда идёт лишь сам факт нажатия.
  function askNear() {
    if (!navigator.geolocation) return;
    state.nearState = 'asking';
    afterNear();
    navigator.geolocation.getCurrentPosition(function (p) {
      state.near = { lat: p.coords.latitude, lng: p.coords.longitude };
      state.nearState = null;
      state.shown = PAGE;
      statsSend({ path: 'near/on', title: 'Каталог — рядом со мной', event: true });
      afterNear();
    }, function () {
      state.near = null;
      state.nearState = 'denied';
      statsSend({ path: 'near/denied', title: 'Каталог — геолокация отклонена', event: true });
      afterNear();
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  }

  // На странице карты «рядом со мной» перерисовывает карту, в каталоге — выдачу.
  function afterNear() {
    if (route().screen !== 'map') { repaintList(); return; }
    if (state.nearState === 'denied') { render({ keepScroll: true }); return; }
    repaintMap();
  }
  // Перерисовываем только список и фильтры, чтобы страница не прыгала.
  function repaintList() {
    syncBar();
    paintResults();
    var hf = document.getElementById('hero-found');
    if (hf) hf.innerHTML = heroFoundHTML();
  }
  // Выдача перерисовывается и при наборе в поиске: карту каталога пересоздаём вместе с ней.
  function paintResults() {
    var res = document.getElementById('results');
    if (!res) return;
    if (maps.cat) { maps.cat.remove(); maps.cat = null; }
    res.innerHTML = resultsHTML();
    fitLogos(res);
    reveal(res, true);
    mountCatMap();
  }
  function paintChips() {
    var ch = document.getElementById('chips');
    if (!ch) return;
    // В каталоге — плитки направлений, на главной и на карте — строка чипов.
    if (ch.classList.contains('cats')) { ch.innerHTML = tilesHTML(); return; }
    ch.innerHTML = catsHTML();
    chipEdges();
    showActiveChip(true);
  }

  // ---------- chrome (header/footer) ----------
  // Шапка не должна вылезать за край экрана ни на одном языке: казахские подписи
  // длиннее, а на «Лагерях» к логотипу добавляется «× Лагеря». Если строка не
  // помещается, по шагам прячем лишнее: 1 — «× Лагеря» и город, 2 — подпись
  // «Портфолио» (остаётся значок), 3 — значки в меню разделов.
  var fitRaf = 0;
  function fitHeader() {
    var top = document.querySelector('header.top'), row = top && top.querySelector('.top-in');
    if (!row) return;
    top.removeAttribute('data-tight');
    for (var k = 1; k <= 3 && row.scrollWidth > row.clientWidth; k++) top.setAttribute('data-tight', String(k));
  }
  window.addEventListener('resize', function () {
    if (fitRaf) return;
    fitRaf = requestAnimationFrame(function () { fitRaf = 0; fitHeader(); });
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitHeader);
  function renderChrome(r) {
    var T = STR[state.lang];
    document.documentElement.lang = LANGS.filter(function (l) { return l.id === state.lang; })[0].html;
    document.querySelector('[data-logo]').innerHTML = LOGO(28) + (r.screen === 'camps' || r.screen === 'camp'
      ? '<span>Qosyl</span><span class="qx"><i aria-hidden="true">×</i><b>' + esc(T.nav_camps) + '</b></span>'
      : '<span>Qosyl<span class="city"> · ' + (state.lang === 'en' ? 'Astana' : 'Астана') + '</span></span>');
    document.querySelector('[data-logo-big]').innerHTML = LOGO(76);
    document.getElementById('foot-mission').textContent = T.foot_mission;
    document.getElementById('foot-creator').textContent = T.creator;
    document.getElementById('foot-creator-note').textContent = T.creator_note;
    var nav = { 'nav-about': ['about', T.nav_about], 'nav-add': ['join', T.nav_add] };
    Object.keys(nav).forEach(function (id) {
      var a = document.getElementById(id);
      if (!a) return;
      a.textContent = nav[id][1];
      if (r.screen === nav[id][0]) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var langs = document.getElementById('langs');
    langs.setAttribute('aria-label', T.lang_label);
    langs.innerHTML = LANGS.map(function (l, i) {
      if (state.lang === l.id) langs.style.setProperty('--li', i);
      return '<button data-action="lang" data-id="' + l.id + '" aria-pressed="' + (state.lang === l.id) + '" lang="' + l.html + '">' + l.label + '</button>';
    }).join('');
    // Телефон: вместо трёх кнопок одна «🌐 РУ ▾», по нажатию языки плавно выезжают списком,
    // серая подложка переезжает на выбранный (styles.css → .lang-dd). Блок создаём сами,
    // если его нет в разметке.
    var dd = document.getElementById('lang-dd'), li = 0;
    if (!dd) { dd = document.createElement('div'); dd.className = 'lang-dd'; dd.id = 'lang-dd'; langs.parentNode.insertBefore(dd, langs.nextSibling); }
    LANGS.forEach(function (l, i) { if (state.lang === l.id) li = i; });
    dd.classList.remove('open');
    dd.innerHTML = '<button class="lang-tg" type="button" data-action="lang-menu" aria-haspopup="true" aria-expanded="false" aria-controls="lang-pop" aria-label="' + esc(T.lang_label + ': ' + LANGS[li].name) + '">' +
      icon('globe', 18) + '<span>' + LANGS[li].label + '</span>' +
      '<svg class="lang-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<div class="lang-pop" id="lang-pop" role="group" aria-label="' + esc(T.lang_label) + '" style="--li:' + li + '">' + LANGS.map(function (l) {
        return '<button type="button" data-action="lang" data-id="' + l.id + '" aria-pressed="' + (state.lang === l.id) + '" lang="' + l.html + '">' + l.name + '<small>' + l.label + '</small></button>';
      }).join('') + '</div>';
    document.getElementById('foot-note').textContent = T.foot_note;
    document.getElementById('foot-about').textContent = T.nav_about;
    var fp = document.getElementById('foot-privacy'); if (fp) fp.textContent = T.priv_link;
    document.getElementById('foot-map').textContent = T.nav_map;
    document.getElementById('foot-priv').textContent = T.foot_priv;
    // Подвал: контакты проекта, а не личные. Пока их нет — ведём на заявку.
    var fc = document.getElementById('foot-contacts');
    if (fc) fc.innerHTML = (CFG.projectIg ? '<a href="https://instagram.com/' + esc(encodeURIComponent(CFG.projectIg)) + '" target="_blank" rel="noopener">@' + esc(CFG.projectIg) + '</a>' : '') +
      (CFG.projectEmail ? '<a href="mailto:' + esc(CFG.projectEmail) + '">' + esc(CFG.projectEmail) + '</a>' : '') +
      (!CFG.projectIg && !CFG.projectEmail ? '<a href="#/join">' + esc(T.nav_add) + '</a>' : '');
    var pfa = document.getElementById('nav-pf');
    if (pfa) {
      pfa.innerHTML = icon('pf', 17) + '<span>' + esc(T.nav_pf) + '</span>';
      pfa.setAttribute('aria-label', T.nav_pf);
      if (r.screen === 'portfolio') pfa.setAttribute('aria-current', 'page'); else pfa.removeAttribute('aria-current');
    }
    syncSavedNav();
  }

  function pageTitle(r) {
    var T = STR[state.lang], site = T.site;
    if (r.screen === 'club') { var c = findClub(r.id); return c ? c.name[state.lang] + ' — ' + site : site; }
    if (r.screen === 'about') return T.nav_about + ' — ' + site;
    if (r.screen === 'map') return T.map_h1 + ' — ' + site;
    if (r.screen === 'catalog') return T.title_catalog;
    if (r.screen === 'contests') return T.title_contests;
    if (r.screen === 'camps') return T.title_camps;
    if (r.screen === 'camp') { var cp = campBy(r.id); return cp ? tr(cp.title, state.lang) + ' — ' + T.nav_camps + ' · ' + site : T.title_camps; }
    if (r.screen === 'add') return 'Кабинет организатора — ' + site;
    if (r.screen === 'privacy') return T.priv_h + ' — ' + site;
    if (r.screen === 'saved') return T.saved_h + ' — ' + site;
    if (r.screen === 'portfolio') return T.pf_title + ' — ' + site;
    if (r.screen === 'join') return T.join_h1 + ' — ' + site;
    return T.title_home;
  }

  // ---------- движение (motion.js) ----------
  // intro — страница открылась заново: плитки выезжают, буквы раскладываются,
  // точки выпрыгивают. При перерисовке той же страницы (смена языка) всё
  // появляется сразу, а кольцо продолжает с того же угла.
  var FX = window.QOSYL_FX || null;
  // Поле точек за «Конкурсами» — в цветах бренд-блока: тусклые синие точки
  // на тёмно-синем, у курсора и в волне светлеют почти до белого.
  // introDelay — точки начинают выпрыгивать, когда страница уже проступила из синего.
  var DOTS = { introDelay: 140, dotSize: 4, gap: 20, baseColor: '#2C4290', activeColor: '#CFE0FF', proximity: 140, strength: 1, bounce: 0.6, tension: 0.4, returnDuration: 0.8, shockRadius: 320, shockStrength: 5, swell: 0.8, stretch: 0.5, glow: 0.5, fade: 0 };
  var fxLoading = false;
  var barIO = null;
  function mountFX(app, intro) {
    FX = FX || window.QOSYL_FX || null;
    if (!FX) {
      // Браузер мог взять старую index.html из кэша, где ещё нет motion.js, — догружаем сами.
      if (!fxLoading) {
        fxLoading = true;
        var s = document.createElement('script');
        s.src = 'motion.js';
        s.onload = function () { FX = window.QOSYL_FX || null; if (FX) mountFX(document.getElementById('app'), intro); };
        document.head.appendChild(s);
      }
      return;
    }
    var ringEl = app.querySelector('[data-ring]');
    if (ringEl) FX.ring(ringEl, { intro: intro });
    var hero = app.querySelector('.hero-h');
    if (hero) FX.fold(hero, { instant: true });
    var word = app.querySelector('.cs-word');
    if (word) FX.fold(word, { instant: true });
    var ctWord = app.querySelector('.ct-word');
    if (ctWord) FX.fold(ctWord, { instant: true });
    var d = app.querySelector('[data-dots]');
    if (d && FX.dots) FX.dots(d, Object.assign({ intro: intro }, DOTS));
    var dc = app.querySelector('[data-depth]');
    if (dc && FX.depth) FX.depth(dc);
  }

  // Панель фильтров на компьютере прилипает под шапкой. Пока она на своём
  // месте, у неё нет фона; прилипла — кнопки собираются в стеклянную капсулу.
  // Следим прокруткой, а не IntersectionObserver: тот пропускает быстрые
  // прыжки (кнопка «к каталогу», возврат назад) — метка перелетает экран целиком.
  function watchBar(app) {
    if (barIO) { window.removeEventListener('scroll', barIO); barIO = null; }
    var sent = app.querySelector('.cs-sent'), bar = app.querySelector('.cs-bar');
    if (!sent || !bar) return;
    var queued = false;
    function check() {
      queued = false;
      bar.classList.toggle('stuck', sent.getBoundingClientRect().top < 71 && window.innerWidth >= 760);
    }
    barIO = function () { if (!queued) { queued = true; window.requestAnimationFrame(check); } };
    window.addEventListener('scroll', barIO, { passive: true });
    check();
  }

  // ---------- меню разделов ----------
  // «Главная · Каталог · Конкурсы» — таблетки в шапке (на телефоне — внизу
  // экрана). Строим один раз на язык, дальше только двигаем точку (motion.js → pills).
  // Третий элемент — значок раздела: на компьютере он стоит перед подписью (разбор 23.12:
  // меню стало плохо видно), на телефоне значком показана только «Главная».
  var NAV = [['#/', 'nav_home', 'home'], ['#/catalog', 'nav_catalog', 'all'], ['#/contests', 'nav_contests', 'trophy'], ['#/camps', 'nav_camps', 'plane']];
  var NAV_SCREENS = ['home', 'catalog', 'contests', 'camps'];
  var navLang = null, navCtl = [null, null];
  function navIndex(r) {
    if (r.screen === 'home') return 0;
    if (r.screen === 'catalog' || r.screen === 'club' || r.screen === 'map') return 1;
    if (r.screen === 'contests') return 2;
    if (r.screen === 'camps' || r.screen === 'camp') return 3;
    return -1;
  }
  // У «Лагерей» — жёлтый год сезона («Лагеря 2027»): лагеря сейчас в приоритете.
  function navHTML(T, idx) {
    return '<div class="pn-bar"><div class="pn-track"><ul class="pn-list">' + NAV.map(function (n, i) {
      var camp = n[0] === '#/camps';
      var face = '<span class="pn-ic" aria-hidden="true">' + icon(n[2], 18) + '</span><span class="pn-t">' + esc(T[n[1]]) + '</span>' +
        (camp ? '<b class="pn-yr">' + esc(campYear()) + '</b>' : '');
      return '<li class="pn-slot"><a class="pn-item' + (camp ? ' camp' : '') + '" href="' + n[0] + '" data-nav="' + i + '"' + (i === idx ? ' aria-current="page"' : '') + '>' +
        '<span class="pn-fill" aria-hidden="true"></span><span class="pn-face">' + face + '</span>' +
        '<span class="pn-face-alt" aria-hidden="true">' + face + '</span></a></li>';
    }).join('') + '</ul><span class="pn-dot" aria-hidden="true"></span></div></div>';
  }
  function syncNav(r) {
    var T = STR[state.lang], idx = navIndex(r), first = navLang === null;
    FX = FX || window.QOSYL_FX || null;
    ['pnav-h', 'pnav-b'].forEach(function (id, k) {
      var nav = document.getElementById(id);
      if (!nav) return;
      nav.setAttribute('aria-label', T.nav_label);
      if (navLang !== state.lang || !navCtl[k]) {
        if (navCtl[k]) navCtl[k].destroy();
        nav.innerHTML = navHTML(T, idx);
        navCtl[k] = FX && FX.pills ? FX.pills(nav, { active: idx, intro: first }) : null;
      } else {
        Array.prototype.forEach.call(nav.querySelectorAll('[data-nav]'), function (a, i) {
          if (i === idx) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
        });
        navCtl[k].set(idx);
      }
    });
    navLang = state.lang;
  }

  // ---------- конкурсы ----------
  // Олимпиады, стартап-батлы, конференции и программы на ближайшие месяцы.
  // Список лежит в contests.json; прошедшие конкурсы прячутся сами по дате.
  var CONTESTS = LIVE && LIVE.contests && Array.isArray(LIVE.contests.items) ? LIVE.contests : null, contestsLoading = null;
  var CONTESTS_SIG = CONTESTS ? JSON.stringify(CONTESTS) : '';
  // mun — MUN-конференции и дебатные турниры; вид появляется в фильтре, только когда такие конкурсы есть.
  var CT_TYPES = { biz: [82, 'biz'], sci: [212, 'stem'], olymp: [262, 'trophy'], it: [285, 'it'], social: [174, 'vol'], program: [20, 'globe'], mun: [20, 'debate'] };
  function loadContests() {
    if (contestsLoading) return contestsLoading;
    contestsLoading = fetch('contests.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (data) {
        var ok = !!(data && Array.isArray(data.items));
        // Совпало со встроенным в страницу (live-data.js) или сеть подвела — оставляем как есть.
        if (ok && CONTESTS_SIG && JSON.stringify(data) === CONTESTS_SIG) return false;
        if (!ok && CONTESTS) return false;
        CONTESTS = ok ? data : { updated: '', items: [] };
        // Главная уже нарисована без конкурсов — дорисовываем дедлайны на месте.
        if (route().screen === 'home') {
          var hp = document.getElementById('home-pulse'), hs = document.getElementById('hero-side');
          if (hp) { hp.innerHTML = homePulseHTML(); reveal(hp); }
          if (hs) hs.innerHTML = heroSideHTML();
        }
        return true;
      });
    return contestsLoading;
  }
  function tr(v, L) { return v == null ? '' : typeof v === 'string' ? v : (v[L] || v.ru || ''); }
  function dayStart(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function daysTo(iso) {
    var d = dayStart(iso), now = new Date();
    if (!d) return null;
    var t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((d - t) / 86400000);
  }
  // Казахские месяцы — своим списком: часть браузеров не знает их и пишет «M12».
  var KZ_MONTHS = ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'];
  function monthName(d, L) {
    if (L === 'kz') return KZ_MONTHS[d.getMonth()];
    try { return d.toLocaleDateString(L === 'en' ? 'en-GB' : 'ru-RU', { month: 'long' }); } catch (e) { return String(d.getMonth() + 1); }
  }
  function longDate(iso, L, withYear) {
    var d = dayStart(iso);
    if (!d) return iso || '';
    if (L === 'kz') return d.getDate() + ' ' + KZ_MONTHS[d.getMonth()] + (withYear ? ' ' + d.getFullYear() : '');
    var o = { day: 'numeric', month: 'long' };
    if (withYear) o.year = 'numeric';
    try { return d.toLocaleDateString({ ru: 'ru-RU', kz: 'kk-KZ', en: 'en-GB' }[L], o).replace(/\s?г\.$/, ''); }
    catch (e) { return fmtDate(iso, L); }
  }
  function leftText(n, L) {
    var T = STR[L];
    if (n === 0) return T.ct_today;
    if (n === 1) return T.ct_tomorrow;
    if (!pluralRules[L]) pluralRules[L] = new Intl.PluralRules({ ru: 'ru', kz: 'kk', en: 'en' }[L]);
    return T.ct_in.replace('{n}', n).replace('{d}', T['ct_d_' + pluralRules[L].select(n)] || T.ct_d_many);
  }
  // Главная дата карточки — ближайший ещё не прошедший дедлайн. Если приём
  // закрыт, а само событие впереди — показываем событие с пометкой «приём закрыт».
  function ctMain(c) {
    var ds = c.dates || [], i;
    for (i = 0; i < ds.length; i++) if ((ds[i].k === 'reg' || ds[i].k === 'sub') && daysTo(ds[i].d) >= 0) return { k: ds[i].k, d: ds[i].d, n: daysTo(ds[i].d) };
    for (i = 0; i < ds.length; i++) {
      var end = ds[i].to || ds[i].d;
      if ((ds[i].k === 'event' || ds[i].k === 'final') && daysTo(end) >= 0) {
        var closed = ds.some(function (x) { return x.k === 'reg' || x.k === 'sub'; });
        return { k: ds[i].k, d: ds[i].d, to: ds[i].to, n: daysTo(ds[i].d), closed: closed };
      }
    }
    return null;
  }
  function liveContests() {
    if (!CONTESTS) return [];
    return CONTESTS.items.map(function (c) { return { c: c, m: ctMain(c) }; })
      .filter(function (x) { return x.m; })
      .sort(function (a, b) { return (a.m.closed ? 1 : 0) - (b.m.closed ? 1 : 0) || a.m.d.localeCompare(b.m.d); });
  }
  function ctCardHTML(x, L, T) {
    var c = x.c, m = x.m, t = CT_TYPES[c.type] || CT_TYPES.biz;
    var hot = m.closed ? 'closed' : m.n <= 7 ? 'hot' : m.n <= 21 ? 'warm' : 'calm';
    var when = longDate(m.d, L) + (m.to ? ' – ' + longDate(m.to, L) : '');
    var others = (c.dates || []).filter(function (d) { return !(d.k === m.k && d.d === m.d) && daysTo(d.to || d.d) >= 0; }).map(function (d) {
      return T['ct_k_' + d.k] + ' ' + longDate(d.d, L) + (d.to ? ' – ' + longDate(d.to, L) : '');
    });
    var meta = [];
    if (c.who) meta.push('<li>' + icon('users', 15) + esc(tr(c.who, L)) + '</li>');
    if (c.free) meta.push('<li class="free">' + esc(T.f_free) + '</li>');
    else if (c.cost) meta.push('<li>' + icon('tenge', 15) + esc(tr(c.cost, L)) + '</li>');
    if (c.prize) meta.push('<li class="prize">' + icon('trophy', 15) + esc(tr(c.prize, L)) + '</li>');
    var url = safeUrl(c.url);
    return '<article class="ct-card" id="ct-' + esc(c.id) + '" style="--h:' + t[0] + '">' +
      '<div class="ct-card-top"><span class="ct-type">' + icon(t[1], 15) + esc(T['ct_t_' + c.type] || '') + '</span>' +
      (isNewIso(c.added) ? '<span class="ct-new">' + icon('spark', 13) + esc(T.new_badge) + '</span>' : '') +
      (c.where ? '<span class="ct-where">' + icon(/^(онлайн|online)/i.test(tr(c.where, 'ru')) ? 'globe' : 'pin', 14) + esc(tr(c.where, L)) + '</span>' : '') + '</div>' +
      '<h3 class="ct-name">' + esc(tr(c.name, L)) + '</h3>' +
      '<p class="ct-desc">' + esc(tr(c.desc, L)) + '</p>' +
      (meta.length ? '<ul class="ct-meta">' + meta.join('') + '</ul>' : '') +
      (others.length || c.note ? '<p class="ct-extra">' + esc(others.join(' · ')) + (others.length && c.note ? ' · ' : '') + esc(tr(c.note, L)) + '</p>' : '') +
      '<div class="ct-foot"><div class="ct-due due-' + hot + '">' +
      '<span class="ct-due-l">' + esc(m.closed ? T.ct_closed + ' · ' + T['ct_k_' + m.k] : T['ct_k_' + m.k]) + '</span>' +
      '<b>' + esc(when) + '</b>' +
      (m.n >= 0 && !(m.to && m.n < 0) ? '<span class="ct-left">' + esc(leftText(Math.max(0, m.n), L)) + '</span>' : '') + '</div>' +
      '<div class="ct-acts">' +
      (url ? '<a class="ct-go" href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(T.ct_site) + icon('arrow', 15) + '</a>' : '') +
      '<button class="ct-cal" data-action="ct-cal" data-id="' + esc(c.id) + '" aria-expanded="false" aria-controls="ctr-' + esc(c.id) + '" aria-label="' + esc(T.ct_cal + ': ' + tr(c.name, L)) + '" title="' + esc(T.ct_cal) + '">' + icon('bell', 19) + '</button>' +
      '</div></div>' +
      '<div class="ct-rem" id="ctr-' + esc(c.id) + '" hidden>' +
      '<a class="ct-rem-b" href="' + esc(gcalUrl(ctEventOf(c, m, L))) + '" target="_blank" rel="noopener" data-action="ct-gcal" data-id="' + esc(c.id) + '">' + icon('cal', 16) + esc(T.ct_gcal) + '</a>' +
      '<button class="ct-rem-b" data-action="ct-ics" data-id="' + esc(c.id) + '">' + icon('cal', 16) + esc(T.ct_ics) + '</button>' +
      '</div></article>';
  }
  function ctListHTML() {
    var L = state.lang, T = STR[L];
    if (!CONTESTS) return '<div class="ct-wait" role="status">' + esc(T.ct_loading) + '</div>';
    var list = liveContests().filter(function (x) { return state.ctType === 'all' || x.c.type === state.ctType; });
    if (!list.length) return '<div class="ct-wait">' + esc(T.ct_none) + '</div>';
    // Делим по месяцам главной даты: «Декабрь», «Январь 2027» — так видно, что горит.
    var groups = [], cur = null, nowY = new Date().getFullYear();
    list.forEach(function (x) {
      var key = x.m.closed ? 'closed' : x.m.d.slice(0, 7);
      if (!cur || cur.key !== key) { cur = { key: key, items: [] }; groups.push(cur); }
      cur.items.push(x);
    });
    return groups.map(function (g) {
      var head;
      if (g.key === 'closed') head = T.ct_closed_h;
      else {
        var d = dayStart(g.key + '-01');
        head = monthName(d, L);
        head = head.charAt(0).toUpperCase() + head.slice(1) + (d.getFullYear() !== nowY ? ' ' + d.getFullYear() : '');
      }
      return '<section class="ct-month"><h2 class="ct-month-h" data-reveal>' + esc(head) + '<span>' + g.items.length + '</span></h2>' +
        '<div class="ct-grid" data-items>' + g.items.map(function (x) { return ctCardHTML(x, L, T); }).join('') + '</div></section>';
    }).join('');
  }
  function ctTypesHTML() {
    var L = state.lang, T = STR[L], live = liveContests(), cnt = {};
    live.forEach(function (x) { cnt[x.c.type] = (cnt[x.c.type] || 0) + 1; });
    var ids = Object.keys(CT_TYPES).filter(function (k) { return cnt[k]; });
    if (state.ctType !== 'all' && !cnt[state.ctType]) state.ctType = 'all';
    return [['all', T.all, live.length, 262, 'all']].concat(ids.map(function (k) { return [k, T['ct_t_' + k], cnt[k], CT_TYPES[k][0], CT_TYPES[k][1]]; })).map(function (t) {
      return '<button class="ct-chip" data-action="ct-type" data-id="' + t[0] + '" aria-pressed="' + (state.ctType === t[0]) + '" style="--h:' + t[3] + '">' +
        icon(t[4], 16) + esc(t[1]) + '<span>' + t[2] + '</span></button>';
    }).join('');
  }
  function contestsView() {
    var L = state.lang, T = STR[L];
    if (!CONTESTS) loadContests().then(function () { if (route().screen === 'contests') render({ keepScroll: true }); });
    var live = liveContests();
    var open = live.filter(function (x) { return !x.m.closed; });
    var next = open.length ? open.reduce(function (a, b) { return a.m.n <= b.m.n ? a : b; }) : null;
    var free = live.filter(function (x) { return x.c.free; }).length;
    var stats = CONTESTS ? [
      [open.length, T.ct_st_open],
      [next ? next.m.n : '—', next ? T.ct_st_next : T.ct_st_next0],
      [free, T.ct_st_free]
    ] : [];
    return '<div class="ct">' +
      '<div class="ct-bg" aria-hidden="true"><div class="ct-bg-in" data-dots></div></div>' +
      '<section class="ct-top wrap" data-kids>' +
      '<p class="hero-kicker"><span class="pulse"></span>' + esc(CONTESTS && CONTESTS.updated ? T.ct_kicker.replace('{d}', longDate(CONTESTS.updated, L)) : T.ct_kicker0) + '</p>' +
      '<h1 class="ct-h' + (T.ct_word.length > 8 ? ' long' : '') + '"><span class="ct-word">' + esc(T.ct_word) + '</span>' + (CONTESTS ? '<span class="cs-n">' + open.length + '</span>' : '') + '</h1>' +
      '<p class="ct-lead">' + esc(T.ct_lead) + '</p>' +
      (stats.length ? '<ul class="cs-stats ct-stats">' + stats.map(function (s) { return '<li><b>' + s[0] + '</b><span>' + esc(s[1]) + '</span></li>'; }).join('') + '</ul>' : '') +
      '</section>' +
      '<div class="wrap ct-body">' +
      (CONTESTS ? '<div class="ct-types" id="ct-types" role="group" aria-label="' + esc(T.ct_types_lbl) + '" data-kids>' + ctTypesHTML() + '</div>' : '') +
      '<div id="ct-list">' + ctListHTML() + '</div>' +
      '<p class="ct-note">' + icon('shield', 18) + '<span>' + esc(T.ct_note) + ' ' +
      '<a href="https://instagram.com/botagoz07_89" target="_blank" rel="noopener">BalaMap (@botagoz07_89)</a>.</span></p>' +
      followHTML('contests') +
      '<section class="ct-suggest" data-reveal><div><h2>' + esc(T.ct_sug_h) + '</h2><p>' + esc(T.ct_sug_p) + '</p></div>' +
      '<a class="own-btn" href="https://instagram.com/_zhagaparov_" target="_blank" rel="noopener">' + icon('ig', 20) + esc(T.ct_sug_b) + '</a></section>' +
      '</div></div>';
  }
  function repaintContests() {
    var box = document.getElementById('ct-list'), types = document.getElementById('ct-types');
    if (types) types.innerHTML = ctTypesHTML();
    if (!box) return;
    box.innerHTML = ctListHTML();
    reveal(box);
  }
  // «Напомнить»: событие в календаре в день дедлайна. Google Календарь —
  // ссылкой (напомнит по своим настройкам), iPhone и Outlook — файлом .ics
  // с двумя напоминаниями в 9:00: за неделю (если до дедлайна больше недели) и за день.
  function ctEventOf(c, m, L) {
    var T = STR[L], p = function (n) { return n < 10 ? '0' + n : '' + n; };
    var end = dayStart(m.to || m.d);
    end.setDate(end.getDate() + 1);
    var url = safeUrl(c.url);
    return {
      id: c.id, n: m.n,
      title: (m.k === 'event' || m.k === 'final' ? '' : T.ct_dl + ': ') + tr(c.name, L),
      start: m.d.replace(/-/g, ''),
      end: end.getFullYear() + p(end.getMonth() + 1) + p(end.getDate()),
      details: tr(c.desc, L) + (c.note ? '\n' + tr(c.note, L) : '') + (url ? '\n' + url : '') + '\nqosyl.club/#/contests',
      url: url
    };
  }
  function ctEvent(id) {
    var c = CONTESTS && CONTESTS.items.filter(function (x) { return x.id === id; })[0];
    var m = c && ctMain(c);
    return m ? ctEventOf(c, m, state.lang) : null;
  }
  function gcalUrl(ev) {
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(ev.title) +
      '&dates=' + ev.start + '/' + ev.end + '&details=' + encodeURIComponent(ev.details);
  }
  function contestICS(id) {
    var ev = ctEvent(id);
    if (!ev) return;
    function icsText(s) { return String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1'); }
    // У события на весь день отсчёт идёт от полуночи: -PT15H — это 9:00 накануне.
    function alarm(trg) { return ['BEGIN:VALARM', 'TRIGGER:' + trg, 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(ev.title), 'END:VALARM']; }
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Qosyl//Contests//RU', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      'UID:' + ev.id + '-' + ev.start + '@qosyl.club',
      'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'),
      'DTSTART;VALUE=DATE:' + ev.start, 'DTEND;VALUE=DATE:' + ev.end,
      'SUMMARY:' + icsText(ev.title),
      'DESCRIPTION:' + icsText(ev.details),
      (ev.url ? 'URL:' + ev.url : '')]
      .concat(ev.n > 7 ? alarm('-P6DT15H') : [], alarm('-PT15H'), ['END:VEVENT', 'END:VCALENDAR']).filter(Boolean);
    var blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'qosyl-' + ev.id + '.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    statsSend({ path: 'contests/calendar/' + ev.id, title: 'Конкурсы — в календарь: ' + ev.title, event: true });
  }

  // ---------- лагеря ----------
  // Летние поездки за границу от партнёров. Данные — camps.json: организаторы
  // (логотип, Instagram) и программы с фото. Фото меняются правкой одного файла.
  // Это платный раздел, поэтому «Реклама» стоит на каждой карточке и странице.
  // Программа сама пропадает после даты окончания.
  var CAMPS = null, campsLoading = null;
  function loadCamps() {
    if (campsLoading) return campsLoading;
    campsLoading = fetch('camps.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { CAMPS = data && Array.isArray(data.programs) ? data : { updated: '', providers: [], programs: [] }; })
      .catch(function () { CAMPS = { updated: '', providers: [], programs: [] }; });
    return campsLoading;
  }
  function campList() {
    if (!CAMPS) return [];
    return CAMPS.programs.filter(function (p) { return !p.end || daysTo(p.end) >= 0; })
      .sort(function (a, b) { return (a.start || '').localeCompare(b.start || ''); });
  }
  function campBy(slug) { return campList().filter(function (p) { return p.slug === slug; })[0] || null; }
  function campProv(p) { return (CAMPS && CAMPS.providers.filter(function (x) { return x.id === p.provider; })[0]) || { name: '', ig: '' }; }
  // Лето, о котором речь: с сентября — уже следующее.
  function campYear() {
    var p = campList()[0];
    if (p && p.start) return p.start.slice(0, 4);
    var d = new Date();
    return String(d.getMonth() >= 8 ? d.getFullYear() + 1 : d.getFullYear());
  }
  // Шрифт с засечками нужен только здесь — грузим его при первом заходе в раздел.
  var serifOn = false;
  function loadSerif() {
    if (serifOn) return;
    serifOn = true;
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500;1,600&display=swap';
    document.head.appendChild(l);
  }
  function campTileHTML() {
    var T = STR[state.lang];
    return '<a class="cat camp" href="#/camps">' + artSVG('camp') +
      '<span class="cat-txt"><b>' + esc(T.cx_tile_b) + '</b><small>' + esc(T.cx_tile_k.replace('{y}', campYear())) + '</small></span></a>';
  }
  function igLink(h) { return 'https://instagram.com/' + encodeURIComponent(h); }
  // Логотип-обложка на ноутбуке показывается целиком в невысокой полосе, а поля по бокам
  // заливаем цветом левого и правого края картинки — так красный фон JAS остаётся красным.
  // Цвет полей у обложки считаем, когда картинка загрузилась. Слушаем событие на всём
  // документе (load не всплывает, поэтому capture): атрибут onload в разметке запретила бы CSP.
  document.addEventListener('load', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && t.classList.contains('cp-img') && t.classList.contains('fill')) window.QOSYL_edge(t);
    else if (t && t.tagName === 'IMG' && t.parentNode && t.parentNode.classList && t.parentNode.classList.contains('club-cover')) logoFit(t);
  }, true);

  // Обложка карточки на телефоне — квадрат 84×84, а картинки широкие (2:1–2,5:1), и логотипы
  // вроде mymun, JAS и OnSite обрезались по бокам (23.12). Находим на картинке сам логотип —
  // по резким краям: мягкие градиенты фона и сетка mymun резких краёв не дают — и ставим его
  // целиком по центру квадрата. Поля сверху и снизу заливаем цветом верхнего и нижнего края
  // картинки. Работает только
  // в телефонной раскладке (styles.css → .club-cover.logo-fit); фото оставляем как есть.
  var logoFits = {};
  function measureLogo(img) {
    try {
      var a = img.naturalWidth / img.naturalHeight;
      if (!a || !isFinite(a)) return null;
      var w = a >= 1 ? 160 : Math.max(16, Math.round(160 * a)), h = a >= 1 ? Math.max(16, Math.round(160 / a)) : 160;
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, w, h);
      var d = cx.getImageData(0, 0, w, h).data;
      var xs = [], ys = [], x, y, i, r, b;
      for (y = 2; y < h - 3; y++) for (x = 2; x < w - 3; x++) {
        i = (y * w + x) * 4; r = i + 4; b = i + w * 4;
        if (Math.max(Math.abs(d[i] - d[r]) + Math.abs(d[i + 1] - d[r + 1]) + Math.abs(d[i + 2] - d[r + 2]),
          Math.abs(d[i] - d[b]) + Math.abs(d[i + 1] - d[b + 1]) + Math.abs(d[i + 2] - d[b + 2])) > 60) { xs.push(x); ys.push(y); }
      }
      if (xs.length < 24) return null;
      var num = function (p, q) { return p - q; };
      xs.sort(num); ys.sort(num);
      var at = function (arr, p) { return arr[Math.min(arr.length - 1, Math.floor(arr.length * p))]; };
      var box = { a: a, x0: at(xs, 0.01) / w, x1: (at(xs, 0.99) + 1) / w, y0: at(ys, 0.01) / h, y1: (at(ys, 0.99) + 1) / h };
      // Почти вся картинка в резких краях — это фото, а не логотип: пусть заполняет квадрат.
      if (box.x1 - box.x0 > 0.88 && box.y1 - box.y0 > 0.88) return null;
      var line = function (fx, fy, n) {
        var s = [0, 0, 0, 0];
        for (var k = 0; k < n; k++) { var j = fy(k) * w * 4 + fx(k) * 4; s[0] += d[j]; s[1] += d[j + 1]; s[2] += d[j + 2]; s[3] += d[j + 3]; }
        // Прозрачные края (PNG) — не заливаем, остаётся обычный фон карточки.
        return s[3] / n < 250 ? '' : 'rgb(' + Math.round(s[0] / n) + ',' + Math.round(s[1] / n) + ',' + Math.round(s[2] / n) + ')';
      };
      box.c1 = a >= 1 ? line(function (k) { return k; }, function () { return 1; }, w) : line(function () { return 1; }, function (k) { return k; }, h);
      box.c2 = a >= 1 ? line(function (k) { return k; }, function () { return h - 2; }, w) : line(function () { return w - 2; }, function (k) { return k; }, h);
      return box;
    } catch (e) { return null; }
  }
  function logoFit(img) {
    var cover = img.parentNode, src = img.currentSrc || img.src;
    if (!cover || !src || !img.naturalWidth) return;
    var f = logoFits[src];
    if (f === undefined) f = logoFits[src] = measureLogo(img);
    if (!f) return;
    // Квадрат со стороной 1: картинка вписана целиком (contain), ищем масштаб k, при котором
    // логотип занимает до 88% ширины и до 74% высоты квадрата, и сдвиг, ставящий его в центр
    // квадрата. Широкие надписи так крупнее, а высокие эмблемы не упираются в края.
    var cw = Math.min(1, f.a), ch = Math.min(1, 1 / f.a);
    var bw = (f.x1 - f.x0) * cw, bh = (f.y1 - f.y0) * ch;
    var bcx = (1 - cw) / 2 + (f.x0 + f.x1) / 2 * cw, bcy = (1 - ch) / 2 + (f.y0 + f.y1) / 2 * ch;
    var k = Math.max(1, Math.min(0.88 / bw, 0.74 / bh, 3.2));
    img.style.setProperty('--lk', k.toFixed(3));
    img.style.setProperty('--lx', (-k * (bcx - 0.5) * 100).toFixed(2) + '%');
    img.style.setProperty('--ly', (-k * (bcy - 0.5) * 100).toFixed(2) + '%');
    img.classList.add('logo-fit');
    if (f.c1 && f.c2) {
      cover.style.setProperty('--lbg', 'linear-gradient(' + (f.a >= 1 ? 180 : 90) + 'deg, ' + f.c1 + ' 50%, ' + f.c2 + ' 50%)');
      cover.classList.add('logo-bg');
    }
  }
  // Картинки из кэша могли загрузиться раньше, чем карточку вставили, — досчитываем их.
  function fitLogos(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('.club-cover > img:not(.logo-fit)'), function (im) {
      if (im.complete && im.naturalWidth) logoFit(im);
    });
  }
  window.QOSYL_edge = function (img) {
    try {
      var w = 24, h = 16, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, w, h);
      var d = cx.getImageData(0, 0, w, h).data;
      var alpha = 0;
      var avg = function (x) {
        var r = 0, g = 0, b = 0;
        for (var y = 0; y < h; y++) { var i = (y * w + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; alpha += d[i + 3]; }
        return 'rgb(' + Math.round(r / h) + ',' + Math.round(g / h) + ',' + Math.round(b / h) + ')';
      };
      var left = avg(0), right = avg(w - 1);
      // Браузер не отдал пиксели (пустой холст) — оставляем обычный фон, а не чёрные поля.
      if (alpha < h * 2 * 200) return;
      img.parentNode.style.background = 'linear-gradient(90deg, ' + left + ' 50%, ' + right + ' 50%)';
    } catch (e) { /* картинка с чужого сайта — оставляем обычный фон */ }
  };
  // Первое сообщение организатору сообщества: «Я от Qosyl… хочу присоединиться к «Название»».
  // Одна и та же фраза во всех кнопках WhatsApp и в тексте для Instagram и Telegram — так считаем, сколько людей нашли сообщество.
  function clubGreet(c, L) {
    var T = STR[L], n = c && c.name ? (c.name[L] || c.name.ru || '') : '';
    if (!n) return T.greet.replace(/ «\{n\}» қауымдастығына| «\{n\}»| “\{n\}”/, '');
    // Шаблон сам берёт название в кавычки. Кавычки внутри названия («Tanym», «Арландар»)
    // меняем на „…“ (в английском на ‘…’), иначе выходит ««Арландар» футбол клубы».
    var q = L === 'en' ? ['‘', '’'] : ['„', '“'];
    return T.greet.replace('{n}', n.replace(/«/g, q[0]).replace(/»/g, q[1]));
  }
  // Первое сообщение организатору всегда начинается с «я от Qosyl» — чтобы было видно, откуда пришёл человек.
  function campGreet(p, L) {
    var T = STR[L];
    if (!p) return T.cx_greet_all;
    return T.cx_greet.replace('{t}', tr(p.title, L)).replace(p.wa_word ? '{w}' : ' — {w}', p.wa_word || '');
  }
  function waLink(p, L) {
    return 'https://wa.me/' + String(p.wa || '').replace(/\D/g, '') + '?text=' + encodeURIComponent(campGreet(p, L));
  }
  function campCardHTML(p, L, T) {
    var prov = campProv(p);
    // card_n — сколько фото листается на карточке (вместе с обложкой), по умолчанию 4.
    var shots = [{ src: p.cover, pos: p.cover_pos }].concat((p.photos || []).filter(function (x) { return x.src !== p.cover; }).slice(0, Math.max(0, (p.card_n || 4) - 1)));
    var tag = tr(p.tag, L) + (p.age ? ' · ' + T.cx_age.replace('{a}', p.age) : '');
    return '<a class="cc" href="#/camps/' + esc(p.slug) + '" data-id="' + esc(p.slug) + '" data-n="' + shots.length + '" aria-label="' + esc(T.cx_open + ': ' + tr(p.title, L)) + '">' +
      '<span class="cc-ph">' + shots.map(function (s, i) {
        return '<img ' + (i ? 'data-src' : 'src') + '="' + esc(s.src) + '" alt="" decoding="async"' + (s.pos ? ' style="object-position:' + esc(s.pos) + '"' : '') + (i ? '' : ' class="on"') + '>';
      }).join('') + '</span>' +
      '<span class="cc-bars" aria-hidden="true">' + shots.map(function (s, i) { return '<i' + (i ? '' : ' class="run"') + '></i>'; }).join('') + '</span>' +
      '<span class="cc-top">' + (prov.ig ? '<span class="cc-ig">' + icon('ig', 15) + '@' + esc(prov.ig) + '</span>' : '<span></span>') + '<span class="cc-ad">' + esc(T.cx_ad) + '</span></span>' +
      '<span class="cc-txt">' + (p.new ? '<span class="cc-new">' + esc(T.cx_new) + '</span>' : '') +
      '<span class="cc-eb">' + esc(tag) + '</span><span class="cc-t">' + esc(tr(p.title, L)) + '</span>' +
      '<span class="cc-meta">' + esc(tr(p.dates, L) + ' · ' + tr(p.len, L)) + '</span>' +
      '<span class="cc-row"><span class="cc-price">' + esc(p.price) + '<small>' + esc(tr(p.price_note, L)) + '</small></span><span class="cc-go">' + icon('arrow', 20) + '</span></span></span></a>';
  }
  // Частые вопросы родителей — только из данных camps.json: цена и что отдельно,
  // кто рядом с детьми (поле care), возраст. Чего в данных нет — не пишем.
  // «Перелёт, страховка…» → «перелёт, страховка…» внутри фразы; «SIM-карта» не трогаем.
  function lowFirst(t) {
    var a = t.charAt(0), b = t.charAt(1);
    return a !== a.toLowerCase() && b === b.toLowerCase() ? a.toLowerCase() + t.slice(1) : t;
  }
  function campFaqHTML(list, L, T) {
    var qa = [];
    qa.push([T.cxq_cost, list.map(function (p) {
      var ex = (tr(p.exc, L) || []).map(lowFirst);
      return '<p><b>' + esc(tr(p.title, L)) + '</b> — ' + esc(p.price + ' ' + tr(p.price_note, L)) +
        (ex.length ? '. ' + esc(T.cxq_extra + ': ' + ex.join('; ')) : '') + '.</p>';
    }).join('')]);
    var care = list.filter(function (p) { return tr(p.care, L); });
    if (care.length) qa.push([T.cxq_care, care.map(function (p) {
      return '<p><b>' + esc(tr(p.title, L)) + ':</b> ' + esc(lowFirst(tr(p.care, L))) + '.</p>';
    }).join('')]);
    var aged = list.filter(function (p) { return String(p.age || '').trim(); });
    if (aged.length) qa.push([T.cxq_age, aged.map(function (p) {
      return '<p><b>' + esc(tr(p.title, L)) + '</b> — ' + esc(T.cx_age.replace('{a}', p.age)) + '.</p>';
    }).join('') + (aged.length < list.length ? '<p>' + esc(T.cxq_age_rest) + '</p>' : '')]);
    qa.push([T.cxq_how, '<p>' + esc(T.cxq_how_p) + '</p>']);
    return '<section class="cx-faq wrap" data-reveal><h2 class="cx-faq-h">' + esc(T.cxq_h) + '</h2>' +
      qa.map(function (x) { return '<details><summary>' + esc(x[0]) + '</summary><div class="cx-faq-a">' + x[1] + '</div></details>'; }).join('') +
      '</section>';
  }
  function campsView() {
    var L = state.lang, T = STR[L];
    loadSerif();
    if (!CAMPS) loadCamps().then(function () { if (route().screen === 'camps') render({ keepScroll: true }); });
    var list = campList(), body, fine = '';
    if (!CAMPS) body = '<div class="ct-wait" role="status">' + esc(T.cx_loading) + '</div>';
    else if (!list.length) body = '<div class="ct-wait">' + esc(T.cx_none) + '</div>';
    else {
      // Карточки собраны по организаторам: у каждого свой логотип и Instagram.
      var order = [];
      list.forEach(function (p) { if (order.indexOf(p.provider) < 0) order.push(p.provider); });
      // Мелкий текст (пометка о рекламе, авторы фото) — в самом низу, под заголовком страницы.
      fine = order.map(function (id) {
        var prov = campProv({ provider: id }), items = list.filter(function (p) { return p.provider === id; });
        return '<p class="cx-note">' + esc(T.cx_note.replace('{p}', prov.name).replace('{d}', longDate(CAMPS.updated, L, true))) + '</p>' +
          items.filter(function (p) { return p.cover_credit && p.credit; }).map(function (p) { return '<p class="cd-credit">' + esc(tr(p.credit, L)) + '</p>'; }).join('');
      }).join('');
      // С 22.12.2026 по просьбе Дамира: вместо «Куда поедем летом» главный заголовок —
      // «Летние программы от [логотип]» и рядом их Instagram. «Лето, которое запомнится» под карточками — h2.
      // Если организаторов станет несколько, у каждого свой h2, а общий h1 — только для экранных чтецов.
      var one = order.length === 1, hT = one ? 'h1' : 'h2', words = T.cx_from.split('{p}');
      body = (one ? '' : '<h1 class="sr-only">' + esc(T.cx_sec_h) + '</h1>') +
        order.map(function (id) {
          var prov = campProv({ provider: id }), items = list.filter(function (p) { return p.provider === id; });
          var pre = words[0].trim(), post = (words[1] || '').trim();
          // Логотип стоит рядом с заголовком, а не внутри: так на телефоне логотип и Instagram встают в одну строку.
          // Имя организатора есть в самом заголовке для экранных чтецов (sr-only), картинка для них скрыта.
          // В казахском имя идёт первым («StudyMe жазғы бағдарламалары») — тогда логотип ставим перед текстом (cx-from-lead).
          var mark = prov.logo ? '<img class="cx-logo" src="' + esc(prov.logo) + '" alt="" aria-hidden="true" width="834" height="236">' : '<b class="cx-logo" aria-hidden="true">' + esc(prov.name) + '</b>';
          return '<section class="cx-prov">' +
            '<div class="cx-from' + (pre ? '' : ' cx-from-lead') + '" data-reveal><' + hT + ' class="cx-fh">' +
            (pre ? esc(pre) + ' ' : '') + '<span class="sr-only">' + esc(prov.name) + '</span>' + (post ? ' ' + esc(post) : '') +
            '</' + hT + '>' + mark +
            (prov.ig ? '<a class="cx-ig" href="' + esc(igLink(prov.ig)) + '" target="_blank" rel="noopener" data-track="camp-ig">' + icon('ig', 17) + '@' + esc(prov.ig) + '</a>' : '') +
            (prov.about ? '<small>' + esc(tr(prov.about, L)) + '</small>' : '') + '</div>' +
            '<div class="cx-grid" data-items>' + items.map(function (p) { return campCardHTML(p, L, T); }).join('') + '</div></section>';
        }).join('');
    }
    // С 22.12.2026 по просьбе Дамира: без «неба» с огоньками, сначала карточки,
    // а заголовок «Лето, которое запомнится» с текстом — под ними.
    return '<div class="cx">' +
      '<div class="wrap cx-body">' + body + '</div>' +
      '<section class="cx-top wrap" data-kids>' +
      '<p class="cx-eb">' + esc(T.cx_kicker) + ' · <b>' + esc(T.cx_summer.replace('{y}', campYear())) + '</b></p>' +
      // Пока карточек нет (загрузка или пусто), главным заголовком страницы остаётся этот.
      (list.length && CAMPS ? '<h2 class="cx-h">' + esc(T.cx_h1a) + ' <em>' + esc(T.cx_h1b) + '</em></h2>'
        : '<h1 class="cx-h">' + esc(T.cx_h1a) + ' <em>' + esc(T.cx_h1b) + '</em></h1>') +
      '<p class="cx-lead">' + esc(T.cx_lead) + '</p></section>' +
      (list.length && CAMPS ? campFaqHTML(list, L, T) : '') +
      (fine ? '<div class="wrap cx-fine">' + fine + '</div>' : '') + '</div>';
  }
  function campView(slug) {
    var L = state.lang, T = STR[L];
    loadSerif();
    if (!CAMPS) {
      loadCamps().then(function () { if (route().screen === 'camp') render({ keepScroll: true }); });
      return '<div class="cx"><div class="wrap cx-body"><div class="ct-wait" role="status">' + esc(T.cx_loading) + '</div></div></div>';
    }
    var p = campBy(slug);
    if (!p) return campsView();
    var prov = campProv(p), wa = waLink(p, L);
    var gal = (p.photos || []).map(function (x, i) {
      return '<figure class="dc-card"><img src="' + esc(x.src) + '" alt="' + esc(tr(x.cap, L)) + '" loading="' + (i < 3 ? 'eager' : 'lazy') + '" decoding="async"' + (x.pos ? ' style="object-position:' + esc(x.pos) + '"' : '') + ' draggable="false">' +
        '<span class="dc-tint"></span>' + (x.cap ? '<figcaption>' + esc(tr(x.cap, L)) + '</figcaption>' : '') + '</figure>';
    }).join('');
    var dots = (p.photos || []).map(function (x, i) {
      return '<button type="button" class="dc-dot" data-i="' + i + '" aria-label="' + esc(T.cx_photo.replace('{n}', i + 1)) + '"></button>';
    }).join('');
    var list = function (arr, cls) { return '<ul class="' + cls + '">' + (arr || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'; };
    return '<div class="cd">' +
      '<section class="cd-hero">' +
      '<img class="cd-hero-img" src="' + esc(p.hero || p.cover) + '" alt=""' + (p.hero_pos ? ' style="object-position:' + esc(p.hero_pos) + '"' : '') + '>' +
      '<div class="wrap cd-hero-in">' +
      '<div class="cd-bar"><a class="cd-back" href="#/camps">' + icon('arrow', 16) + esc(T.cx_back) + '</a>' +
      '<span class="cd-badge"><span>' + esc(T.cx_ad) + '</span>' + (prov.logo ? '<img src="' + esc(prov.logo) + '" alt="' + esc(prov.name) + '" height="34">' : '') + '</span></div>' +
      '<div class="cd-txt" data-kids>' +
      (p.new ? '<span class="cc-new">' + esc(T.cx_new) + '</span>' : '') +
      '<p class="cx-eb">' + esc(tr(p.where, L)) + '</p>' +
      '<h1 class="cd-h">' + esc(tr(p.title, L)) + '</h1>' +
      '<p class="cd-lead">' + esc(tr(p.lead, L)) + '</p>' +
      '<div class="cd-btns"><a class="cd-b1" href="' + esc(wa) + '" target="_blank" rel="noopener" data-track="camp-wa">' + icon('wa', 20) + esc(T.cx_wa) + '</a>' +
      '<button type="button" class="cd-b2" data-action="camp-lead-go" data-track="camp-lead-open">' + icon('talk', 19) + esc(T.cx_lead_b) + '</button>' +
      (prov.ig ? '<a class="cd-b2" href="' + esc(igLink(prov.ig)) + '" target="_blank" rel="noopener" data-track="camp-ig">' + icon('ig', 19) + '@' + esc(prov.ig) + '</a>' : '') +
      '</div></div></div></section>' +
      '<div class="cd-stats"><ul class="wrap" data-kids>' + (p.stats || []).map(function (s) {
        return '<li><b>' + esc(tr(s.b, L)) + '</b><span>' + esc(tr(s.s, L)) + '</span></li>';
      }).join('') + '</ul></div>' +
      '<div class="wrap cd-body">' +
      (gal ? '<section class="cd-sec"><div class="cd-sec-h" data-kids><div><p class="cx-eb">' + esc(T.cx_gal_k) + '</p><h2 class="cx-h2">' + esc(T.cx_gal_h) + '</h2></div><p class="cd-hint">' + esc(T.cx_gal_hint) + '</p></div>' +
        '<div class="dc" data-depth data-reveal tabindex="0" role="group" aria-roledescription="carousel" aria-label="' + esc(T.cx_gal_h) + '">' +
        '<div class="dc-stage">' + gal + '</div>' +
        '<button type="button" class="dc-arr dc-prev" aria-label="' + esc(T.cx_prev) + '">' + icon('arrow', 20) + '</button>' +
        '<button type="button" class="dc-arr dc-next" aria-label="' + esc(T.cx_next) + '">' + icon('arrow', 20) + '</button>' +
        '<div class="dc-dots">' + dots + '</div></div></section>' : '') +
      ((p.route || []).length ? '<section class="cd-sec" id="cd-route"><div class="cd-sec-h" data-kids><div><p class="cx-eb">' + esc(T.cx_route_k) + '</p><h2 class="cx-h2">' + esc(tr(p.route_h, L)) + '</h2></div></div>' +
        '<ol class="cd-route" data-kids style="--n:' + p.route.length + '">' + p.route.map(function (r) {
          return '<li><b>' + esc(tr(r.c, L)) + '</b><span>' + esc(tr(r.w, L)) + '</span></li>';
        }).join('') + '</ol>' +
        ((p.highlights || []).length ? '<div class="cd-hl" data-items>' + p.highlights.map(function (h) {
          return '<figure><img src="' + esc(h.src) + '" alt="" loading="lazy" decoding="async"><figcaption><small>' + esc(tr(h.k, L)) + '</small><b>' + esc(tr(h.t, L)) + '</b></figcaption></figure>';
        }).join('') + '</div>' : '') +
        (p.credit ? '<p class="cd-credit">' + esc(tr(p.credit, L)) + '</p>' : '') + '</section>' : '') +
      '<section class="cd-sec"><div class="cd-sec-h" data-kids><div><p class="cx-eb">' + esc(T.cx_price_k) + '</p><h2 class="cx-h2">' + esc(T.cx_price_h.replace('{p}', p.price)) + '</h2></div></div>' +
      '<div class="cd-inc" data-kids><div><h3>' + esc(T.cx_inc) + '</h3>' + list(tr(p.inc, L), 'yes') + '</div>' +
      '<div><h3>' + esc(T.cx_exc) + '</h3>' + list(tr(p.exc, L), 'no') +
      (p.know ? '<div class="cd-know"><b>' + esc(T.cx_know) + '</b><p>' + esc(tr(p.know, L)) + '</p></div>' : '') + '</div></div></section>' +
      // С 22.12.2026: «спросите у того, кто ездил» — Дамир ездил со StudyMe в Европу и Англию (поле peer в camps.json).
      // Только Instagram, без телефона; партнёрство с организатором названо прямо в тексте.
      (p.peer ? '<section class="cd-peer" data-reveal><div><h2>' + esc(T.cx_peer_h) + '</h2><p>' + esc(T.cx_peer_p.replace(/\{p\}/g, prov.name)) + '</p></div>' +
        '<a class="cd-b2" href="' + esc(igLink(p.peer)) + '" target="_blank" rel="noopener" data-track="camp-peer">' + icon('ig', 19) + esc(T.cx_peer_b) + '</a></section>' : '') +
      campLeadHTML(p, prov, T) +
      '<section class="cd-cta" data-reveal><div><h2>' + esc(T.cx_cta_h) + '</h2><p>' + esc(T.cx_cta_p.replace('{w}', p.wa_word || '').replace('{p}', prov.name)) + '</p></div>' +
      '<div class="cd-btns"><a class="cd-b1" href="' + esc(wa) + '" target="_blank" rel="noopener" data-track="camp-wa">' + icon('wa', 20) + esc(T.cx_wa) + '</a>' +
      (prov.ig ? '<a class="cd-b2" href="' + esc(igLink(prov.ig)) + '" target="_blank" rel="noopener" data-track="camp-ig">' + icon('ig', 19) + '@' + esc(prov.ig) + '</a>' : '') + '</div></section>' +
      '<p class="cx-note">' + esc(T.cx_note.replace('{p}', prov.name).replace('{d}', longDate(CAMPS.updated, L, true))) + '</p>' +
      '</div></div>';
  }
  // Заявка «перезвоните мне» на странице программы — для родителей, которые не хотят писать сами.
  // Если в config.js заполнена форма для заявок (campLead), заявка уходит в Google Форму,
  // а оттуда — в таблицу и на почту. Пока её нет — та же заявка открывается в WhatsApp организатора.
  function campLeadHTML(p, prov, T) {
    var opt = function (v, t) { return '<option value="' + esc(v) + '">' + esc(t) + '</option>'; };
    return '<section class="cd-req" id="cd-req" data-reveal>' +
      '<div class="cl-txt"><h2>' + esc(T.cx_lead_h) + '</h2><p>' + esc(T.cx_lead_p.replace('{p}', prov.name)) + '</p></div>' +
      '<form class="cl-form" data-camp-lead="' + esc(p.slug) + '" data-t0="' + Date.now() + '" novalidate>' +
      '<div class="cl-row">' +
      '<label class="cl-f"><span>' + esc(T.cx_lead_name) + '</span><input name="name" type="text" autocomplete="name" maxlength="80"></label>' +
      '<label class="cl-f"><span>' + esc(T.cx_lead_tel) + '</span><input name="tel" type="tel" inputmode="tel" autocomplete="tel" maxlength="30" placeholder="+7 7__ ___ __ __"></label></div>' +
      '<div class="cl-row">' +
      '<label class="cl-f"><span>' + esc(T.cx_lead_age) + '</span><select name="age">' +
        ['', '12', '13', '14', '15', '16', '17', '18'].map(function (a) { return opt(a, a || '—'); }).join('') + '</select></label>' +
      '<label class="cl-f"><span>' + esc(T.cx_lead_time) + '</span><select name="time">' +
        T.cx_lead_times.map(function (t) { return opt(t, t); }).join('') + '</select></label></div>' +
      '<label class="cl-f"><span>' + esc(T.cx_lead_q) + '</span><textarea name="q" rows="3" maxlength="600"></textarea></label>' +
      '<label class="hp" aria-hidden="true">Website<input name="hp" type="text" tabindex="-1" autocomplete="off"></label>' +
      '<label class="cl-ok"><input name="ok" type="checkbox"><span>' + esc(T.cx_lead_ok.replace('{p}', prov.name)) + '</span></label>' +
      '<a class="priv-link" href="#/privacy" target="_blank" rel="noopener">' + esc(T.priv_more) + '</a>' +
      '<p class="cl-err" role="alert" hidden></p>' +
      '<button class="cd-b1 cl-send" type="submit">' + esc(T.cx_lead_send) + '</button>' +
      '</form></section>';
  }

  // Откуда пришёл человек: метка ?ref=… в ссылке (tiktok, chat, school1) или сайт-источник.
  function leadSource() {
    var out = [];
    try { var ref = new URLSearchParams(window.location.search).get('ref'); if (ref) out.push(ref); } catch (e) {}
    try { if (document.referrer) { var h = new URL(document.referrer).host; if (h && h !== window.location.host) out.push(h); } } catch (e) {}
    return out.join(' · ');
  }

  function campLeadSubmit(f) {
    var L = state.lang, T = STR[L], p = campBy(f.getAttribute('data-camp-lead'));
    if (!p || f.getAttribute('data-busy')) return;
    var prov = campProv(p), box = f.querySelector('.cl-err'), btn = f.querySelector('.cl-send');
    var v = function (n) { var el = f.elements[n]; return el ? String(el.value || '').trim() : ''; };
    var d = { name: v('name'), tel: v('tel'), age: v('age'), time: v('time'), q: v('q') };
    var err = !d.name ? [T.cx_lead_e_name, 'name']
      : d.tel.replace(/\D/g, '').length < 10 ? [T.cx_lead_e_tel, 'tel']
      : !f.elements.ok.checked ? [T.cx_lead_e_ok, 'ok'] : null;
    if (err) { box.textContent = err[0]; box.hidden = false; f.elements[err[1]].focus(); return; }
    box.hidden = true;
    var done = function () { campLeadDone(f, T.cx_lead_done_h, T.cx_lead_done_p.replace('{p}', prov.name).replace('{t}', d.tel)); };
    // Скрытое поле заполняют только роботы: делаем вид, что всё отправилось.
    if (v('hp')) { done(); return; }
    // Человек не успеет заполнить форму быстрее пары секунд, а бот отправляет сразу.
    if (Date.now() - Number(f.getAttribute('data-t0') || 0) < TOO_FAST) { toast(T.too_fast); return; }
    var C = CFG.campLead;
    if (C && C.action && C.entries && window.fetch) {
      var E = C.entries, q = new URLSearchParams();
      q.append(E.program, tr(p.title, 'ru'));
      q.append(E.name, d.name);
      q.append(E.tel, d.tel);
      q.append(E.age, d.age);
      q.append(E.time, d.time);
      q.append(E.q, d.q);
      q.append(E.lang, L);
      q.append(E.src, leadSource());
      q.append(E.consent, 'Да');
      f.setAttribute('data-busy', '1');
      btn.disabled = true; btn.textContent = T.cx_lead_sending;
      // Ответ Google прочитать нельзя (no-cors) — успех, если запрос ушёл без сетевой ошибки.
      fetch(C.action, { method: 'POST', mode: 'no-cors', body: q }).then(function () {
        statsSend({ path: 'contact/camp-lead/camps-' + p.slug, title: 'Лагеря ' + p.slug + ' — заявка', event: true });
        done();
      }, function () {
        f.removeAttribute('data-busy');
        btn.disabled = false; btn.textContent = T.cx_lead_send;
        box.textContent = T.cx_lead_e_fail; box.hidden = false;
      });
      return;
    }
    // Формы для заявок пока нет — та же заявка уходит в WhatsApp организатора.
    var M = T.cx_lead_m, msg = [T.cx_lead_msg.replace('{t}', tr(p.title, L)), M[0] + ': ' + d.name, M[1] + ': ' + d.tel]
      .concat(d.age ? [M[2] + ': ' + d.age] : []).concat(d.time ? [M[3] + ': ' + d.time] : []).concat(d.q ? ['', d.q] : []).join('\n');
    statsSend({ path: 'contact/camp-lead-wa/camps-' + p.slug, title: 'Лагеря ' + p.slug + ' — заявка в WhatsApp', event: true });
    window.open('https://wa.me/' + String(p.wa || '').replace(/\D/g, '') + '?text=' + encodeURIComponent(msg), '_blank', 'noopener');
    campLeadDone(f, T.cx_lead_wa_h, T.cx_lead_wa_p.replace('{p}', prov.name));
  }

  function campLeadDone(f, h, txt) {
    var div = document.createElement('div');
    div.className = 'cl-done';
    div.setAttribute('role', 'status');
    div.setAttribute('tabindex', '-1');
    div.innerHTML = '<span class="cl-ic">' + icon('check', 24) + '</span><b>' + esc(h) + '</b><p>' + esc(txt) + '</p>';
    f.parentNode.replaceChild(div, f);
    div.focus({ preventScroll: true });
  }

  // Фото в карточках листаются сами, как сторис, пока карточка на экране и на
  // неё не навели: первое (обложка) держится 10 с — в 2,5 раза дольше, остальные
  // по 4 с. Полоска сверху на это время замирает. Остальные фото грузятся,
  // когда карточка видна.
  var CAMP_FIRST = 10000, CAMP_NEXT = 4000;
  var campTimer = null, campIO = null;
  function stopCamps() {
    if (campTimer) { clearInterval(campTimer); campTimer = null; }
    if (campIO) { campIO.disconnect(); campIO = null; }
  }
  function mountCamps(app) {
    stopCamps();
    var cards = Array.prototype.slice.call(app.querySelectorAll('.cc[data-n]'));
    if (!cards.length) return;
    function wake(c) {
      Array.prototype.forEach.call(c.querySelectorAll('img[data-src]'), function (im) { im.src = im.getAttribute('data-src'); im.removeAttribute('data-src'); });
    }
    function show(c, i) {
      var ims = c.querySelectorAll('.cc-ph img'), bars = c.querySelectorAll('.cc-bars i');
      c._i = i;
      for (var k = 0; k < ims.length; k++) {
        ims[k].classList.toggle('on', k === i);
        bars[k].className = k < i ? 'done' : k === i ? 'run' : '';
      }
    }
    if (FX && FX.reduced) { cards.forEach(function (c) { c.classList.add('still'); }); return; }
    cards.forEach(function (c) { c._i = 0; c._vis = false; c._t = 0; });
    if ('IntersectionObserver' in window) {
      campIO = new IntersectionObserver(function (es) {
        es.forEach(function (en) { en.target._vis = en.isIntersecting; if (en.isIntersecting) wake(en.target); });
      }, { threshold: 0.3 });
      cards.forEach(function (c) { campIO.observe(c); });
    } else cards.forEach(function (c) { c._vis = true; wake(c); });
    var last = Date.now();
    campTimer = setInterval(function () {
      var now = Date.now(), dt = Math.min(now - last, 1000);
      last = now;
      cards.forEach(function (c) {
        // Фото стоят, пока карточку не видно, на неё навели мышь или на ней фокус с клавиатуры.
        var hold = !c._vis || c.matches(':hover') || c.matches(':focus-visible');
        c.classList.toggle('paused', hold);
        var n = +c.getAttribute('data-n');
        if (hold || n < 2) return;
        c._t += dt;
        if (c._t >= (c._i === 0 ? CAMP_FIRST : CAMP_NEXT)) { c._t = 0; show(c, (c._i + 1) % n); }
      });
    }, 200);
  }

  // ---------- render ----------
  var lastKey = null;
  function render(opts) {
    var r = route();
    var key = r.screen + '/' + (r.id || '');
    var changedPage = key !== lastKey;
    lastKey = key;
    if (changedPage) { state.pin = null; state.linkCopied = false; state.shown = PAGE; state.view = 'list'; if (r.screen !== 'add') state.justSaved = null; }
    if (changedPage && r.screen === 'contests') { state.ctFocus = r.id || null; if (r.id) state.ctType = 'all'; }

    destroyMaps();
    stopCamps();
    if (FX) FX.reset();
    if (changedPage) fpOpen = false;
    renderChrome(r);
    syncNav(r);
    fitHeader();
    document.documentElement.setAttribute('data-screen', r.screen);
    var pc = r.screen === 'club' && findClub(r.id);
    if (pc) document.documentElement.style.setProperty('--page-h', hueOf(pc.cat));
    document.documentElement.setAttribute('data-card-theme', (pc && /^[a-z]+$/.test(pc.theme || '') && pc.theme) || '');
    var app = document.getElementById('app');
    // Прямая ссылка «подтвердить/дополнить карточку»: каталог мог догрузиться
    // уже после первой отрисовки — тогда подставляем данные сообщества сейчас.
    if (r.screen === 'join' && (changedPage || (r.id && state.join.upd !== r.id && findClub(r.id)))) prepareJoin(r.id);
    var html = r.screen === 'club' ? clubView(r.id)
      : r.screen === 'join' ? joinView()
      : r.screen === 'about' ? aboutView()
      : r.screen === 'privacy' ? privacyView()
      : r.screen === 'saved' ? savedView()
      : r.screen === 'portfolio' ? pfView()
      : r.screen === 'map' ? mapView()
      : r.screen === 'add' ? addView()
      : r.screen === 'catalog' ? catalogView()
      : r.screen === 'contests' ? contestsView()
      : r.screen === 'camps' ? campsView()
      : r.screen === 'camp' ? campView(r.id)
      : homeView();
    if (changedPage) app.setAttribute('data-enter', ''); else app.removeAttribute('data-enter');
    app.innerHTML = html;
    document.title = pageTitle(r);
    if (changedPage && r.screen === 'join') joinOpenedAt = Date.now();
    if (changedPage) trackPage(r);

    if (r.screen === 'map') mountViewMap();
    if (r.screen === 'home' || r.screen === 'catalog') mountCatMap();
    if (r.screen === 'add') mountPickMap();
    if (r.screen === 'club') { var c = findClub(r.id); if (c) { renderQR(shareUrl(c)); mountMiniMap(c); } }
    reveal(app, !changedPage);
    mountChips(app);
    fitLogos(app);
    if (r.screen === 'camps' || r.screen === 'portfolio') mountCamps(app);
        mountFX(app, changedPage);
    watchBar(app);

    if (changedPage && !(opts && opts.keepScroll)) {
      window.scrollTo(0, 0);
      if (opts && opts.focus) app.focus({ preventScroll: true });
    }
    if (r.screen === 'contests' && state.ctFocus) focusContest();
  }

  // Список языков на телефоне: открыть, закрыть или переключить (без аргумента).
  var langBusy = false;
  function langMenu(open) {
    var dd = document.getElementById('lang-dd');
    if (!dd) return;
    var on = open === undefined ? !dd.classList.contains('open') : !!open;
    dd.classList.toggle('open', on);
    var tg = dd.querySelector('.lang-tg');
    if (tg) tg.setAttribute('aria-expanded', String(on));
  }

  // Смена языка — плавно: старый текст растворяется, новый проявляется (View Transitions;
  // где их нет — то же самое классами). Переключатель языка при этом сам переезжает
  // белой «таблеткой» (styles.css → .langs::before).
  function langSwap(apply) {
    var root = document.documentElement;
    if (FX && FX.reduced) { apply(); return; }
    if (document.startViewTransition) {
      root.classList.add('vt-lang');
      var t = document.startViewTransition(apply);
      t.finished.then(done, done);
      return;
    }
    root.classList.add('lang-out');
    setTimeout(function () {
      apply();
      root.classList.remove('lang-out');
      root.classList.add('lang-in');
      setTimeout(done, 700);
    }, 220);
    function done() { root.classList.remove('vt-lang', 'lang-in'); }
  }

  // Пришли с главной по карточке дедлайна: доезжаем до конкурса и коротко подсвечиваем его.
  // Конкурсы могут ещё грузиться — тогда ждём следующей отрисовки.
  function focusContest() {
    var el = document.getElementById('ct-' + state.ctFocus);
    if (!el) { if (CONTESTS) state.ctFocus = null; return; }
    state.ctFocus = null;
    window.requestAnimationFrame(function () {
      window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.pageYOffset - 110), behavior: 'auto' });
      el.classList.add('flash');
      setTimeout(function () { el.classList.remove('flash'); }, 2400);
    });
  }

  // Открыли форму: по ссылке «дополнить карточку» подставляем данные сообщества,
  // по обычной — начинаем с чистого листа, если в черновике было чужое обновление.
  function prepareJoin(slug) {
    state.joinErr = {};
    if (state.joinStatus !== 'sending') state.joinStatus = '';
    var c = slug && findClub(slug);
    if (c && state.join.upd !== c.slug) { state.join = joinFromClub(c); state.joinStep = 0; saveDraft(); }
    else if (!slug && state.join.upd) { state.join = blankJoin(); state.joinStep = 0; saveDraft(); }
  }

  // ---------- events ----------
  document.addEventListener('click', function (e) {
    var tr = e.target.closest('[data-track]');
    if (tr) {
      var how = tr.getAttribute('data-track');
      var r = route(), tc = r.screen === 'club' && findClub(r.id);
      if (tc) statsSend({ path: 'contact/' + how + '/' + tc.slug, title: tc.name.ru + ' — ' + how, event: true });
      if (r.screen === 'camp' || r.screen === 'camps') statsSend({ path: 'contact/' + how + '/camps' + (r.id ? '-' + r.id : ''), title: 'Лагеря ' + (r.id || '') + ' — ' + how, event: true });
      // Instagram и Telegram не умеют открывать чат с готовым текстом — кладём его в буфер.
      if (how === 'instagram' || how === 'telegram') {
        var T2 = STR[state.lang];
        copyText(clubGreet(tc, state.lang)).then(function () { toast(T2.greet_copied); }, function () {});
      }
      // В Директ Instagram текст не передать ссылкой — кладём в буфер «Я от Qosyl…».
      if (how === 'camp-ig') {
        var L3 = state.lang;
        copyText(campGreet(r.screen === 'camp' ? campBy(r.id) : null, L3)).then(function () { toast(STR[L3].cx_copied); }, function () {});
      }
    }
    // Меню разделов: нажали на раздел, где уже стоишь, — просто плавно наверх.
    var nv = e.target.closest('[data-nav]');
    if (nv && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      var to = +nv.getAttribute('data-nav'), cur = route();
      if (cur.screen === NAV_SCREENS[to]) {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: FX && FX.reduced ? 'auto' : 'smooth' });
        return;
      }
      return;
    }
    var fl = e.target.closest('[data-follow]');
    if (fl) statsSend({ path: 'follow/' + fl.getAttribute('data-follow'), title: 'Подписка на Qosyl — ' + fl.getAttribute('data-follow'), event: true });
    // Переходы, которые хотим считать: например, с плашки лагерей в разделе «Языки».
    var ev = e.target.closest('[data-ev]');
    if (ev) statsSend({ path: ev.getAttribute('data-ev'), title: 'Переход: ' + ev.getAttribute('data-ev'), event: true });
    // Открыт список языков, а нажали мимо него — закрываем.
    var ddOpen = document.querySelector('.lang-dd.open');
    if (ddOpen && !ddOpen.contains(e.target)) langMenu(false);
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action'), id = el.getAttribute('data-id');
    switch (action) {
      case 'fav': {
        var on = toggleSaved(id), T5 = STR[state.lang];
        if (on === null) break;
        el.setAttribute('aria-pressed', String(on));
        el.innerHTML = favInner(on);
        el.setAttribute('aria-label', on ? T5.fav_on : T5.fav_add);
        el.title = on ? T5.fav_on : T5.fav_add;
        // Сохранили — кнопка подпрыгивает, значок пружинит, разлетаются искры.
        // Убрали — значок коротко сжимается. Перезапуск: снять класс, reflow, поставить.
        el.classList.remove('sv-go', 'sv-off');
        void el.offsetWidth;
        el.classList.add(on ? 'sv-go' : 'sv-off');
        clearTimeout(el._svT);
        el._svT = setTimeout(function () { el.classList.remove('sv-go', 'sv-off'); }, 800);
        syncSavedNav();
        toast(on ? T5.fav_added_t : T5.fav_removed_t);
        break;
      }
      case 'to-own': {
        var own = document.getElementById('own');
        if (!own) { window.location.hash = '#/join'; break; }
        var reduce = FX && FX.reduced;
        own.classList.add('in', 'done');
        window.scrollTo({ top: own.getBoundingClientRect().top + window.pageYOffset - 90, behavior: reduce ? 'auto' : 'smooth' });
        // Карточка вспыхивает, когда до неё доехали, — чтобы глаз сразу её нашёл.
        own.classList.remove('ping');
        setTimeout(function () { void own.offsetWidth; own.classList.add('ping'); }, reduce ? 0 : 650);
        setTimeout(function () { own.classList.remove('ping'); }, 2600);
        statsSend({ path: 'catalog/to-own', title: 'Каталог — кнопка «Добавить сообщество»', event: true });
        break;
      }
      case 'ct-type':
        state.ctType = id || 'all';
        repaintContests();
        break;
      case 'ct-cal': {
        var rem = document.getElementById('ctr-' + id);
        if (!rem) break;
        rem.hidden = !rem.hidden;
        el.setAttribute('aria-expanded', String(!rem.hidden));
        if (!rem.hidden) { var rb = rem.querySelector('.ct-rem-b'); if (rb) rb.focus({ preventScroll: true }); }
        break;
      }
      case 'ct-ics':
        contestICS(id);
        break;
      case 'ct-gcal':
        // Ссылка открывается сама (target=_blank), здесь только считаем нажатие.
        statsSend({ path: 'contests/gcal/' + id, title: 'Конкурсы — Google Календарь: ' + id, event: true });
        break;
      case 'lang-menu':
        langMenu();
        break;
      case 'lang': {
        var inDD = el.closest('.lang-dd');
        if (id === state.lang) { if (inDD) langMenu(false); break; }
        if (langBusy) break;
        var swapLang = function () { langBusy = false; langSwap(function () { state.lang = id; save(LANG_KEY, id); render({ keepScroll: true }); }); };
        if (!inDD || (FX && FX.reduced)) { if (inDD) langMenu(false); swapLang(); break; }
        // Список на телефоне: сначала серая подложка переезжает на выбранный язык,
        // потом список уезжает вверх, и только тогда меняется текст страницы.
        langBusy = true;
        LANGS.forEach(function (l, i) { if (l.id === id) inDD.querySelector('.lang-pop').style.setProperty('--li', i); });
        [].forEach.call(inDD.querySelectorAll('.lang-pop button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-id') === id)); });
        setTimeout(function () { langMenu(false); }, 340);
        setTimeout(swapLang, 520);
        break;
      }
      case 'cat':
        state.cat = id;
        state.shown = PAGE;
        paintChips();
        if (route().screen === 'map') { repaintMap(); break; }
        repaintList();
        break;
      case 'view':
        state.view = id === 'map' ? 'map' : 'list';
        statsSend({ path: 'catalog/' + state.view, title: 'Каталог — ' + (state.view === 'map' ? 'карта' : 'список'), event: true });
        repaintList();
        break;
      case 'go-camps':
        window.location.hash = '#/camps';
        break;
      case 'go-cat':
        state.cat = id;
        state.shown = PAGE;
        if (document.getElementById('chips')) { paintChips(); repaintList(); toCatalog(); }
        else window.location.hash = '#/catalog';
        break;
      case 'to-catalog':
        toCatalog();
        break;
      case 'clear-q': {
        state.q = '';
        state.shown = PAGE;
        syncSearch(null);
        repaintList();
        break;
      }
      case 'random': {
        var pool = allClubs();
        var cur = route().id;
        var others = pool.filter(function (c) { return c.slug !== cur; });
        var pick = (others.length ? others : pool)[Math.floor(Math.random() * (others.length || pool.length))];
        if (pick) { statsSend({ path: 'random', title: 'Случайное сообщество', event: true }); window.location.hash = '#/club/' + encodeURIComponent(pick.slug); }
        break;
      }
      case 'embed': {
        var rc = route(), ec = rc.screen === 'club' && findClub(rc.id);
        var item = ec && mediaList(ec.media)[Number(el.getAttribute('data-i'))];
        if (!item) break;
        var holder = document.createElement('div');
        holder.className = 'm-open';
        holder.innerHTML = embedHTML(item);
        el.parentNode.replaceChild(holder, el);
        statsSend({ path: 'media/' + item.kind + '/' + ec.slug, title: ec.name.ru + ' — ' + item.kind, event: true });
        break;
      }
      case 'lightbox':
        openLightbox(el.getAttribute('data-src'));
        break;
      case 'j-cat':
        state.join.cat = id; delete state.joinErr.cat; saveDraft(); paintWiz();
        break;
      case 'j-dist':
        state.join.dist = state.join.dist === id ? '' : id; saveDraft(); paintWiz();
        break;
      case 'j-lang': {
        var ls = state.join.langs, at = ls.indexOf(id);
        if (at === -1) ls.push(id); else ls.splice(at, 1);
        delete state.joinErr.langs; saveDraft(); paintWiz();
        break;
      }
      case 'j-beg':
        state.join.beginner = id; delete state.joinErr.beginner; saveDraft(); paintWiz();
        break;
      case 'j-free': {
        var free = STR[state.lang].f_free;
        state.join.cost = state.join.cost === free ? '' : free; delete state.joinErr.cost; saveDraft(); paintWiz();
        break;
      }
      case 'j-top':
        state.join.top = state.join.top === id ? '' : id; saveDraft(); paintWiz();
        break;
      case 'j-consent':
        state.join.consent = !state.join.consent; delete state.joinErr.consent; saveDraft(); paintWiz();
        break;
      case 'j-next': {
        var errs = joinCheck(state.joinStep);
        state.joinErr = errs;
        if (Object.keys(errs).length) {
          paintWiz();
          var bad = document.querySelector('#wiz .bad input, #wiz .bad textarea, #wiz .bad button, #wiz .jf-check.bad');
          if (bad) bad.focus();
          break;
        }
        state.joinStep = Math.min(JOIN_STEPS - 1, state.joinStep + 1);
        state.joinStatus = '';
        saveDraft();
        paintWiz(true);
        statsSend({ path: 'join/step-' + (state.joinStep + 1), title: 'Заявка — шаг ' + (state.joinStep + 1), event: true });
        break;
      }
      case 'j-back':
        state.joinErr = {};
        state.joinStep = Math.max(0, state.joinStep - 1);
        paintWiz(true);
        break;
      case 'j-send': {
        var all = {};
        for (var si = 0; si < JOIN_STEPS; si++) {
          var se = joinCheck(si);
          if (Object.keys(se).length) { state.joinErr = se; state.joinStep = si; paintWiz(true); all = null; break; }
        }
        if (all) { state.joinErr = {}; joinSubmit(); }
        break;
      }
      case 'j-again':
        state.join = blankJoin(); state.joinStep = 0; state.joinStatus = ''; state.joinErr = {};
        clearDraft();
        if (route().id) window.location.hash = '#/join'; else paintWiz(true);
        break;
      case 'form-dist':
        state.form.dist = state.form.dist === id ? '' : id;
        updateGuess();
        break;
      case 'dist':
        state.dist = id;
        state.shown = PAGE;
        repaintList();
        break;
      case 'flag':
        state[id] = !state[id];
        state.shown = PAGE;
        repaintList();
        break;
      case 'fpanel':
        togglePanel();
        break;
      case 'chips': {
        var crow = document.querySelector('.dchips .hchips');
        if (crow) crow.scrollBy({ left: Number(id) * Math.max(160, crow.clientWidth * 0.7), behavior: FX && FX.reduced ? 'auto' : 'smooth' });
        break;
      }
      case 'reset-flags':
        state.free = false; state.beg = false; state.ok = false; state.dist = 'all';
        state.near = null; state.nearState = null; state.shown = PAGE;
        if (state.age) { state.age = 0; save(AGE_KEY, 0); paintChips(); }
        repaintList();
        break;
      case 'near':
        askNear();
        break;
      case 'near-off':
        state.near = null; state.nearState = null; state.shown = PAGE;
        repaintList();
        break;
      case 'reset': {
        state.q = ''; state.cat = 'all'; state.dist = 'all'; state.free = false; state.beg = false; state.ok = false; state.shown = PAGE;
        state.age = 0; save(AGE_KEY, 0);
        syncSearch(null);
        paintChips();
        repaintList();
        break;
      }
      case 'remove-req': {
        var rc2 = findClub(id);
        if (CFG.reportEmail && rc2) {
          window.location.href = 'mailto:' + CFG.reportEmail + '?subject=' + encodeURIComponent('Убрать карточку: ' + rc2.name.ru) +
            '&body=' + encodeURIComponent(shareUrl(rc2) + '\n\nПрошу убрать карточку. Я представляю организацию: ');
        }
        break;
      }
      case 'report': {
        if (state.reported.indexOf(id) === -1) state.reported.push(id);
        save(REPORT_KEY, state.reported);
        var club = findClub(id);
        if (CFG.reportEmail && club) {
          window.location.href = 'mailto:' + CFG.reportEmail + '?subject=' + encodeURIComponent('Устарела информация: ' + club.name.ru) +
            '&body=' + encodeURIComponent(shareUrl(club) + '\n\n');
        }
        render({ keepScroll: true });
        break;
      }
      case 'more':
        state.shown += PAGE;
        paintResults();
        break;
      case 'more-map':
        state.shown += PAGE;
        document.getElementById('map-list').innerHTML = mapListHTML();
        break;
      case 'map-near':
        if (state.near) { state.near = null; state.nearState = null; repaintMap(); } else askNear();
        break;
      case 'copy-greet':
        copyText(clubGreet(findClub(route().id), state.lang)).then(function () {
          toast(STR[state.lang].greet_copied);
        }, function () {
          // Буфер недоступен — выделяем текст, чтобы его можно было скопировать вручную.
          var node = document.getElementById('greet-text');
          if (!node) return;
          var sel = window.getSelection(), rng = document.createRange();
          rng.selectNodeContents(node); sel.removeAllRanges(); sel.addRange(rng);
        });
        break;
      case 'copy-link':
        copyText(el.getAttribute('data-url')).then(function () {
          state.linkCopied = true;
          el.textContent = STR[state.lang].link_copied;
        }, function () {});
        break;
      case 'copy-badge':
        copyText(el.getAttribute('data-code')).then(function () {
          toast(STR[state.lang].badge_copied);
        }, function () {});
        break;
      case 'qr-dl':
        downloadQR(el.getAttribute('data-slug'));
        break;
      case 'form-cat':
        state.form.cat = id; state.formErr = '';
        updateGuess();
        showFormErr();
        break;
      case 'toggle':
        state.form[id] = !state.form[id];
        el.setAttribute('aria-pressed', String(state.form[id]));
        break;
      case 'save':
        saveClub();
        break;
      case 'delete':
        if (!window.confirm('Удалить это сообщество из каталога в этом браузере?')) return;
        state.mine = state.mine.filter(function (c) { return c.id !== id; });
        save(STORE_KEY, state.mine);
        state.justSaved = null;
        render({ keepScroll: true });
        break;
      case 'photo-download': {
        if (!state.photo) return;
        var name = photoName();
        var a = document.createElement('a');
        a.href = URL.createObjectURL(state.photo.blob);
        a.download = name;
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
        state.form.photo = 'photos/' + name;
        updatePhotoBlock();
        break;
      }
      case 'photo-embed':
        if (!state.photo) return;
        state.form.photo = state.photo.dataUrl;
        updatePhotoBlock();
        break;
      case 'photo-clear':
        state.form.photo = '';
        state.photo = null;
        updatePhotoBlock();
        break;
      case 'download-catalogue':
        downloadCatalogue();
        break;
      case 'camp-lead-go': {
        var lf = document.getElementById('cd-req');
        if (!lf) break;
        lf.scrollIntoView({ behavior: FX && FX.reduced ? 'auto' : 'smooth', block: 'start' });
        var fi = lf.querySelector('input[name="name"]');
        if (fi) setTimeout(function () { fi.focus({ preventScroll: true }); }, FX && FX.reduced ? 0 : 600);
        break;
      }
      case 'pf-grade':
      case 'pf-goal':
      case 'pf-int': {
        var pfp = pfGet();
        if (action === 'pf-grade') pfp.g = +id;
        else if (action === 'pf-goal') pfp.goal = id;
        else { var pfi = pfp.i.indexOf(id); if (pfi === -1) pfp.i.push(id); else pfp.i.splice(pfi, 1); }
        pfSave(); pfSyncForm(); pfRepaint();
        break;
      }
      case 'pf-ach-del': {
        pfGet().a.splice(+id, 1);
        pfSave(); pfRepaint('ach');
        var pft = document.getElementById('pf-ach-t');
        if (pft) pft.focus({ preventScroll: true });
        break;
      }
      case 'pf-ach-copy':
        copyText(pfAchText(pfGet(), state.lang)).then(function () { toast(STR[state.lang].pf_ach_copied); }, function () { toast(STR[state.lang].pf_copy_fail); });
        break;
      case 'pf-ai':
        // Считаем нажатия: так поймём, нужен ли отдельный ИИ-помощник на сайте.
        statsSend({ path: 'portfolio/ai-copy', title: 'Портфолио — запрос для ИИ', event: true });
        copyText(pfPrompt(state.lang)).then(function () { toast(STR[state.lang].pf_ai_copied); }, function () {
          toast(STR[state.lang].pf_copy_fail);
          var see = document.querySelector('.pf-ai-see');
          if (see) see.open = true;
        });
        break;
      case 'copy-json':
        copyText(jsonOut()).then(function () { state.copied = true; el.textContent = 'Скопировано'; }, function () {});
        break;
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t.hasAttribute) return;
    if (t.hasAttribute('data-photo')) handlePhotoFile(t.files[0]);
    if (t.hasAttribute('data-dist-sel')) { state.dist = t.value || 'all'; state.shown = PAGE; repaintList(); }
    if (t.hasAttribute('data-age-sel')) setAge(+t.value || 0);
    if (t.hasAttribute('data-pf-dist')) { pfGet().d = t.value; pfSave(); pfRepaint(); }
  });

  // Поиск есть в двух местах — в бренд-блоке и в шапке каталога. Текст держим одинаковым.
  function syncSearch(from) {
    ['q', 'cq'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el !== from && el.value !== state.q) el.value = state.q;
    });
  }

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'q' || t.id === 'cq') {
      state.q = t.value;
      state.shown = PAGE;
      syncSearch(t);
      paintResults();
      paintChips();
      var hf = document.getElementById('hero-found');
      if (hf) hf.innerHTML = heroFoundHTML();
      return;
    }
    var jk = t.getAttribute && t.getAttribute('data-j');
    if (jk) {
      state.join[jk] = t.value;
      if (state.joinErr[jk]) {
        delete state.joinErr[jk];
        var f = t.closest('.jf-f');
        if (f) { f.classList.remove('bad'); var er = f.querySelector('.jf-err'); if (er) er.parentNode.removeChild(er); }
      }
      if (jk === 'langOther' && state.joinErr.langs && t.value.trim()) delete state.joinErr.langs;
      if (jk === 'media') { var mc = document.getElementById('media-count'); if (mc) mc.textContent = mediaCountText(); }
      if (jk !== 'hp') saveDraft();
      return;
    }
    var key = t.getAttribute && t.getAttribute('data-field');
    if (key) {
      state.form[key] = t.value;
      if (state.formErr) { state.formErr = ''; showFormErr(); }
      if (key === 'name' || key === 'tag' || key === 'kw' || key === 'about') updateGuess();
    }
  });

  // «Портфолио»: новое достижение — в начало списка, потом по годам.
  document.addEventListener('submit', function (e) {
    if (!e.target.hasAttribute || !e.target.hasAttribute('data-pf-ach')) return;
    e.preventDefault();
    var f = e.target, text = String(f.elements.t.value || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!text) return;
    var p = pfGet();
    p.a.unshift({ t: text, y: +f.elements.y.value || '' });
    p.a = p.a.slice(0, 60).sort(function (a, b) { return (+b.y || 0) - (+a.y || 0); });
    pfSave(); pfRepaint('ach');
    var inp = document.getElementById('pf-ach-t');
    if (inp) inp.focus({ preventScroll: true });
  });
  document.addEventListener('submit', function (e) {
    if (!e.target.hasAttribute || !e.target.hasAttribute('data-camp-lead')) return;
    e.preventDefault();
    campLeadSubmit(e.target);
  });
  // Поиск в бренд-блоке: Enter прокручивает к найденному и прячет клавиатуру телефона.
  document.addEventListener('submit', function (e) {
    if (!e.target.hasAttribute || !e.target.hasAttribute('data-search')) return;
    e.preventDefault();
    var qi = e.target.querySelector('input');
    if (qi) qi.blur();
    statsSend({ path: 'search', title: 'Поиск: ' + state.q.trim().slice(0, 40), event: true });
    toCatalog();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closeLightbox();
      var ddEsc = document.querySelector('.lang-dd.open');
      if (ddEsc) { langMenu(false); ddEsc.querySelector('.lang-tg').focus(); }
      // Esc в открытой панели фильтров или на самой кнопке «Фильтры» закрывает панель
      // и возвращает фокус на кнопку.
      if (fpOpen && document.activeElement && document.activeElement.closest('#fpanel, .fbtn[aria-controls="fpanel"]')) togglePanel(false, true);
    }
  });

  function showFormErr() {
    var p = document.getElementById('form-err');
    if (!p) return;
    p.textContent = state.formErr;
    p.hidden = !state.formErr;
  }

  function saveClub() {
    var f = state.form;
    var err = !f.name.trim() ? 'Впиши название сообщества.'
      : !f.cat ? 'Выбери секцию.'
      : (!f.lat || !f.lng || isNaN(Number(f.lat)) || isNaN(Number(f.lng))) ? 'Поставь точку на карте — без координат клуб не появится на карте.'
      : (f.photo && !photoSrc(f.photo)) ? 'Фото не распознано: выбери файл с компьютера или дай прямую ссылку на картинку (адрес должен заканчиваться на .jpg или .png).'
      : '';
    if (err) { state.formErr = err; showFormErr(); return; }
    var id = 'u' + Date.now().toString(36);
    var slug = slugify(f.name) || id;
    if (findClub(slug)) slug = slug + '-' + id;
    var rec = {};
    Object.keys(f).forEach(function (k) { rec[k] = typeof f[k] === 'string' ? f[k].trim() : f[k]; });
    rec.id = id; rec.slug = slug; rec.checked = rec.checked || today();
    rec.ig = rec.ig.replace(/^@/, ''); rec.tg = rec.tg.replace(/^@/, '');
    state.mine = state.mine.concat([rec]);
    save(STORE_KEY, state.mine);
    state.form = blankForm();
    state.photo = null;
    state.formErr = '';
    state.justSaved = id;
    state.copied = false;
    render({ keepScroll: true });
    window.scrollTo(0, 0);
  }

  // Переход по меню разделов — ровно как при открытии сайта: новая страница
  // рисуется сразу, а её блоки выезжают своей анимацией. Отдельную анимацию
  // смены страницы (View Transitions) убрали: браузер снимал «фото» обеих
  // страниц, и на слабых устройствах переход шёл рывками.
  // Список конкурсов ждём до перехода (обычно он уже загружен заранее):
  // иначе страница сначала появится пустой, а потом резко перерисуется.
  window.addEventListener('hashchange', function () {
    if (statsSwitch()) { render({ focus: true }); return; }
    var go = function () { render({ focus: true }); };
    var rs = route().screen;
    var wait = rs === 'contests' && !CONTESTS ? loadContests() : (rs === 'camps' || rs === 'camp') && !CAMPS ? loadCamps() : null;
    if (wait) {
      var fired = false, once = function () { if (!fired) { fired = true; go(); } };
      wait.then(once, once);
      setTimeout(once, 1200);
    } else go();
  });
  window.addEventListener('storage', function (e) {
    if (e.key === STORE_KEY) { state.mine = load(STORE_KEY, []); render({ keepScroll: true }); }
  });

  // ---------- anonymous statistics (GoatCounter: no cookies, no personal data) ----------
  var stats = { ready: false, queue: [] };
  function statsSend(opts) {
    if (!CFG.goatcounter) return;
    if (stats.ready && window.goatcounter && window.goatcounter.count) window.goatcounter.count(opts);
    else stats.queue.push(opts);
  }
  // Свои визиты не считаем: ссылка qosyl.club/#/stats-off один раз на каждом браузере
  // ставит отметку skipgc. Её читает сам count.js GoatCounter и тогда ничего не отправляет:
  // ни просмотры (здесь и на c-*.html), ни нажатия «написать». #/stats-on снимает отметку.
  // Ссылка сразу уходит на главную, чтобы её не было в истории и в статистике.
  function statsSwitch() {
    var m = /^#\/stats-(off|on)$/.exec(window.location.hash);
    if (!m) return false;
    var ok = false;
    try {
      if (m[1] === 'off') localStorage.setItem('skipgc', 't'); else localStorage.removeItem('skipgc');
      ok = (localStorage.getItem('skipgc') === 't') === (m[1] === 'off');
    } catch (e) { ok = false; }
    history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
    var T = STR[state.lang];
    setTimeout(function () { toast(ok ? T['stats_' + m[1] + '_t'] : T.stats_fail_t); }, 900);
    return true;
  }
  function loadStats() {
    var code = String(CFG.goatcounter || '').trim();
    if (!code) return;
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://gc.zgo.at/count.js';
    s.setAttribute('data-goatcounter', /^https?:\/\//.test(code) ? code : 'https://' + code + '.goatcounter.com/count');
    // The site switches pages via #hash, so pages are counted by hand instead of on load.
    s.setAttribute('data-goatcounter-settings', JSON.stringify({ no_onload: true }));
    s.onload = function () { stats.ready = true; stats.queue.splice(0).forEach(statsSend); };
    document.head.appendChild(s);
  }
  // The creator panel is for the admin, so it is not counted.
  function trackPage(r) {
    if (r.screen === 'add') return;
    // Перезагрузка ради новой версии — не новый визит: эту страницу уже посчитали.
    try { if (sessionStorage.getItem('qosyl.updSkip')) { sessionStorage.removeItem('qosyl.updSkip'); return; } } catch (e) {}
    var path = r.screen === 'home' ? '/' : r.screen === 'club' ? '/club/' + r.id : r.screen === 'camp' ? '/camps/' + r.id : '/' + r.screen;
    statsSend({ path: path, title: document.title });
  }

  // Каталог лежит в communities.json: так размер страницы не зависит от числа сообществ.
  // Каталог уже встроен (live-data.js)? Файл всё равно сверяем: вдруг communities.json
  // поправили, а сборку не запустили. Совпал — ничего не перерисовываем.
  function loadCatalogue() {
    return fetch('communities.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (list) {
        if (!Array.isArray(list) || (LIVE && !list.length)) return false;
        if (LIVE && JSON.stringify(list) === LIVE_SIG) return false;
        CLUBS = list; return true;
      })
      .catch(function () { return false; /* файла нет или сайт открыт через file:// */ })
      .then(function (changed) { catLoaded = true; return changed; });
  }

  // Мост для helper.js (помощник выбора на главной): он не держит своих данных
  // и каждый раз берёт каталог, язык и разметку карточки отсюда.
  window.QOSYL_APP = {
    allClubs: allClubs,
    rowHTML: cardHTML,
    icon: icon,
    hueOf: hueOf,
    reveal: reveal,
    catLabel: catLabel,
    esc: esc,
    lang: function () { return state.lang; },
    distKm: distKm,
    isFree: isFree,
    isPaid: isPaid,
    kmText: kmText,
    track: statsSend,
    toast: toast
  };

  // ---------- свежая версия сайта ----------
  // Браузер и GitHub держат старые файлы до ~10 минут, а вкладка на телефоне может висеть
  // открытой днями. Сайт сверяет свою версию (?v= у app.js) с version.json, который пишет
  // build.py, и если вышла новая — один раз перезагружается. Посреди ввода текста не трогаем.
  var APP_V = (function () {
    var el = document.querySelector('script[src*="app.js"]'), m = el && /[?&]v=(\d+)/.exec(el.src);
    return m ? Number(m[1]) : 0;
  })();
  var updLast = 0;
  function busyTyping() {
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
    var s = route().screen;
    if (s === 'add' || s === 'join') return true;
    return [].some.call(document.querySelectorAll('form textarea, form input:not([type=search]):not([type=hidden]):not([type=checkbox]):not([type=radio])'), function (el) { return !!el.value; });
  }
  function checkUpdate(force) {
    if (!APP_V || location.protocol === 'file:' || !window.fetch) return;
    var now = Date.now();
    if (!force && now - updLast < 5 * 60 * 1000) return;
    updLast = now;
    fetch('version.json?t=' + now, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var v = d ? Number(d.v) : 0;
        if (!(v > APP_V)) return;            // та же или (из старого кэша) более ранняя — ничего не делаем
        var tried = '';
        try { tried = sessionStorage.getItem('qosyl.upd') || ''; } catch (e) {}
        if (tried === String(v)) return;     // уже перезагружались ради неё — не крутимся по кругу
        if (busyTyping()) return;            // человек что-то пишет — проверим в следующий раз
        try { sessionStorage.setItem('qosyl.upd', String(v)); sessionStorage.setItem('qosyl.updSkip', '1'); } catch (e) { return; }
        location.reload();
      })
      .catch(function () { /* нет сети — проверим позже */ });
  }
  setTimeout(function () { checkUpdate(true); }, 2500);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') checkUpdate(false); });
  window.addEventListener('pageshow', function (e) { if (e.persisted) checkUpdate(true); });
  window.addEventListener('hashchange', function () { checkUpdate(false); });

  statsSwitch();
  loadStats();
  // Первую отрисовку ждём до загрузки каталога (но не дольше 1,5 с): иначе
  // страница появится пустой и тут же перерисуется, и плавного появления не будет.
  // Открыли сразу «Конкурсы» — ждём и их список. Иначе подгружаем его чуть
  // позже, чтобы вкладка открывалась мгновенно и с анимацией.
  var painted = false;
  function firstPaint() { if (!painted) { painted = true; render(); } }
  var scr = route().screen, boot = [loadCatalogue()];
  if (scr === 'contests' || scr === 'home') boot.push(loadContests());
  if (scr === 'camps' || scr === 'camp') boot.push(loadCamps());
  // Каталог встроен в страницу — рисуем сразу, а перерисуем, только если файлы на сервере новее.
  if (LIVE && scr !== 'camps' && scr !== 'camp') firstPaint();
  Promise.all(boot).then(function (res) {
    if (!painted) return firstPaint();
    if (!LIVE || res.some(function (x) { return x === true; })) render({ keepScroll: true });
  });
  setTimeout(firstPaint, 1500);
  setTimeout(loadContests, 700);
  setTimeout(loadCamps, 900);
  // Навели на «Конкурсы» в меню — начинаем грузить список, если ещё нет.
  ['pnav-h', 'pnav-b'].forEach(function (id) {
    var nav = document.getElementById(id);
    if (nav) nav.addEventListener('pointerover', function (e) {
      if (e.target.closest('[data-nav="2"]')) loadContests();
      if (e.target.closest('[data-nav="3"]')) { loadCamps(); loadSerif(); }
    });
  });

  // Страница карты: навели на строку списка — её метка на карте подпрыгивает.
  ['pointerover', 'pointerout'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      var a = e.target.closest && e.target.closest('#map-list [data-pin]');
      if (a && !a.contains(e.relatedTarget)) hotPin(a.getAttribute('data-pin'), type === 'pointerover');
    });
  });

  // Знак Qosyl в шапке делает оборот, когда на него наводишь мышку (как логотип в PillNav).
  var brandEl = document.querySelector('[data-logo]');
  if (brandEl) brandEl.addEventListener('pointerenter', function (e) {
    if (e.pointerType === 'touch' || (FX && FX.reduced)) return;
    var mk = brandEl.querySelector('.logo');
    if (!mk || !mk.animate || (mk.getAnimations && mk.getAnimations().length)) return;
    mk.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 900, easing: 'cubic-bezier(0.65, 0, 0.25, 1)' });
  });
})();
