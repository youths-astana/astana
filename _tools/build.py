# -*- coding: utf-8 -*-
"""
Генератор страниц для поисковиков и встроенных данных.

Читает communities.json (и contests.json, camps.json) и создаёт в корне сайта:
  c-<slug>.html, c-<slug>-kz.html   — страница сообщества на русском и казахском
  <направление>.html                — страницы направлений («робототехника астана» и т. п.), RU и KZ
  catalog.html, catalog-kz.html     — список всех сообществ (путь для поискового робота)
  lager-*.html, letnie-lagerya-…    — страницы летних программ (только по-русски)
  index.html                        — текст главной для поисковиков без JavaScript
                                      (между pre:start и pre:end) и номер live-data.js
  live-data.js                      — каталог и конкурсы прямо в странице: главная
                                      рисуется сразу, не дожидаясь communities.json
  sitemap.xml, sitemap.txt, robots.txt, version.json

Адрес сайта берётся из config.js (siteUrl). Казахские тексты страниц направлений —
в _tools/topics-kz.json. Папка _tools на сайт не попадает: GitHub Pages (Jekyll)
не отдаёт папки, имя которых начинается с «_».

Запуск из корня сайта:  python3 _tools/build.py
Запускать после каждой правки communities.json или contests.json.
"""

import datetime
import hashlib
import io
import json
import os
import re
import sys

# Картинка для превью ссылок (WhatsApp, Telegram). Номер версии меняем вместе
# с самой картинкой: мессенджеры кэшируют превью по адресу картинки.
OG_IMAGE = 'og.jpg?v=3'
from urllib.parse import quote

# Скрипт лежит в _tools/, а файлы сайта — уровнем выше.
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.dirname(os.path.abspath(__file__))
CITY = 'Астана'


def read(name):
    return io.open(os.path.join(HERE, name), encoding='utf-8').read()


def write(name, text):
    io.open(os.path.join(HERE, name), 'w', encoding='utf-8').write(text)


def site_url():
    """Берём адрес сайта из config.js — единственное место, где он задан."""
    m = re.search(r"siteUrl:\s*'([^']+)'", read('config.js'))
    if not m:
        sys.exit('Не нашёл siteUrl в config.js')
    return m.group(1).rstrip('/') + '/'


def categories():
    """Названия секций вытаскиваем из data.js, чтобы не держать их в двух местах."""
    cats = {}
    for m in re.finditer(r"\{\s*id:\s*'(\w+)',\s*ru:\s*'([^']*)',\s*kz:\s*'([^']*)',\s*en:\s*'([^']*)'",
                         read('data.js')):
        cats[m.group(1)] = {'ru': m.group(2), 'kz': m.group(3), 'en': m.group(4)}
    return cats


def districts():
    """Районы тоже берём из data.js, чтобы названия не жили в двух местах."""
    out = {}
    for m in re.finditer(r"\{\s*id:\s*'(\w+)',\s*lat:[^}]*?ru:\s*'([^']*)',\s*kz:\s*'([^']*)',\s*en:\s*'([^']*)'",
                         read('data.js')):
        out[m.group(1)] = {'ru': m.group(2), 'kz': m.group(3), 'en': m.group(4)}
    return out


# Заполняется в main(), чтобы страницы сообществ могли подписать район.
DISTRICT_NAMES = {'ru': {}, 'kz': {}}


def dists_of(c):
    """У сети с филиалами в разных районах район — список: "dist": ["esil", "nura"]."""
    d = c.get('dist') or []
    return [x for x in (d if isinstance(d, list) else [d]) if x]


def esc(s):
    return (str(s or '').replace('&', '&amp;').replace('<', '&lt;')
            .replace('>', '&gt;').replace('"', '&quot;'))


def loc(v, lang='ru'):
    """Поля в каталоге трёхъязычные; для страниц берём русский."""
    if isinstance(v, dict):
        return (v.get(lang) or v.get('ru') or v.get('en') or '').strip()
    return str(v or '').strip()


def digits(s):
    return re.sub(r'[^0-9]', '', str(s or ''))


EMPTY = (u'—', u'-', u'', u'нет', u'жоқ', u'joq', u'no', u'none', u'n/a', u'-')


def has(v):
    return loc(v).strip().lower() not in EMPTY


def paras(text):
    """Пустая строка — новый абзац, одиночный перенос — перенос строки."""
    blocks = [b.strip() for b in re.split(r'\n\s*\n', text or '') if b.strip()]
    return ''.join('<p>' + esc(b).replace('\n', '<br>') + '</p>' for b in blocks)


def cut(text, n=158):
    t = re.sub(r'\s+', ' ', str(text or '')).strip()
    return t if len(t) <= n else t[:n - 1].rsplit(' ', 1)[0] + '…'


MONTHS = [u'января', u'февраля', u'марта', u'апреля', u'мая', u'июня',
          u'июля', u'августа', u'сентября', u'октября', u'ноября', u'декабря']


MONTHS_KZ = [u'қаңтар', u'ақпан', u'наурыз', u'сәуір', u'мамыр', u'маусым',
             u'шілде', u'тамыз', u'қыркүйек', u'қазан', u'қараша', u'желтоқсан']


def human_date(s, L='ru'):
    m = re.match(r'(\d{4})-(\d{2})-(\d{2})', str(s or ''))
    if not m:
        return str(s or '')
    if L == 'kz':
        return u'%s жылғы %d %s' % (m.group(1), int(m.group(3)), MONTHS_KZ[int(m.group(2)) - 1])
    return '%d %s %s' % (int(m.group(3)), MONTHS[int(m.group(2)) - 1], m.group(1))


def page_name(slug, L='ru'):
    return 'c-' + slug + ('-kz' if L == 'kz' else '') + '.html'


# Счётчик GoatCounter (без cookies) — тот же, что в приложении. Нажатия на контакты
# считаются по атрибуту data-goatcounter-click: так видно, сколько людей написали сообществу.
def stats_tag():
    m = re.search(r"goatcounter:\s*'([^']*)'", read('config.js'))
    code = (m.group(1) if m else '').strip()
    if not code:
        return ''
    url = code if code.startswith('http') else 'https://' + code + '.goatcounter.com/count'
    return '<script data-goatcounter="' + esc(url) + '" async src="https://gc.zgo.at/count.js"></script>\n'


def click(path, title):
    return ' data-goatcounter-click="' + esc(path) + '" data-goatcounter-title="' + esc(title) + '"'


# Первое сообщение в WhatsApp — как в приложении (i18n.js → greet): «Я от Qosyl…»
GREET = u'Здравствуйте! Я от Qosyl (qosyl.club). Хочу присоединиться к «%s» — подскажите, пожалуйста, как это сделать?'


HEAD = u'''<!DOCTYPE html>
<html lang="{htmllang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' https://gc.zgo.at; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://youths-astana.goatcounter.com; base-uri 'self'; object-src 'none'; form-action 'self'; upgrade-insecure-requests">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{url}">
{alts}<meta name="theme-color" content="#2F6BFF">
<meta property="og:type" content="{ogtype}">
<meta property="og:site_name" content="Qosyl · Астана">
<meta property="og:title" content="{ogtitle}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{image}">
<meta property="og:locale" content="{oglocale}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Golos+Text:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="styles.css">
{stats}<style>
.sp {{ max-width: 760px; margin: 0 auto; padding: 22px 20px 60px }}
.sp .crumbs {{ font-size: 13px; color: var(--soft); margin: 0 0 18px }}
.sp .crumbs a {{ color: var(--soft) }}
.sp .crumbs a:hover {{ color: var(--accent) }}
.sp .eyebrow {{ margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--accent); text-transform: uppercase; letter-spacing: .04em }}
.sp h1 {{ margin: 0 0 10px; font-size: clamp(26px, 5vw, 36px); line-height: 1.15; letter-spacing: -0.01em }}
.sp .lead {{ margin: 0 0 16px; font-size: 17px; color: var(--muted); line-height: 1.5 }}
.sp .tags {{ display: flex; flex-wrap: wrap; gap: 7px; margin: 0 0 20px }}
.sp .t {{ font-size: 12.5px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: var(--chip); color: var(--muted) }}
.sp .t.gold {{ background: var(--gold-lt); color: var(--gold-dk) }}
.sp .t.ok {{ background: var(--ok-bg); color: var(--ok) }}
.sp .t.pop {{ background: #FFF1D6; color: #7A4A00 }}
.sp .t.intl {{ background: #E1F3F8; color: #0B5E78 }}
.sp img.ph {{ display: block; width: 100%; height: auto; max-height: 420px; object-fit: cover; border-radius: 14px; border: 1px solid var(--line); margin: 0 0 22px; background: var(--chip) }}
.sp .body p {{ margin: 0 0 12px; line-height: 1.6; font-size: 16px }}
.sp dl {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 1px; margin: 24px 0; background: #fff; border: 1px solid var(--line); border-radius: 12px; overflow: hidden }}
.sp dl > div {{ background: #fff; padding: 12px 14px; box-shadow: 0 0 0 1px var(--line) }}
.sp dt {{ font-size: 12px; font-weight: 600; color: var(--soft); text-transform: uppercase; letter-spacing: .03em; margin: 0 0 3px }}
.sp dd {{ margin: 0; font-size: 15px; line-height: 1.45 }}
.sp h2 {{ font-size: 18px; margin: 28px 0 12px }}
.sp .links {{ display: flex; flex-wrap: wrap; gap: 8px }}
.sp .links a {{ font-size: 14.5px; font-weight: 600; padding: 9px 15px; border: 1px solid var(--field); border-radius: 10px; background: #fff }}
.sp .links a:hover {{ border-color: var(--accent); background: var(--accent-bg) }}
.sp .cta {{ display: inline-flex; margin: 26px 0 0; font-size: 15px; font-weight: 600; padding: 12px 20px; border-radius: 11px; background: var(--accent); color: #fff }}
.sp .cta:hover {{ background: var(--accent-dk); color: #fff }}
.sp .date {{ font-size: 13px; color: var(--faint); margin: 22px 0 0 }}
.sp .near {{ list-style: none; padding: 0; margin: 0; display: grid; gap: 8px }}
.sp .near a {{ display: block; padding: 12px 14px; border: 1px solid var(--line); border-radius: 11px; background: #fff; font-weight: 600; font-size: 15px }}
.sp .near a:hover {{ border-color: var(--accent); background: var(--accent-bg) }}
.sp .near span {{ display: block; font-weight: 400; font-size: 13.5px; color: var(--soft); margin-top: 2px }}
.sp footer {{ margin: 40px 0 0; padding: 18px 0 0; border-top: 1px solid var(--line); font-size: 13.5px; color: var(--soft) }}
.sp footer a {{ font-weight: 600 }}
.sp .dirs {{ font-size: 15px; line-height: 1.8 }}
.sp .note {{ margin: 24px 0 0; padding: 14px 16px; border: 1.5px dashed var(--field); border-radius: 12px; background: #fff; font-size: 14.5px; line-height: 1.55 }}
.sp .note p {{ margin: 0 0 6px }}
.sp .lsw {{ float: right; margin-left: 14px; font-weight: 600; color: var(--accent) }}
</style>
{jsonld}</head>
<body>
<div class="sp">
'''

def head(L='ru', alts='', **kw):
    return HEAD.format(htmllang='kk' if L == 'kz' else 'ru', oglocale='kk_KZ' if L == 'kz' else 'ru_RU',
                       alts=alts, **kw)


def alts_tag(base, ru_file, kz_file):
    """Ссылки на вторую языковую версию: поисковик покажет человеку страницу на его языке."""
    return ('<link rel="alternate" hreflang="ru" href="' + esc(base + ru_file) + '">\n'
            '<link rel="alternate" hreflang="kk" href="' + esc(base + kz_file) + '">\n'
            '<link rel="alternate" hreflang="x-default" href="' + esc(base + ru_file) + '">\n')


def lang_switch(L, ru_file, kz_file):
    if L == 'kz':
        return '<a class="lsw" href="' + esc(ru_file) + '" hreflang="ru" lang="ru">Русский</a>'
    return '<a class="lsw" href="' + esc(kz_file) + '" hreflang="kk" lang="kk">Қазақша</a>'


# Подписи страниц на двух языках. Адрес приложения: по-казахски сайт открывается с ?lang=kz.
UI = {
    'ru': {
        'app': './', 'home': './', 'crumb': u'Qosyl · сообщества Астаны',
        'free': u'Бесплатно', 'best': u'★ Партнёр', 'pop': u'Популярное', 'intl': u'Международное',
        'beg': u'Подходит новичкам', 'ok': u'Проверено', 'open': u'Открытые данные', 'dirs': u'Направления: ',
        'format': u'Формат', 'formats': {'offline': u'Офлайн', 'online': u'Онлайн', 'mixed': u'Онлайн и офлайн'},
        'sched': u'Расписание', 'addr': u'Адрес', 'dist': u'Район', 'dists': u'Районы', 'cost': u'Стоимость', 'langs': u'Языки', 'age': u'Возраст',
        'site': u'Официальный сайт', 'gis': u'2ГИС', 'gis_find': u'Найти в 2ГИС',
        'how_join': u'Как записаться', 'how_contact': u'Как связаться',
        'note': u'<strong>Карточка собрана из открытых источников.</strong> '
                u'Организатор её ещё не подтвердил — перед первым визитом уточните расписание и условия записи.',
        'sources': u'Источники: ', 'yours': u'Это ваше сообщество? ', 'yours_a': u'Подтвердите или дополните карточку',
        'cta': u'Открыть в каталоге', 'collected': u'Сведения собраны: ', 'checked': u'Данные проверены: ',
        'similar': u'Похожие сообщества в Астане', 'free_lc': u'бесплатно', 'faq': u'Частые вопросы',
        'topic_cta': u'Открыть каталог с фильтрами и картой', 'others': u'Другие направления',
        'eyebrow_n': lambda n: u'Каталог · ' + str(n) + ' ' + plural_ru(n),
        'desc_fallback': u' — сообщество для подростков Астаны',
        'greet': u'Здравствуйте! Я от Qosyl (qosyl.club). Хочу присоединиться к «%s» — подскажите, пожалуйста, как это сделать?',
        'foot_about': u'<strong>Qosyl</strong> — бесплатный каталог кружков, секций и клубов для подростков Астаны. Без регистрации.',
        'foot_open': u'Открыть каталог', 'foot_all': u'Все сообщества', 'foot_map': u'Карта',
        'foot_about_l': u'О проекте', 'foot_priv': u'Конфиденциальность',
    },
    'kz': {
        'app': './?lang=kz', 'home': './?lang=kz#/', 'crumb': u'Qosyl · Астана қауымдастықтары',
        'free': u'Тегін', 'best': u'★ Серіктес', 'pop': u'Танымал', 'intl': u'Халықаралық',
        'beg': u'Жаңадан бастаушыларға', 'ok': u'Тексерілген', 'open': u'Ашық деректер', 'dirs': u'Бағыттар: ',
        'format': u'Формат', 'formats': {'offline': u'Офлайн', 'online': u'Онлайн', 'mixed': u'Онлайн және офлайн'},
        'sched': u'Кесте', 'addr': u'Мекенжай', 'dist': u'Аудан', 'dists': u'Аудандар', 'cost': u'Бағасы', 'langs': u'Тілдер', 'age': u'Жасы',
        'site': u'Ресми сайт', 'gis': u'2ГИС', 'gis_find': u'2ГИС-тен табу',
        'how_join': u'Қалай жазылуға болады', 'how_contact': u'Байланыс',
        'note': u'<strong>Карточка ашық дереккөздерден жиналған.</strong> '
                u'Ұйымдастырушы оны әлі растаған жоқ — алғаш барар алдында кесте мен жазылу шарттарын нақтылаңыз.',
        'sources': u'Дереккөздер: ', 'yours': u'Бұл сіздің қауымдастығыңыз ба? ', 'yours_a': u'Карточканы растаңыз немесе толықтырыңыз',
        'cta': u'Каталогта ашу', 'collected': u'Мәліметтер жиналды: ', 'checked': u'Деректер тексерілді: ',
        'similar': u'Астанадағы ұқсас қауымдастықтар', 'free_lc': u'тегін', 'faq': u'Жиі қойылатын сұрақтар',
        'topic_cta': u'Сүзгілері мен картасы бар каталогты ашу', 'others': u'Басқа бағыттар',
        'eyebrow_n': lambda n: u'Каталог · ' + str(n) + u' қауымдастық',
        'desc_fallback': u' — Астана жасөспірімдеріне арналған қауымдастық',
        'greet': u'Сәлеметсіз бе! Мен Qosyl-дан жазып отырмын (qosyl.club). «%s» қауымдастығына қосылғым келеді — '
                 u'қалай қосылуға болатынын айтып жіберсеңіз.',
        'foot_about': u'<strong>Qosyl</strong> — Астана жасөспірімдеріне арналған үйірмелер, секциялар мен клубтардың '
                      u'тегін каталогы. Тіркелусіз.',
        'foot_open': u'Каталогты ашу', 'foot_all': u'Барлық қауымдастықтар', 'foot_map': u'Карта',
        'foot_about_l': u'Жоба туралы', 'foot_priv': u'Құпиялылық',
    },
}


def app_link(L, path):
    """Ссылка в приложение: ./#/club/x или ./?lang=kz#/club/x."""
    return UI[L]['app'] + '#/' + path


# Страницы направлений для поисковиков: по одной на то, что подростки и родители
# ищут словами («робототехника астана», «бесплатные кружки астана»).
# Тексты здесь — только то, что подтверждено источниками в карточках.
MIN_TOPIC = 2
OPEN_NOTE = (u'Пометка «Открытые данные» значит, что карточку мы собрали сами по официальным источникам — '
             u'городскому реестру кружков qosymsha.kz и сайтам организаций. Расписание и запись лучше уточнить у организатора.')
TOPIC_ORDER = ['free', 'eng', 'it', 'stem', 'debate', 'lang', 'sport', 'art', 'media', 'vol', 'biz']
TOPICS = {
    'free': {
        'file': 'besplatnye-kruzhki-astana.html', 'short': u'Бесплатные кружки',
        'h1': u'Бесплатные кружки и секции для подростков в Астане',
        'title': u'Бесплатные кружки и секции для подростков в Астане — {n} мест | Qosyl',
        'desc': u'Бесплатные кружки, спортивные секции и клубы Астаны для подростков: дворцы школьников, госцентры, '
                u'волонтёрство, разговорные клубы. Адреса и как записаться по ваучеру.',
        'intro': [u'Государственные дворцы школьников и комплексы Астаны ведут сотни групп по госзаказу — для ребёнка '
                  u'они бесплатные. Волонтёрские команды и разговорные клубы денег не берут вовсе. Здесь собраны места, '
                  u'где заниматься можно бесплатно.', OPEN_NOTE],
        'faq': [(u'Как записаться в бесплатный кружок в Астане?',
                 u'В государственные центры записываются через городской портал qosymsha.kz: получаете целевой ваучер, '
                 u'выбираете организацию и группу. Если в группе есть свободные места, зачисляют за 5 рабочих дней.'),
                (u'А в музыкальную или художественную школу?',
                 u'В детские музыкальные, художественные школы и школы искусств принимают по результатам собеседования '
                 u'и при наличии свободных мест.'),
                (u'Точно бесплатно?',
                 u'В каждой карточке указано, откуда взяты сведения. Если в центре есть и платные группы, '
                 u'уточните при записи, по какой группе вы идёте.')],
    },
    'eng': {
        'file': 'robototehnika-astana.html', 'short': u'Робототехника',
        'h1': u'Робототехника для подростков в Астане',
        'title': u'Кружки робототехники для подростков в Астане — {n} мест | Qosyl',
        'desc': u'Где в Астане заниматься робототехникой, 3D-моделированием, авиа- и ракетомоделированием: '
                u'кружки и центры для школьников с адресами, возрастом и ценой.',
        'intro': [u'Робототехника, 3D-моделирование, авиа- и ракетомоделирование, беспилотники и мейкерспейсы для '
                  u'подростков Астаны. Большая часть мест — государственные центры, где группы бесплатные по госзаказу.',
                  OPEN_NOTE],
    },
    'it': {
        'file': 'it-kruzhki-astana.html', 'short': u'IT и программирование',
        'h1': u'IT и программирование для подростков в Астане',
        'title': u'Кружки программирования и IT для подростков в Астане — {n} мест | Qosyl',
        'desc': u'Где подростку в Астане учиться программированию, IT и компьютерной графике: кружки, центры '
                u'и сообщества с адресами, возрастом и ценой.',
        'intro': [u'Программирование, компьютерная графика, IT-лаборатории и хакатоны для школьников Астаны: '
                  u'кружки при дворцах школьников и госкомплексах и сообщества, которые делают сами подростки.',
                  OPEN_NOTE],
    },
    'stem': {
        'file': 'nauka-olimpiady-astana.html', 'short': u'Наука и олимпиады',
        'h1': u'Наука и олимпиады: кружки для школьников Астаны',
        'title': u'Научные кружки и подготовка к олимпиадам в Астане — {n} мест | Qosyl',
        'desc': u'Физика, химия, биология, астрономия, математика и инженерные проекты: кружки для школьников Астаны '
                u'с адресами, возрастом и ценой.',
        'intro': [u'Физика, химия, биология, астрономия, математика, экология и инженерные проекты — кружки для '
                  u'школьников Астаны, которые готовятся к олимпиадам или просто любят науку.', OPEN_NOTE],
    },
    'debate': {
        'file': 'debaty-astana.html', 'short': u'Дебаты и MUN',
        'h1': u'Дебаты и MUN для школьников Астаны',
        'title': u'Дебатные клубы и турниры для школьников Астаны — {n} мест | Qosyl',
        'desc': u'Дебатные клубы, турниры и ораторское искусство для школьников Астаны: как начать и куда идти.',
        'intro': [u'Дебатные клубы, турниры и ораторское искусство для школьников Астаны. По словам проектного офиса '
                  u'дебатного движения города, дебатный клуб есть почти в каждой школе, а республиканский турнир идёт '
                  u'в казахской, русской и английской лигах.', OPEN_NOTE],
    },
    'lang': {
        'file': 'yazykovye-kluby-astana.html', 'short': u'Языки',
        'h1': u'Языковые и разговорные клубы для подростков в Астане',
        'title': u'Разговорные клубы и языковые кружки в Астане для подростков — {n} мест | Qosyl',
        'desc': u'Английский, казахский, китайский и другие языки: разговорные клубы и языковые кружки Астаны '
                u'для подростков, в том числе бесплатные.',
        'intro': [u'Разговорные клубы и языковые кружки для подростков Астаны: английский, казахский, китайский и другие '
                  u'языки — в бесплатных клубах и группах государственных центров.', OPEN_NOTE],
    },
    'sport': {
        'file': 'sportivnye-sekcii-astana.html', 'short': u'Спорт',
        'h1': u'Спортивные секции для подростков в Астане',
        'title': u'Спортивные секции для подростков в Астане — {n} мест | Qosyl',
        'desc': u'Футбол, баскетбол, волейбол, единоборства, плавание, шахматы и национальные виды спорта: '
                u'секции Астаны для подростков с адресами и ценой.',
        'intro': [u'Спортивные секции для подростков Астаны: футбол, баскетбол, волейбол, единоборства, плавание, '
                  u'шахматы и национальные виды спорта. В государственных центрах группы бесплатные по госзаказу.',
                  OPEN_NOTE],
    },
    'art': {
        'file': 'tvorcheskie-kruzhki-astana.html', 'short': u'Искусство и музыка',
        'h1': u'Творческие кружки для подростков в Астане',
        'title': u'Творческие кружки в Астане: танцы, вокал, театр, рисование — {n} мест | Qosyl',
        'desc': u'Танцы, вокал, театр, домбыра, рисование, дизайн и керамика: творческие кружки Астаны для подростков '
                u'с адресами, возрастом и ценой.',
        'intro': [u'Творческие кружки для подростков Астаны: танцы, вокал, театр, домбыра и другие инструменты, '
                  u'рисование, дизайн и керамика.', OPEN_NOTE],
    },
    'media': {
        'file': 'media-zhurnalistika-astana.html', 'short': u'Медиа и журналистика',
        'h1': u'Медиа и журналистика для подростков в Астане',
        'title': u'Медиа, журналистика и видео для подростков в Астане — {n} мест | Qosyl',
        'desc': u'Журналистика, видео, кино и анимация для подростков Астаны: кружки и медиацентры с адресами и ценой.',
        'intro': [u'Журналистика, видео, кино, анимация и медиацентры для подростков Астаны — где научиться снимать, '
                  u'монтировать и писать.', OPEN_NOTE],
    },
    'vol': {
        'file': 'volonterstvo-astana.html', 'short': u'Волонтёрство и экология',
        'h1': u'Волонтёрство и экология для подростков в Астане',
        'title': u'Волонтёрство для подростков в Астане: команды и проекты — {n} мест | Qosyl',
        'desc': u'Волонтёрские команды, экология, туризм и краеведение для подростков Астаны: куда прийти помогать '
                u'и с какого возраста берут.',
        'intro': [u'Волонтёрство, экология, туризм и краеведение для подростков Астаны: команды на больших событиях, '
                  u'экологические кружки и платформы, где можно найти проект. В большинстве команд из каталога '
                  u'берут с 14 лет.', OPEN_NOTE],
    },
    'biz': {
        'file': 'biznes-startapy-astana.html', 'short': u'Бизнес и стартапы',
        'h1': u'Бизнес и стартапы для школьников Астаны',
        'title': u'Стартапы и предпринимательство для школьников Астаны — {n} мест | Qosyl',
        'desc': u'Хакатоны, стартап-сообщества и предпринимательство для школьников Астаны.',
        'intro': [u'Хакатоны, стартап-сообщества и предпринимательство для школьников Астаны.', OPEN_NOTE],
    },
}


# Казахские версии страниц направлений: те же ключи, тексты — в _tools/topics-kz.json.
TOPICS_KZ = json.load(io.open(os.path.join(TOOLS, 'topics-kz.json'), encoding='utf-8'))


def topic_t(key, L='ru'):
    return TOPICS_KZ[key] if L == 'kz' else TOPICS[key]

SITEMAP_XSL = u"""<?xml version="1.0" encoding="UTF-8"?>
<!-- Оформление для карты сайта: браузер показывает таблицу, робот видит обычный XML.
     Расширение .xml намеренно: GitHub Pages отдаёт его с типом application/xml,
     а Safari принимает таблицу стилей только с XML-типом. -->
<xsl:stylesheet version="1.0"
  xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9">
<xsl:output method="html" encoding="UTF-8" indent="yes"/>
<xsl:template match="/">
<html lang="ru">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="robots" content="noindex"/>
<title>Карта сайта — Qosyl</title>
<style>
body { margin:0; background:#fff; color:#1B2440; font-family:"Golos Text",system-ui,-apple-system,sans-serif; -webkit-font-smoothing:antialiased }
.wrap { max-width:860px; margin:0 auto; padding:34px 20px 70px }
a { color:#2F6BFF; text-decoration:none }
a:hover { color:#1B52DA; text-decoration:underline }
.crumbs { font-size:13px; color:#7A8396; margin:0 0 18px }
h1 { font-size:30px; margin:0 0 10px; letter-spacing:-0.01em }
.lead { color:#5A6478; font-size:16px; line-height:1.55; margin:0 0 6px }
.count { font-size:13px; color:#7A8396; margin:0 0 22px }
table { width:100%; border-collapse:collapse; font-size:15px }
th { text-align:left; font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:#7A8396; padding:0 10px 9px; border-bottom:1px solid #E3E8F0 }
td { padding:11px 10px; border-bottom:1px solid #EFF2F7; vertical-align:top; word-break:break-all }
tr:hover td { background:#F7F9FF }
th.n, td.n { text-align:right; white-space:nowrap; width:92px; word-break:normal }
td.n { color:#7A8396; font-size:13.5px }
.foot { margin:28px 0 0; font-size:13.5px; color:#7A8396; line-height:1.6 }
@media (max-width:520px) { th.n, td.n { display:none } h1 { font-size:24px } }
</style>
</head>
<body>
<div class="wrap">
<p class="crumbs"><a href="/">Qosyl · сообщества Астаны</a> → Карта сайта</p>
<h1>Карта сайта</h1>
<p class="lead">Список всех страниц сайта для поисковых роботов Google и Яндекса.</p>
<p class="count">Адресов: <xsl:value-of select="count(s:urlset/s:url)"/></p>
<table>
<tr><th>Адрес страницы</th><th class="n">Приоритет</th></tr>
<xsl:for-each select="s:urlset/s:url">
<tr>
<td><a href="{s:loc}"><xsl:value-of select="s:loc"/></a></td>
<td class="n"><xsl:value-of select="s:priority"/></td>
</tr>
</xsl:for-each>
</table>
<p class="foot">Файл обновляется генератором при каждом пополнении каталога.<br/>
<a href="/">Открыть каталог</a> · <a href="/catalog.html">Все сообщества</a></p>
</div>
</body>
</html>
</xsl:template>
</xsl:stylesheet>
"""

def also_of(c, cats):
    """Другие секции большого центра (дворца школьников и т. п.)."""
    return [x for x in (c.get('also') or []) if x in cats and x != c.get('cat')]


def in_topic(c, key, cats):
    if key == 'free':
        return is_free(c)
    return c.get('cat') == key or key in also_of(c, cats)


def is_free(c):
    if isinstance(c.get('free'), bool):
        return c['free']
    t = ' '.join(loc(c.get('cost'), l) for l in ('ru', 'kz', 'en')).lower()
    return bool(re.search(u'беспла|тегін|free', t))


def is_open(c):
    return bool(c.get('open')) and not c.get('verified')


def topic_name(key, L='ru'):
    return topic_t(key, L)['file']


def catalog_file(L='ru'):
    return 'catalog-kz.html' if L == 'kz' else 'catalog.html'


def foot(topics_live, L='ru'):
    U = UI[L]
    links = ' · '.join('<a href="' + topic_name(k, L) + '">' + esc(topic_t(k, L)['short']) + '</a>'
                       for k in TOPIC_ORDER if k in topics_live)
    if CAMPS_LIVE and L == 'ru':
        links += (u' · ' if links else u'') + u'<a href="' + CAMPS_HUB + u'">Летние лагеря за границей</a>'
    return (u'<footer>\n<p>' + U['foot_about'] + u'</p>\n'
            + (u'<p>' + links + u'</p>\n' if links else u'')
            + u'<p><a href="' + app_link(L, 'catalog') + '">' + U['foot_open'] + '</a> · <a href="' + catalog_file(L) + '">' +
              U['foot_all'] + '</a> · <a href="' + app_link(L, 'map') + '">' + U['foot_map'] + '</a> · <a href="' +
              app_link(L, 'about') + '">' + U['foot_about_l'] + '</a> · <a href="' + app_link(L, 'privacy') + '">' +
              U['foot_priv'] + '</a></p>\n</footer>\n</div>\n</body>\n</html>\n')


def breadcrumbs(base, items):
    """items: [(название, адрес или None)] — последняя крошка без ссылки."""
    return {'@type': 'BreadcrumbList', 'itemListElement': [
        dict({'@type': 'ListItem', 'position': i + 1, 'name': n}, **({'item': u} if u else {}))
        for i, (n, u) in enumerate(items)]}


def ld_script(graph):
    return ('<script type="application/ld+json">' +
            json.dumps({'@context': 'https://schema.org', '@graph': graph}, ensure_ascii=False) +
            '</script>\n')


def community_page(c, cats, base, siblings, topics_live, L='ru'):
    U = UI[L]
    slug = c.get('slug') or c.get('id')
    name = loc(c.get('name'), L)
    cat_id = c.get('cat')
    cat = cats.get(cat_id, {}).get(L, '')
    tag = loc(c.get('tag'), L)
    about = loc(c.get('about'), L)
    url = base + page_name(slug, L)
    desc = cut(tag or about or (name + U['desc_fallback']))
    also = also_of(c, cats)
    web = str(c.get('web') or '')
    web = web if web.startswith('http') else ''

    photo = str(c.get('photo') or '')
    local_photo = photo and not photo.startswith('data:')
    image = (base + photo) if local_photo and not photo.startswith('http') else \
            (photo if photo.startswith('http') else base + OG_IMAGE)

    org = {
        '@type': 'SportsOrganization' if cat_id == 'sport' else 'EducationalOrganization',
        '@id': url + '#org',
        'name': name,
        'description': cut(about or tag, 300),
        'url': url,
        'address': {'@type': 'PostalAddress', 'addressLocality': CITY, 'addressCountry': 'KZ'},
    }
    if has(c.get('addr')) and not re.search(u'онлайн', loc(c.get('addr')), re.I):
        org['address']['streetAddress'] = loc(c.get('addr'), L)
    if c.get('lat') and c.get('lng'):
        org['geo'] = {'@type': 'GeoCoordinates', 'latitude': c['lat'], 'longitude': c['lng']}
    if c.get('tel'):
        org['telephone'] = '+' + digits(c['tel'])
    same = []
    if web:
        same.append(web)
    if c.get('ig'):
        same.append('https://instagram.com/' + str(c['ig']).lstrip('@'))
    if c.get('tg'):
        same.append('https://t.me/' + str(c['tg']).lstrip('@'))
    if same:
        org['sameAs'] = same
    if local_photo:
        org['image'] = base + photo
    topic_url = base + (topic_name(cat_id, L) if cat_id in topics_live else catalog_file(L))
    crumbs = breadcrumbs(base, [(u'Qosyl', base), (cat, topic_url), (name, None)])
    title = name + ' — ' + (cat + u', Астана' if L == 'kz' else lower_first(cat) + u' в Астане') + ' | Qosyl'

    out = [head(L=L, alts=alts_tag(base, page_name(slug), page_name(slug, 'kz')), stats=stats_tag(),
        title=esc(title),
        desc=esc(desc), url=esc(url), ogtype='website',
        ogtitle=esc(name + ' · ' + cat + ', Астана'), image=esc(image),
        jsonld=ld_script([org, crumbs]))]

    out.append('<p class="crumbs">' + lang_switch(L, page_name(slug), page_name(slug, 'kz')) +
               '<a href="' + U['home'] + '">' + U['crumb'] + '</a> → <a href="' +
               esc(topic_name(cat_id, L) if cat_id in topics_live else catalog_file(L)) + '">' + esc(cat) + '</a></p>')
    out.append('<p class="eyebrow">' + esc(cat) + '</p>')
    out.append('<h1>' + esc(name) + '</h1>')
    if tag:
        out.append('<p class="lead">' + esc(tag) + '</p>')

    tags = []
    if has(c.get('age')):
        tags.append('<span class="t">' + esc(c.get('age')) + '</span>')
    if is_free(c):
        tags.append('<span class="t ok">' + U['free'] + '</span>')
    if c.get('featured'):  # платное размещение — на сайте объяснено в «О проекте»
        tags.append('<span class="t gold">' + U['best'] + '</span>')
    marks = c.get('marks') or []
    if 'popular' in marks:
        tags.append('<span class="t pop">' + U['pop'] + '</span>')
    if 'intl' in marks:
        tags.append('<span class="t intl">' + U['intl'] + '</span>')
    if c.get('beginner'):
        tags.append('<span class="t">' + U['beg'] + '</span>')
    if c.get('verified'):
        tags.append('<span class="t ok">' + U['ok'] + '</span>')
    elif is_open(c):
        tags.append('<span class="t">' + U['open'] + '</span>')
    out.append('<div class="tags">' + ''.join(tags) + '</div>')

    if also:
        out.append('<p class="dirs">' + U['dirs'] + ', '.join(
            ('<a href="' + topic_name(x, L) + '">' + esc(cats[x][L]) + '</a>') if x in topics_live else esc(cats[x][L])
            for x in [cat_id] + also) + '</p>')

    if photo:
        alt = name + (u' — Астана' if L == 'kz' else ' — ' + lower_first(cat) + u' в Астане')
        out.append('<img class="ph" src="' + esc(photo) + '" alt="' + esc(alt) + '" width="760" height="420">')

    if about:
        out.append('<div class="body">' + paras(about) + '</div>')

    facts = [(U['sched'], loc(c.get('sched'), L)), (U['format'], U['formats'].get(c.get('format') or '', '')),
             (U['addr'], loc(c.get('addr'), L)),
             (U['dists'] if len(dists_of(c)) > 1 else U['dist'],
              ', '.join(x for x in (DISTRICT_NAMES[L].get(d, '') for d in dists_of(c)) if x)),
             (U['cost'], loc(c.get('cost'), L)), (U['langs'], loc(c.get('langs'), L)),
             (U['age'], c.get('age'))]
    rows = ['<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>'
            for k, v in facts if has(v)]
    if rows:
        out.append('<dl>' + ''.join(rows) + '</dl>')

    links = []
    tel = digits(c.get('tel'))
    if tel:
        links.append('<a href="https://wa.me/' + tel + '?text=' + esc(quote(U['greet'] % name)) + '" target="_blank" rel="noopener"' +
                     click('contact/whatsapp/' + slug, name + ' — whatsapp') + '>WhatsApp</a>')
    if web:
        links.append('<a href="' + esc(web) + '" target="_blank" rel="noopener"' + click('contact/website/' + slug, name + ' — website') + '>' + U['site'] + '</a>')
    if c.get('ig'):
        links.append('<a href="https://instagram.com/' + esc(str(c['ig']).lstrip('@')) +
                     '" target="_blank" rel="noopener"' + click('contact/instagram/' + slug, name + ' — instagram') + '>Instagram</a>')
    if c.get('tg'):
        links.append('<a href="https://t.me/' + esc(str(c['tg']).lstrip('@')) +
                     '" target="_blank" rel="noopener"' + click('contact/telegram/' + slug, name + ' — telegram') + '>Telegram</a>')
    if tel:
        links.append('<a href="tel:+' + tel + '"' + click('contact/call/' + slug, name + ' — call') + '>' + esc(loc(c.get('tel'), L)) + '</a>')
    if c.get('lat') and c.get('lng'):
        links.append('<a href="https://www.google.com/maps/search/?api=1&amp;query=' +
                     str(c['lat']) + ',' + str(c['lng']) + '" target="_blank" rel="noopener">Google Maps</a>')
        links.append('<a href="https://2gis.kz/astana/geo/' + str(c['lng']) + ',' + str(c['lat']) +
                     '" target="_blank" rel="noopener">' + U['gis'] + '</a>')
    elif has(c.get('addr')) and not re.search(u'онлайн', loc(c.get('addr')), re.I) and \
            loc(c.get('addr')).strip().lower() not in (u'астана', 'astana'):
        # Поиск в 2ГИС — по-русски на обеих версиях: так он находит надёжнее.
        q = loc(c.get('name')) + ', ' + loc(c.get('addr')) + ', ' + CITY
        links.append('<a href="https://2gis.kz/astana/search/' + esc(quote(q)) + '" target="_blank" rel="noopener">' + U['gis_find'] + '</a>')
    if links:
        out.append('<h2>' + (U['how_join'] if is_open(c) else U['how_contact']) + '</h2><div class="links">' + ''.join(links) + '</div>')

    if is_open(c):
        src = [s for s in (c.get('src') or []) if isinstance(s, dict) and str(s.get('u', '')).startswith('http')]
        out.append('<div class="note"><p>' + U['note'] + '</p>' +
                   ('<p>' + U['sources'] + ', '.join('<a href="' + esc(s['u']) + '" rel="nofollow noopener" target="_blank">' +
                                                     esc(s.get('n') or s['u']) + '</a>' for s in src) + '.</p>' if src else '') +
                   '<p>' + U['yours'] + '<a href="' + app_link(L, 'join/' + esc(slug)) + '">' + U['yours_a'] + '</a>.</p></div>')

    out.append('<a class="cta" href="' + app_link(L, 'club/' + esc(slug)) + '">' + U['cta'] + '</a>')

    if c.get('checked'):
        out.append('<p class="date">' + (U['collected'] if is_open(c) else U['checked']) +
                   esc(human_date(c['checked'], L)) + '</p>')

    near = [s for s in siblings if s is not c and in_topic(s, cat_id, cats)][:4]
    if near:
        items = []
        for s in near:
            meta = ' · '.join(x for x in [s.get('age'), loc(s.get('cost'), L)] if has(x))
            items.append('<li><a href="' + page_name(s.get('slug') or s.get('id'), L) + '"><b>' +
                         esc(loc(s.get('name'), L)) + '</b><span>' + esc(meta) + '</span></a></li>')
        out.append('<h2>' + U['similar'] + '</h2><ul class="near">' + ''.join(items) + '</ul>')

    out.append(foot(topics_live, L))
    return ''.join(out)


def list_items(clubs, L='ru'):
    items = []
    for c in clubs:
        meta = ' · '.join(x for x in [c.get('age'), UI[L]['free_lc'] if is_free(c) else '', loc(c.get('addr'), L)]
                          if has(x))
        items.append('<li><a href="' + page_name(c.get('slug') or c.get('id'), L) + '"><b>' +
                     esc(loc(c.get('name'), L)) + '</b><span>' + esc(cut(loc(c.get('tag'), L), 140)) +
                     (('<br>' + esc(meta)) if meta else '') + '</span></a></li>')
    return '<ul class="near">' + ''.join(items) + '</ul>'


def ordered(clubs, key=None, L='ru'):
    """Сначала подтверждённые организаторами, потом открытые данные; внутри — где тема основная."""
    return sorted(clubs, key=lambda c: (1 if is_open(c) else 0,
                                        0 if (key is None or c.get('cat') == key) else 1,
                                        loc(c.get('name')).lower()))


def topic_page(key, clubs, cats, base, topics_live, L='ru'):
    U, t = UI[L], topic_t(key, L)
    url = base + t['file']
    sel = ordered([c for c in clubs if in_topic(c, key, cats)], None if key == 'free' else key, L)
    n = len(sel)
    if L == 'kz':
        title = t['title'].replace('{n}', str(n))
    else:
        title = t['title'].replace('{n} мест', str(n) + ' ' + plural_ru(n, (u'место', u'места', u'мест')))
    item_list = {'@type': 'ItemList', 'name': t['h1'], 'numberOfItems': n, 'itemListElement': [
        {'@type': 'ListItem', 'position': i + 1, 'url': base + page_name(c.get('slug') or c.get('id'), L),
         'name': loc(c.get('name'), L)} for i, c in enumerate(sel)]}
    page = {'@type': 'CollectionPage', '@id': url, 'url': url, 'name': title, 'inLanguage': 'kk' if L == 'kz' else 'ru',
            'isPartOf': {'@id': base + '#site'}, 'mainEntity': item_list}
    crumbs = breadcrumbs(base, [(u'Qosyl', base), (t['short'], None)])
    out = [head(L=L, alts=alts_tag(base, topic_name(key), topic_name(key, 'kz')), stats=stats_tag(), title=esc(title),
                desc=esc(cut(t['desc'])), url=esc(url), ogtype='website',
                ogtitle=esc(t['h1']), image=esc(base + OG_IMAGE), jsonld=ld_script([page, crumbs]))]
    out.append('<p class="crumbs">' + lang_switch(L, topic_name(key), topic_name(key, 'kz')) +
               '<a href="' + U['home'] + '">' + U['crumb'] + '</a> → ' + esc(t['short']) + '</p>')
    out.append('<p class="eyebrow">' + U['eyebrow_n'](n) + '</p>')
    out.append('<h1>' + esc(t['h1']) + '</h1>')
    out.append('<div class="body">' + ''.join('<p>' + esc(p) + '</p>' for p in t['intro']) + '</div>')
    out.append(list_items(sel, L))
    if t.get('faq'):
        out.append('<h2>' + U['faq'] + '</h2><div class="body">' + ''.join(
            '<p><strong>' + esc(q) + '</strong><br>' + esc(a) + '</p>' for q, a in t['faq']) + '</div>')
    out.append('<a class="cta" href="' + app_link(L, 'catalog') + '">' + U['topic_cta'] + '</a>')
    others = [k for k in TOPIC_ORDER if k in topics_live and k != key]
    if others:
        out.append('<h2>' + U['others'] + '</h2><p class="dirs">' + ' · '.join(
            '<a href="' + topic_name(k, L) + '">' + esc(topic_t(k, L)['short']) + '</a>' for k in others) + '</p>')
    out.append(foot(topics_live, L))
    return ''.join(out)


def plural_ru(n, forms=(u'сообщество', u'сообщества', u'сообществ')):
    n10, n100 = n % 10, n % 100
    if n10 == 1 and n100 != 11:
        return forms[0]
    if 2 <= n10 <= 4 and not 12 <= n100 <= 14:
        return forms[1]
    return forms[2]


def lower_first(s):
    """«Дебаты и MUN» → «дебаты и MUN»: аббревиатуры не трогаем."""
    return s[:1].lower() + s[1:] if s else s


CATALOG_TXT = {
    'ru': {'title': u'Все кружки, секции и клубы Астаны для подростков — список | Qosyl',
           'desc': u'Полный список сообществ Астаны для подростков: дворцы школьников, кружки, спортивные секции, '
                   u'дебаты, языковые клубы, волонтёрство. Адреса, цена и как записаться.',
           'og': u'Все сообщества Астаны для подростков', 'crumb': u'Все сообщества', 'h1': u'Все сообщества Астаны',
           'lead': lambda n: u'Список для поиска и навигации: ' + str(n) + ' ' + plural_ru(n) +
                             u'. Удобнее искать в <a href="./#/catalog">каталоге</a> — там фильтры, карта и поиск.'},
    'kz': {'title': u'Астана жасөспірімдеріне арналған барлық үйірмелер, секциялар мен клубтар — тізім | Qosyl',
           'desc': u'Астананың жасөспірімдерге арналған барлық қауымдастықтары: оқушылар сарайлары, үйірмелер, '
                   u'спорт секциялары, дебат, тіл клубтары, волонтерлік. Мекенжайы, бағасы және қалай жазылуға болады.',
           'og': u'Астананың жасөспірімдерге арналған барлық қауымдастықтары', 'crumb': u'Барлық қауымдастықтар',
           'h1': u'Астананың барлық қауымдастықтары',
           'lead': lambda n: u'Іздеу мен шарлауға арналған тізім: ' + str(n) + u' қауымдастық. Сүзгі, карта және '
                             u'іздеу бар <a href="./?lang=kz#/catalog">каталогта</a> іздеу ыңғайлырақ.'},
}


def catalog_page(clubs, cats, base, topics_live, L='ru'):
    U, X = UI[L], CATALOG_TXT[L]
    url = base + catalog_file(L)
    out = [head(L=L, alts=alts_tag(base, catalog_file(), catalog_file('kz')), stats=stats_tag(),
        title=esc(X['title']), desc=esc(X['desc']),
        url=esc(url), ogtype='website',
        ogtitle=esc(X['og']), image=esc(base + OG_IMAGE),
        jsonld=ld_script([breadcrumbs(base, [(u'Qosyl', base), (X['crumb'], None)])]))]
    out.append('<p class="crumbs">' + lang_switch(L, catalog_file(), catalog_file('kz')) +
               '<a href="' + U['home'] + '">' + U['crumb'] + '</a> → ' + X['crumb'] + '</p>')
    out.append('<h1>' + X['h1'] + '</h1>')
    out.append('<p class="lead">' + X['lead'](len(clubs)) + '</p>')
    for cid in [k for k in cats if any(c.get('cat') == k for c in clubs)]:
        h = esc(cats[cid][L])
        if cid in topics_live:
            h = '<a href="' + topic_name(cid, L) + '">' + h + '</a>'
        out.append('<h2>' + h + '</h2>')
        out.append(list_items(ordered([c for c in clubs if c.get('cat') == cid], cid, L), L))
    out.append(foot(topics_live, L))
    return ''.join(out)


# ---------- Летние лагеря (camps.json) ----------
# В приложении лагеря живут только по адресу #/camps — поисковики такие адреса
# почти не видят. Поэтому для каждой программы делаем обычную страницу и общую
# страницу-список. Это реклама партнёра, так и подписываем на каждой странице.
CAMPS_HUB = 'letnie-lagerya-za-granitsey.html'
CAMP_FILES = {'japan': 'lager-v-yaponii.html', 'europe': 'lager-v-evrope.html', 'england': 'lager-v-anglii.html'}
CAMPS_LIVE = []  # заполняется в main(): список программ, у которых есть страницы
CUR = {u'$': 'USD', u'€': 'EUR', u'£': 'GBP', u'₸': 'KZT'}


def camp_file(p):
    return CAMP_FILES.get(p.get('slug'), 'lager-' + str(p.get('slug')) + '.html')


def camp_where(p):
    """«Лето в Японии» → «в Японии»: так строим «Летний лагерь в Японии»."""
    t = loc(p.get('title'))
    m = re.match(u'^Лето\\s+(в\\s+.+)$', t)
    return m.group(1) if m else u'— ' + t


def camp_year(p):
    m = re.match(r'(\d{4})', str(p.get('start') or ''))
    return m.group(1) if m else ''


def camp_offer(p, url):
    price = str(p.get('price') or '')
    cur = next((v for k, v in CUR.items() if k in price), None)
    num = digits(price)
    if not cur or not num:
        return None
    return {'@type': 'Offer', 'price': num, 'priceCurrency': cur, 'url': url}


def camp_wa(p):
    """Ссылка в WhatsApp организатора с тем же «Я от Qosyl…», что и в приложении."""
    tel = digits(p.get('wa'))
    if not tel:
        return ''
    text = u'Здравствуйте! Я от Qosyl (qosyl.club). Интересует программа «%s» — %s.' % (
        loc(p.get('title')), p.get('wa_word') or '')
    return 'https://wa.me/' + tel + '?text=' + quote(text)


def camp_ad_note(prov, updated):
    return (u'Поездки организует ' + prov.get('name', '') + u'. Qosyl рекомендует эти программы как партнёр — '
            u'это реклама. Цены и даты — от организатора, обновлено ' + human_date(updated) + u'.')


def camp_items(v):
    """Списки в camps.json хранятся как {ru: [...], kz: [...], en: [...]}."""
    if isinstance(v, dict):
        v = v.get('ru') or v.get('en') or []
    return [loc(x) for x in (v or []) if loc(x)]


def low_first(t):
    """«Перелёт, страховка» → «перелёт, страховка» внутри фразы; «SIM-карта» не трогаем."""
    return t[:1].lower() + t[1:] if len(t) > 1 and t[0].isupper() and not t[1].isupper() else t


def camp_meta(p):
    age = str(p.get('age') or '').strip()
    return [x for x in [loc(p.get('dates')) + (' ' + camp_year(p) if camp_year(p) else ''), loc(p.get('len')),
                        (age + u' лет') if age else '', str(p.get('price') or '') + ' ' + loc(p.get('price_note'))]
            if x.strip()]


def camp_page(p, prov, base, updated, topics_live):
    url = base + camp_file(p)
    title_ru = loc(p.get('title'))
    where = camp_where(p)
    year = camp_year(p)
    age = str(p.get('age') or '').strip()
    h1 = u'Летний лагерь ' + where + u' для подростков из Казахстана'
    title = h1 + (u' — ' + year if year else '') + u' | Qosyl'
    desc = cut(loc(p.get('lead')) + ' ' + ', '.join(camp_meta(p)) + '.')
    img = str(p.get('hero') or p.get('cover') or '')
    image = base + img if img else base + OG_IMAGE

    trip = {'@type': 'Trip', '@id': url + '#trip', 'name': h1, 'description': loc(p.get('lead')), 'url': url,
            'image': image, 'provider': {'@type': 'Organization', 'name': prov.get('name', '')}}
    if prov.get('ig'):
        trip['provider']['sameAs'] = 'https://instagram.com/' + prov['ig']
    if p.get('start'):
        trip['departureTime'] = p['start']
    if p.get('end'):
        trip['arrivalTime'] = p['end']
    offer = camp_offer(p, url)
    if offer:
        trip['offers'] = offer
    if p.get('route'):
        trip['itinerary'] = {'@type': 'ItemList', 'itemListElement': [
            {'@type': 'ListItem', 'position': i + 1, 'item': {'@type': 'Place', 'name': loc(r.get('c'))}}
            for i, r in enumerate(p['route'])]}
    crumbs = breadcrumbs(base, [(u'Qosyl', base), (u'Летние лагеря за границей', base + CAMPS_HUB), (title_ru, None)])

    out = [head(stats=stats_tag(), title=esc(title), desc=esc(desc), url=esc(url), ogtype='website',
                       ogtitle=esc(title_ru + u' · лагерь для подростков' + (u', ' + year if year else '')),
                       image=esc(image), jsonld=ld_script([trip, crumbs]))]
    out.append('<p class="crumbs"><a href="./">Qosyl · сообщества Астаны</a> → <a href="' + CAMPS_HUB +
               u'">Летние лагеря за границей</a></p>')
    out.append(u'<p class="eyebrow">Реклама · программа ' + esc(prov.get('name', '')) + '</p>')
    out.append('<h1>' + esc(h1) + '</h1>')
    out.append('<p class="lead">' + esc(loc(p.get('lead'))) + '</p>')
    tags = ''.join('<span class="t">' + esc(x) + '</span>' for x in camp_meta(p)[:3])
    if p.get('price'):
        tags += '<span class="t gold">' + esc(str(p['price']) + ' ' + loc(p.get('price_note'))) + '</span>'
    out.append('<div class="tags">' + tags + '</div>')
    if img:
        out.append('<img class="ph" src="' + esc(img) + '" alt="' + esc(title_ru) + '" width="760" height="420">')

    facts = [(u'Даты', loc(p.get('dates')) + (' ' + year if year else '')), (u'Длительность', loc(p.get('len'))),
             (u'Возраст', (age + u' лет') if age else ''), (u'Маршрут', loc(p.get('where'))),
             (u'Стоимость', str(p.get('price') or '') + ' ' + loc(p.get('price_note'))),
             (u'Кто рядом', loc(p.get('care'))),
             (u'Организатор', prov.get('name', ''))]
    out.append('<dl>' + ''.join('<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>'
                                for k, v in facts if v.strip()) + '</dl>')

    if p.get('route'):
        out.append('<h2>' + esc(loc(p.get('route_h')) or u'Маршрут') + '</h2><div class="body">' + ''.join(
            '<p><strong>' + esc(loc(r.get('c'))) + '</strong> — ' + esc(loc(r.get('w'))) + '</p>'
            for r in p['route']) + '</div>')
    if p.get('highlights'):
        out.append(u'<h2>Главное в поездке</h2><div class="body">' + ''.join(
            '<p><strong>' + esc(loc(h.get('k'))) + '.</strong> ' + esc(loc(h.get('t'))) + '</p>'
            for h in p['highlights']) + '</div>')

    def bullets(items):
        return '<div class="body">' + ''.join('<p>— ' + esc(x) + '</p>' for x in items) + '</div>'
    def loc_list(v):
        """Списки в camps.json хранятся как {ru: [...], kz: [...], en: [...]}."""
        if isinstance(v, dict):
            v = v.get('ru') or v.get('en') or []
        return [loc(x) for x in (v or []) if loc(x)]
    inc = loc_list(p.get('inc'))
    exc = loc_list(p.get('exc'))
    if inc:
        out.append(u'<h2>Что входит в ' + esc(p.get('price', '')) + '</h2>' + bullets(inc))
    if exc:
        out.append(u'<h2>Что оплачивается отдельно</h2>' + bullets(exc))
    if loc(p.get('know')):
        out.append(u'<div class="note"><p><strong>Важно знать.</strong> ' + esc(loc(p.get('know'))) + '</p></div>')

    links = []
    wa = camp_wa(p)
    if wa:
        links.append('<a href="' + esc(wa) + '" target="_blank" rel="noopener"' + click('contact/camp-wa/camps-' + p['slug'], u'Лагеря ' + p['slug'] + ' — camp-wa') + u'>WhatsApp организатора</a>')
    links.append('<a href="./#/camps/' + esc(p['slug']) + u'">Оставить заявку — перезвонят</a>')
    if prov.get('ig'):
        links.append('<a href="https://instagram.com/' + esc(prov['ig']) + '" target="_blank" rel="noopener">Instagram @' +
                     esc(prov['ig']) + '</a>')
    out.append(u'<h2>Как записаться</h2><div class="links">' + ''.join(links) + '</div>')
    out.append('<a class="cta" href="./#/camps/' + esc(p['slug']) + u'">Открыть программу с фото</a>')
    out.append('<div class="note"><p>' + esc(camp_ad_note(prov, updated)) + '</p>' +
               ('<p>' + esc(loc(p.get('credit'))) + '</p>' if loc(p.get('credit')) else '') + '</div>')

    others = [x for x in CAMPS_LIVE if x is not p]
    if others:
        out.append(u'<h2>Другие летние программы</h2><ul class="near">' + ''.join(
            '<li><a href="' + camp_file(x) + '"><b>' + esc(loc(x.get('title'))) + '</b><span>' +
            esc(' · '.join(camp_meta(x))) + '</span></a></li>' for x in others) + '</ul>')
    out.append(foot(topics_live))
    return ''.join(out)


def camps_hub(progs, provs, base, updated, topics_live):
    url = base + CAMPS_HUB
    year = max([camp_year(p) for p in progs] or [''])
    h1 = u'Летние лагеря за границей для подростков из Казахстана' + (u' — ' + year if year else '')
    title = h1 + u' | Qosyl'
    desc = cut(u'Летние программы для школьников из Казахстана: ' +
               ', '.join(camp_where(p).replace(u'в ', '', 1) for p in progs) +
               u'. Английский, путешествия, группа летит с сопровождающим. Даты, цены и что входит.')
    items = {'@type': 'ItemList', 'name': h1, 'numberOfItems': len(progs), 'itemListElement': [
        {'@type': 'ListItem', 'position': i + 1, 'url': base + camp_file(p), 'name': loc(p.get('title'))}
        for i, p in enumerate(progs)]}
    page = {'@type': 'CollectionPage', '@id': url, 'url': url, 'name': title, 'inLanguage': 'ru',
            'mainEntity': items}
    crumbs = breadcrumbs(base, [(u'Qosyl', base), (u'Летние лагеря за границей', None)])
    img = str(progs[0].get('hero') or progs[0].get('cover') or '') if progs else ''
    out = [head(stats=stats_tag(), title=esc(title), desc=esc(desc), url=esc(url), ogtype='website', ogtitle=esc(h1),
                       image=esc(base + img if img else base + OG_IMAGE), jsonld=ld_script([page, crumbs]))]
    out.append(u'<p class="crumbs"><a href="./">Qosyl · сообщества Астаны</a> → Летние лагеря за границей</p>')
    out.append(u'<p class="eyebrow">Реклама · ' + esc(', '.join(sorted(set(v.get('name', '') for v in provs.values())))) + '</p>')
    out.append('<h1>' + esc(h1) + '</h1>')
    out.append(u'<p class="lead">Английский, друзья из разных стран и путешествия. Летние программы для подростков '
               u'из Казахстана — группа летит вместе с сопровождающим.</p>')
    out.append('<ul class="near">' + ''.join(
        '<li><a href="' + camp_file(p) + '"><b>' + esc(u'Летний лагерь ' + camp_where(p)) + '</b><span>' +
        esc(loc(p.get('lead'))) + '<br>' + esc(' · '.join(camp_meta(p))) + '</span></a></li>' for p in progs) + '</ul>')
    out.append(u'<h2>Частые вопросы</h2><div class="body">')
    out.append(u'<p><strong>Сколько стоит?</strong><br>' + esc('; '.join(
        loc(p.get('title')) + u' — ' + str(p.get('price') or '') + ' ' + loc(p.get('price_note')) for p in progs)) +
        u'. Что входит в цену, написано на странице каждой программы.</p>')
    extra = [loc(p.get('title')) + u': ' + ', '.join(low_first(x) for x in camp_items(p.get('exc')))
             for p in progs if camp_items(p.get('exc'))]
    if extra:
        out.append(u'<p><strong>Что оплачивается отдельно?</strong><br>' + esc('; '.join(extra)) + '.</p>')
    care = [loc(p.get('title')) + u': ' + low_first(loc(p.get('care'))) for p in progs if loc(p.get('care'))]
    if care:
        out.append(u'<p><strong>Кто будет рядом с детьми?</strong><br>' + esc('; '.join(care)) + '.</p>')
    ages = [loc(p.get('title')) + u' — ' + str(p.get('age')) + u' лет' for p in progs if str(p.get('age') or '').strip()]
    if ages:
        out.append(u'<p><strong>С какого возраста?</strong><br>' + esc('; '.join(ages)) + '.</p>')
    out.append(u'<p><strong>Как записаться?</strong><br>Напишите организатору в WhatsApp или оставьте заявку на '
               u'странице программы — вам перезвонят.</p></div>')
    out.append(u'<a class="cta" href="./#/camps">Смотреть программы с фото</a>')
    first = provs.get(progs[0].get('provider'), {}) if progs else {}
    out.append('<div class="note"><p>' + esc(camp_ad_note(first, updated)) + '</p></div>')
    out.append(foot(topics_live))
    return ''.join(out)


def prerender(clubs, cats, topics_live):
    """Текст главной для поисковиков без JavaScript (Яндекс часто не запускает скрипты)."""
    parts = ['<div class="pre wrap">',
             '<h1>Кружки и сообщества для подростков в Астане</h1>',
             '<p>Qosyl — бесплатный каталог кружков, секций, клубов и волонтёрских команд для подростков Астаны: '
             'робототехника, IT, наука, дебаты, языки, спорт, творчество, медиа, волонтёрство. '
             'У каждого сообщества — адрес, цена, возраст и как записаться. Без регистрации.</p>']
    if topics_live:
        parts.append('<h2>Направления</h2><ul>' + ''.join(
            '<li><a href="' + topic_name(k) + '">' + esc(TOPICS[k]['h1']) + '</a> — ' + str(topics_live[k]) + '</li>'
            for k in TOPIC_ORDER if k in topics_live) + '</ul>')
    parts.append('<h2>Сообщества в каталоге</h2><ul>' + ''.join(
        '<li><a href="' + page_name(c.get('slug') or c.get('id')) + '">' + esc(loc(c.get('name'))) + '</a> — ' +
        esc(cut(loc(c.get('tag')), 120)) + '</li>' for c in ordered(clubs)) + '</ul>')
    if CAMPS_LIVE:
        parts.append(u'<h2><a href="' + CAMPS_HUB + u'">Летние лагеря за границей для подростков</a></h2><ul>' + ''.join(
            '<li><a href="' + camp_file(p) + '">' + esc(u'Летний лагерь ' + camp_where(p)) + '</a> — ' +
            esc(' · '.join(camp_meta(p))) + u' (реклама)</li>' for p in CAMPS_LIVE) + '</ul>')
    parts.append('<p><a href="catalog.html">Полный список</a> · <a href="./#/join">Добавить своё сообщество</a></p></div>')
    return ''.join(parts)


def patch_index(base, pre_html):
    """Адрес сайта в мета-тегах и текст для поисковиков между метками pre:start/pre:end."""
    h = read('index.html')
    before = h
    h = re.sub(r'(<link rel="canonical" href=")[^"]*(")', r'\g<1>' + base + r'\g<2>', h)
    h = re.sub(r'(<meta property="og:url" content=")[^"]*(")', r'\g<1>' + base + r'\g<2>', h)
    h = re.sub(r'(<meta property="og:image" content=")[^"]*(")', r'\g<1>' + base + OG_IMAGE + r'\g<2>', h)
    h = re.sub(r'<!--pre:start-->.*?<!--pre:end-->', lambda m: '<!--pre:start-->' + pre_html + '<!--pre:end-->', h, flags=re.S)
    if h != before:
        write('index.html', h)
        print('обновил index.html (адрес сайта и текст для поисковиков)')


# Проверка переводов: текст карточки должен быть на языке своей версии сайта.
# Формы организаторов приходят на одном языке — сборка напоминает, что осталось перевести.
KZ_LETTERS = re.compile(u'[әғқңөұүһіӘҒҚҢӨҰҮҺІ]')
CYR = re.compile(u'[а-яёА-ЯЁәғқңөұүһіӘҒҚҢӨҰҮҺІ]')
LAT = re.compile(u'[a-zA-Z]')


RU_WORDS = set(u'и в во на с со для по от до или не что это мы вы как если у о об за к из при только уже все'.split())
KZ_WORDS = set(u'мен және үшін бойынша туралы бар жоқ біз сіз да де та те ма ме ба бе болады арқылы немесе осы'.split())


def text_lang(t):
    """Грубо: служебные слова надёжнее букв — казахский текст часто обходится без «ә, қ, ң»."""
    words = [w.lower() for w in re.split(r'[\s,.;:!?()«»"—–/]+', t) if w]
    if not words:
        return None
    cyr = [w for w in words if CYR.search(w)]
    lat = [w for w in words if LAT.search(w) and not CYR.search(w)]
    if len(lat) > len(words) * 0.6:
        return 'en'
    if not cyr:
        return None
    ru = sum(1 for w in cyr if w in RU_WORDS)
    kz = sum(1 for w in cyr if w in KZ_WORDS) + sum(1 for w in cyr if KZ_LETTERS.search(w)) * 0.5
    if ru == 0 and kz >= 2 and kz >= len(cyr) * 0.3:
        return 'kz'
    if ru >= 2 and ru >= len(cyr) * 0.12 and not any(w in KZ_WORDS for w in cyr):
        return 'ru'
    return None


def check_langs(clubs):
    warn = []
    for c in clubs:
        for f in ('tag', 'about', 'cost', 'sched', 'addr', 'langs'):
            v = c.get(f)
            if not isinstance(v, dict):
                continue
            for L in ('ru', 'kz', 'en'):
                t = str(v.get(L) or '').strip()
                if len(t) < 3 or t in EMPTY:
                    continue
                g = text_lang(t)
                same = L != 'ru' and t == str(v.get('ru') or '').strip() and len(t) > 12
                if (g and g != L and not (L == 'ru' and g == 'en')) or same:
                    warn.append('%s · %s · %s%s' % (c.get('slug'), f, L, ' (копия русского)' if same else ' (похоже на ' + g + ')'))
    if warn:
        print(u'\n⚠ Не переведено или не на своём языке (%d):' % len(warn))
        for w in warn:
            print('   ' + w)
        print('')


def stamp_added(clubs):
    """Дата появления на сайте (поле added) — по ней сайт ставит метку «Новое»
    тем, кто заходил раньше. У новых карточек и конкурсов её ставим сами — сегодняшним днём.
    Формат файлов сохраняем как есть: communities.json с отступом 1 без перевода
    строки в конце, contests.json — с отступом 2 и переводом строки."""
    today = datetime.date.today().isoformat()
    new = [c.get('slug') or c.get('id') for c in clubs if not c.get('added')]
    if new:
        for c in clubs:
            c.setdefault('added', today)
        write('communities.json', json.dumps(clubs, ensure_ascii=False, indent=1))
        print('Дата появления (added) поставлена: ' + ', '.join(new))
    path = os.path.join(HERE, 'contests.json')
    if os.path.exists(path):
        data = json.load(io.open(path, encoding='utf-8'))
        items = data.get('items') if isinstance(data, dict) else None
        if isinstance(items, list):
            fresh = [x.get('id') for x in items if not x.get('added')]
            if fresh:
                for x in items:
                    x.setdefault('added', today)
                write('contests.json', json.dumps(data, ensure_ascii=False, indent=2) + '\n')
                print('Конкурсам поставлена дата появления: ' + ', '.join(fresh))


def write_live(clubs):
    """live-data.js: каталог и конкурсы прямо в странице. Приложение рисует главную сразу,
    а свежие communities.json и contests.json сверяет в фоне — если их поправили, а сборку
    не запустили, страница перерисуется сама. Номер ?v= в index.html — отпечаток содержимого:
    браузер не возьмёт старую копию из кэша."""
    data = {'built': datetime.date.today().isoformat(), 'clubs': clubs}
    path = os.path.join(HERE, 'contests.json')
    if os.path.exists(path):
        ct = json.load(io.open(path, encoding='utf-8'))
        if isinstance(ct, dict) and isinstance(ct.get('items'), list):
            data['contests'] = ct
    body = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    js = (u'/* Собирает _tools/build.py из communities.json и contests.json — руками не править. */\n'
          u'window.QOSYL_LIVE=' + body + u';\n')
    write('live-data.js', js)
    v = hashlib.sha1(js.encode('utf-8')).hexdigest()[:10]
    h = read('index.html')
    tag = '<script src="live-data.js?v=' + v + '" defer></script>'
    if 'live-data.js?v=' in h:
        h2 = re.sub(r'<script src="live-data\.js\?v=[^"]*" defer></script>', tag, h)
    else:
        h2 = re.sub(r'(<script src="app\.js\?v=)', tag + '\n' + r'\1', h, count=1)
    if h2 != h:
        write('index.html', h2)
    print('создал live-data.js (%d КБ, v=%s)' % (len(js.encode('utf-8')) // 1024, v))


def main():
    base = site_url()
    cats = categories()
    for L in ('ru', 'kz'):
        DISTRICT_NAMES[L].update(dict((k, v[L]) for k, v in districts().items()))
    clubs = json.load(io.open(os.path.join(HERE, 'communities.json'), encoding='utf-8'))
    if not isinstance(clubs, list):
        sys.exit('communities.json должен быть списком')
    stamp_added(clubs)

    check_langs(clubs)

    seen, uniq = set(), []
    for c in clubs:
        slug = c.get('slug') or c.get('id')
        if not slug or slug in seen:
            continue
        seen.add(slug)
        uniq.append(c)

    # Страница направления появляется, когда в нём хотя бы MIN_TOPIC сообществ:
    # страница с одной карточкой поисковику кажется пустой.
    topics_live = {}
    for k in TOPIC_ORDER:
        n = len([c for c in uniq if in_topic(c, k, cats)])
        if n >= MIN_TOPIC:
            topics_live[k] = n

    # Лагеря: страницы только у программ, которые ещё не прошли.
    camps = {}
    if os.path.exists(os.path.join(HERE, 'camps.json')):
        camps = json.load(io.open(os.path.join(HERE, 'camps.json'), encoding='utf-8'))
    provs = dict((v.get('id'), v) for v in camps.get('providers', []))
    today = __import__('datetime').date.today().isoformat()
    del CAMPS_LIVE[:]
    CAMPS_LIVE.extend(p for p in camps.get('programs', [])
                      if p.get('slug') and str(p.get('end') or '9999') >= today)
    camp_keep = set(camp_file(p) for p in CAMPS_LIVE) | (set([CAMPS_HUB]) if CAMPS_LIVE else set())
    for f in os.listdir(HERE):
        if (f.startswith('lager-') or f == CAMPS_HUB) and f.endswith('.html') and f not in camp_keep:
            os.remove(os.path.join(HERE, f))
            print('убрал  ' + f)

    # Старые страницы удаляем: сообщество или направление могло исчезнуть.
    LANGS = ('ru', 'kz')
    keep = set(page_name(c.get('slug') or c.get('id'), L) for c in uniq for L in LANGS)
    topic_files = set(topic_t(k, L)['file'] for k in TOPICS for L in LANGS)
    live_files = set(topic_t(k, L)['file'] for k in topics_live for L in LANGS)
    for f in os.listdir(HERE):
        if f.startswith('c-') and f.endswith('.html') and f not in keep:
            os.remove(os.path.join(HERE, f))
            print('убрал  ' + f)
        if f in topic_files and f not in live_files:
            os.remove(os.path.join(HERE, f))
            print('убрал  ' + f)

    made = 0
    for L in LANGS:
        for c in uniq:
            write(page_name(c.get('slug') or c.get('id'), L), community_page(c, cats, base, uniq, topics_live, L))
            made += 1
        for k in topics_live:
            write(topic_name(k, L), topic_page(k, uniq, cats, base, topics_live, L))
            made += 1
        write(catalog_file(L), catalog_page(uniq, cats, base, topics_live, L))
        made += 1
    print('страниц сообществ, направлений и каталога: %d (RU и KZ)' % made)

    upd = str(camps.get('updated') or '')
    if CAMPS_LIVE:
        for p in CAMPS_LIVE:
            write(camp_file(p), camp_page(p, provs.get(p.get('provider'), {}), base, upd, topics_live))
            print('создал ' + camp_file(p))
        write(CAMPS_HUB, camps_hub(CAMPS_LIVE, provs, base, upd, topics_live))
        print('создал ' + CAMPS_HUB)

    newest = max([str(c.get('checked') or '') for c in uniq] or [''])
    pages = [('', newest, '1.0'), ('catalog.html', newest, '0.8')]
    pages += [(TOPICS[k]['file'], newest, '0.8') for k in TOPIC_ORDER if k in topics_live]
    if CAMPS_LIVE:
        pages += [(CAMPS_HUB, upd, '0.8')] + [(camp_file(p), upd, '0.8') for p in CAMPS_LIVE]
    pages += [(page_name(c.get('slug') or c.get('id')), str(c.get('checked') or ''), '0.7') for c in uniq]
    pages += [(catalog_file('kz'), newest, '0.7')]
    pages += [(topic_name(k, 'kz'), newest, '0.7') for k in TOPIC_ORDER if k in topics_live]
    pages += [(page_name(c.get('slug') or c.get('id'), 'kz'), str(c.get('checked') or ''), '0.6') for c in uniq]
    sm = ['<?xml version="1.0" encoding="UTF-8"?>',
          '<?xml-stylesheet type="text/xsl" href="sitemap-style.xml"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for p, last, prio in pages:
        sm.append('  <url><loc>' + esc(base + p) + '</loc>' +
                  ('<lastmod>' + last + '</lastmod>' if re.match(r'^\d{4}-\d{2}-\d{2}$', last) else '') +
                  '<changefreq>weekly</changefreq><priority>' + prio + '</priority></url>')
    sm.append('</urlset>')
    write('sitemap.xml', '\n'.join(sm) + '\n')
    print('создал sitemap.xml (адресов: %d)' % len(pages))
    # Запасная карта сайта простым списком: Google и Яндекс принимают и такую.
    write('sitemap.txt', ''.join(base + p + '\n' for p, _, _ in pages))
    print('создал sitemap.txt')

    patch_index(base, prerender(uniq, cats, topics_live))
    write('sitemap-style.xml', SITEMAP_XSL)
    print('создал sitemap-style.xml')

    write('robots.txt', 'User-agent: *\nAllow: /\n\nSitemap: ' + base + 'sitemap.xml\n')
    print('создал robots.txt')

    write_live(clubs)

    # Номер версии файлов (?v= в index.html) — по нему открытые вкладки узнают, что сайт обновился,
    # и один раз перезагружаются (checkUpdate в app.js).
    m = re.search(r'app\.js\?v=(\d+)', read('index.html'))
    if m:
        write('version.json', json.dumps({'v': m.group(1)}) + '\n')
        print('создал version.json (' + m.group(1) + ')')
    print('\nАдрес сайта: ' + base + '  (меняется в config.js → siteUrl)')


if __name__ == '__main__':
    main()
