#!/usr/bin/env python3
"""PostZen для Instagram Qosyl: аккаунты, загрузка медиа, черновики, расписание.

Только стандартный Python, без пакетов. API: https://api.postzen.dev/v1
(полное описание — https://www.postzen.dev/openapi.json).

Ключ PostZen не хранится ни в репозитории, ни в файлах, ни в чате.
  * В облачных сессиях Claude ключ лежит в окружении «astana» → Network secrets
    (хост api.postzen.dev, заголовок Authorization, Bearer). Прокси сам
    подставляет его в каждый запрос, поэтому скрипт шлёт заглушку.
  * На своём компьютере: export POSTZEN_API_KEY=... или строка
    POSTZEN_API_KEY=... в файле .env в корне репозитория (.env в .gitignore).

Порядок работы: сначала черновик (draft) — он ничего не публикует и виден
в приложении PostZen. Поставить его на время (schedule) или опубликовать
сразу (publish) можно только после явного «да» Дамира на этот черновик
(см. .claude/CLAUDE.md), поэтому без флага --yes эти команды не работают.

Примеры:
  python3 _tools/postzen.py accounts             # подключённый Instagram
  python3 _tools/postzen.py usage                # сколько постов осталось в месяце
  python3 _tools/postzen.py connect              # ссылка, чтобы подключить Instagram
  python3 _tools/postzen.py draft --caption-file cap.txt --media reel.mp4
  python3 _tools/postzen.py schedule <id> --at "2027-01-12 19:00" --yes
  python3 _tools/postzen.py post <id>            # статус и ошибки по площадкам
  python3 _tools/postzen.py best-time            # лучшее время по прошлым постам
"""
import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

API = os.environ.get('POSTZEN_API_BASE', 'https://api.postzen.dev').rstrip('/')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASTANA = timezone(timedelta(hours=5), 'Астана')
# Заглушка вместо ключа: в облаке прокси заменяет её настоящим ключом из Network secrets.
PLACEHOLDER = 'pzn_live_set_by_proxy'
NO_KEY = ('Ключ PostZen не настроен или не подходит. Облако: окружение «astana» → Network secrets → '
          'хост api.postzen.dev, заголовок Authorization, Bearer. Свой компьютер: POSTZEN_API_KEY в .env или export.')
TYPES = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
    '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v', '.webm': 'video/webm',
    '.mpeg': 'video/mpeg', '.mpg': 'video/mpeg', '.avi': 'video/x-msvideo',
}
# Instagram Qosyl. Если в PostZen подключены и другие аккаунты, скрипт берёт этот,
# а другой — только когда его назвали явно (--account, --any-account).
QOSYL_IG = os.environ.get('POSTZEN_IG_USERNAME', 'qosyl.astana').lstrip('@').lower()
CAP_MAX = 2200   # подпись и первый комментарий в Instagram
MEDIA_MAX = 10


class Fail(Exception):
    pass


def warn(msg):
    print('! ' + msg, file=sys.stderr)


def api_key():
    """POSTZEN_API_KEY из окружения или из .env в корне репозитория; иначе заглушка для прокси."""
    k = os.environ.get('POSTZEN_API_KEY', '').strip()
    if not k:
        try:
            with open(os.path.join(ROOT, '.env'), encoding='utf-8') as f:
                for line in f:
                    line = line.strip()
                    if line.startswith('export '):
                        line = line[7:].lstrip()
                    if line.startswith('POSTZEN_API_KEY='):
                        k = line.split('=', 1)[1].strip().strip('"\'')
        except OSError:
            pass
    return k or PLACEHOLDER


def call(method, path, body=None, query=None, headers=None):
    url = API + path
    q = {k: v for k, v in (query or {}).items() if v not in (None, '')}
    if q:
        url += '?' + urllib.parse.urlencode(q)
    h = {'Authorization': 'Bearer ' + api_key(),
         'Accept': 'application/json', 'User-Agent': 'qosyl-tools'}
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode('utf-8')
        h['Content-Type'] = 'application/json'
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8', 'replace')
        try:
            j = json.loads(raw)
        except ValueError:
            j = {'message': raw[:300]}
        msg = '%s %s: HTTP %s %s %s' % (method, path, e.code, j.get('code') or j.get('error') or '', j.get('message') or '')
        if j.get('hint'):
            msg += '\n  подсказка PostZen: %s' % j['hint']
        if e.code == 401:
            msg += '\n  ' + NO_KEY
        if e.code == 402:
            msg += ('\n  Ограничение плана: на бесплатном 20 постов в месяц (черновики не считаются), '
                    'часть функций, например аналитика, только на платном.')
        raise Fail(msg)
    except urllib.error.URLError as e:
        raise Fail('%s %s: нет связи с api.postzen.dev (%s). В облаке хост открывается, когда в окружении '
                   '«astana» сохранён ключ (Network secrets).' % (method, path, e.reason))


def when(s):
    """ISO-время PostZen → «12.01.2027 19:00 (Астана)»."""
    if not s:
        return '—'
    try:
        return datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(ASTANA).strftime('%d.%m.%Y %H:%M (Астана)')
    except ValueError:
        return s


def parse_at(s):
    """--at: ISO 8601 со сдвигом или без; без сдвига — время Астаны."""
    try:
        t = datetime.fromisoformat(s.strip().replace('Z', '+00:00'))
    except ValueError:
        raise Fail('--at: не понял время «%s». Пример: "2027-01-12 19:00" (по Астане) или 2027-01-12T19:00:00+05:00.' % s)
    if t.tzinfo is None:
        t = t.replace(tzinfo=ASTANA)
    if t - datetime.now(timezone.utc) < timedelta(seconds=90):
        raise Fail('--at: время уже прошло или до него меньше полутора минут (%s).' % t.astimezone(ASTANA).strftime('%d.%m.%Y %H:%M'))
    return t.isoformat(timespec='seconds')


def kind_of(ref):
    ext = os.path.splitext(urllib.parse.urlsplit(ref).path)[1].lower()
    t = TYPES.get(ext, '')
    return 'image' if t.startswith('image') else 'video' if t.startswith('video') else None


def to_jpeg(path):
    """PNG/WebP → JPEG во временной папке. Instagram публикует картинки только в JPEG, а PostZen
    сам не конвертирует: 27.12.2026 три карусели ушли в расписание в PNG, и их пришлось менять."""
    try:
        from PIL import Image
    except ImportError:
        warn('%s: Instagram ждёт JPEG, а PostZen не конвертирует, Pillow нет. Сохрани как .jpg.' % path)
        return path
    import tempfile
    out = os.path.join(tempfile.mkdtemp(prefix='pz-'), os.path.splitext(os.path.basename(path))[0] + '.jpg')
    im = Image.open(path)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGB', im.size, (255, 255, 255))
        bg.paste(im, mask=im.split()[-1])
        im = bg
    else:
        im = im.convert('RGB')
    im.save(out, 'JPEG', quality=92, optimize=True)
    warn('%s → JPEG: Instagram не берёт PNG и WebP.' % os.path.basename(path))
    return out


def upload(path):
    """Локальный файл → presign → PUT → publicUrl (его и кладём в пост)."""
    ext = os.path.splitext(path)[1].lower()
    ctype = TYPES.get(ext)
    if not ctype:
        raise Fail('%s: тип %s не подходит. Нужен jpg, png, webp, gif, mp4, mov, m4v или webm.' % (path, ext or '?'))
    if ctype in ('image/png', 'image/webp'):
        path = to_jpeg(path)
        ctype = TYPES.get(os.path.splitext(path)[1].lower())
    size = os.path.getsize(path)
    j = call('POST', '/v1/media/presign', {'filename': os.path.basename(path), 'contentType': ctype, 'size': size})
    with open(path, 'rb') as f:
        data = f.read()
    req = urllib.request.Request(j['uploadUrl'], data=data, method='PUT', headers={'Content-Type': ctype})
    host = urllib.parse.urlsplit(j['uploadUrl']).hostname
    try:
        with urllib.request.urlopen(req, timeout=900) as r:
            r.read()
    except urllib.error.HTTPError as e:
        raise Fail('Загрузка %s на %s: HTTP %s.' % (path, host, e.code))
    except urllib.error.URLError as e:
        raise Fail('Загрузка %s: нет связи с %s (%s). В облаке этот хост, возможно, надо разрешить в окружении «astana».'
                   % (path, host, e.reason))
    return j['publicUrl']


def handle(acc):
    """PostZen отдаёт username то с «@», то без."""
    return '@' + (acc.get('username') or '?').lstrip('@')


_ACCS = None


def accounts_map():
    """accountId → аккаунт (один запрос на запуск)."""
    global _ACCS
    if _ACCS is None:
        _ACCS = {a['_id']: a for a in call('GET', '/v1/accounts', query={'platform': 'instagram'}).get('accounts', [])}
    return _ACCS


def target(t):
    """(id, аккаунт) площадки поста. В ответах API accountId — объект аккаунта, в запросах — строка."""
    a = t.get('accountId')
    if isinstance(a, dict):
        return a.get('_id'), a
    return a, accounts_map().get(a)


def is_qosyl(acc):
    return (acc.get('username') or '').lstrip('@').lower() == QOSYL_IG


def instagram_account(given):
    """(id, ник) аккаунта для поста: названный явно, иначе только Instagram Qosyl."""
    accs = accounts_map()
    if given:
        a = accs.get(given) or next((x for x in accs.values() if x.get('providerAccountId') == given), None)
        return given, handle(a) if a else given
    ok = [a for a in accs.values() if a.get('status') == 'connected']
    mine = [a for a in ok if is_qosyl(a)]
    if mine:
        return mine[0]['_id'], handle(mine[0])
    if not ok:
        raise Fail('В PostZen нет подключённого Instagram. Ссылка для подключения: python3 _tools/postzen.py connect')
    raise Fail('@%s не подключён к PostZen, а другие аккаунты сам не беру. Подключены: %s. '
               'Подключить: python3 _tools/postzen.py connect; другой аккаунт — только явно, через --account.'
               % (QOSYL_IG, ', '.join('%s (%s)' % (handle(a), a['_id']) for a in ok)))


def show_post(p, verbose=True):
    print('%s  %s  %s' % (p.get('_id'), p.get('status'), when(p.get('scheduledFor'))))
    if verbose:
        c = (p.get('content') or '').strip().replace('\n', ' ')
        print('  подпись: %s' % ((c[:90] + '…') if len(c) > 90 else c or '—'))
        print('  медиа: %s' % len(p.get('mediaItems') or []))
        for t in p.get('platforms') or []:
            aid, acc = target(t)
            line = '  %s %s: %s' % (t.get('platform'), handle(acc) if acc and acc.get('username') else aid, t.get('status') or '—')
            if t.get('platformPostUrl'):
                line += '  ' + t['platformPostUrl']
            print(line)
            for k in ('error', 'platformError', 'warning'):
                if t.get(k):
                    print('    %s: %s' % (k, t[k] if isinstance(t[k], str) else json.dumps(t[k], ensure_ascii=False)))


# ---------- команды ----------

def cmd_accounts(a):
    j = call('GET', '/v1/accounts', query={'platform': None if a.all else 'instagram'})
    if a.json:
        return print(json.dumps(j, ensure_ascii=False, indent=2))
    accs = j.get('accounts', [])
    if not accs:
        print('Подключённых аккаунтов%s нет. Ссылка для подключения: python3 _tools/postzen.py connect'
              % ('' if a.all else ' Instagram'))
    for x in accs:
        print('%s  %s  %s  %s' % (x.get('_id'), x.get('platform'), handle(x), x.get('status')))


def cmd_profiles(a):
    for p in call('GET', '/v1/profiles').get('profiles', []):
        print('%s  %s%s' % (p.get('_id'), p.get('name'), '  (основной)' if p.get('isDefault') else ''))


def cmd_usage(a):
    j = call('GET', '/v1/usage')
    p, ac = j.get('posts') or {}, j.get('accounts') or {}
    print('план: %s' % (j.get('planName') or j.get('planId')))
    print('посты в этом месяце: %s из %s, осталось %s; период до %s'
          % (p.get('used'), p.get('limit') or '∞', p.get('remaining') if p.get('remaining') is not None else '∞', when(p.get('periodEndsAt'))))
    print('аккаунты: %s из %s' % (ac.get('connected'), ac.get('included') or '∞'))


def cmd_connect(a):
    q = {}
    if a.reauth:
        q['accountId'] = a.reauth
    else:
        profs = call('GET', '/v1/profiles').get('profiles', [])
        if not profs:
            raise Fail('В PostZen нет профилей — создай профиль в app.postzen.dev.')
        q['profileId'] = a.profile or next((p['_id'] for p in profs if p.get('isDefault')), profs[0]['_id'])
    j = call('GET', '/v1/connect/instagram', query=q)
    print('Открыть в браузере (ссылка живёт 10 минут) и войти в Instagram Qosyl:')
    print(j.get('authUrl'))
    print('Потом проверить: python3 _tools/postzen.py accounts')


def cmd_upload(a):
    for f in a.files:
        print(upload(f))


def cmd_draft(a):
    caption = a.caption or ''
    if a.caption_file:
        with open(a.caption_file, encoding='utf-8') as f:
            caption = f.read().strip()
    media = a.media or []
    if not media:
        raise Fail('Instagram без картинки или видео не публикует: добавь --media (файл или https-ссылку).')
    if len(media) > MEDIA_MAX:
        raise Fail('Больше %s файлов в одном посте нельзя.' % MEDIA_MAX)
    kinds = [kind_of(m) for m in media]
    ptype = a.type or ('carousel' if len(media) > 1 else 'reel' if kinds[0] == 'video' else 'feed')
    if ptype == 'feed' and (len(media) != 1 or kinds[0] == 'video'):
        raise Fail('feed — ровно одна картинка. Для видео --type reel, для нескольких файлов — carousel.')
    if ptype == 'reel' and (len(media) != 1 or kinds[0] == 'image'):
        raise Fail('reel — ровно одно видео.')
    if ptype == 'carousel' and not 2 <= len(media) <= MEDIA_MAX:
        raise Fail('carousel — от 2 до 10 файлов.')
    if ptype == 'story':
        if len(media) != 1:
            raise Fail('story — ровно один файл.')
        if caption:
            warn('У сторис подписи нет: Instagram её не показывает, текст не отправляю.')
            caption = ''
    if len(caption) > CAP_MAX:
        raise Fail('Подпись длиннее %s знаков (%s).' % (CAP_MAX, len(caption)))
    if a.first_comment and len(a.first_comment) > CAP_MAX:
        raise Fail('Первый комментарий длиннее %s знаков.' % CAP_MAX)
    tags = re.findall(r'(?<!\w)#\w+', caption)
    if len(tags) > 5:
        warn('Хештегов %s, у нас правило — не больше 5.' % len(tags))

    settings = {'postType': ptype}
    if a.first_comment:
        settings['firstComment'] = a.first_comment
    if a.ai:
        settings['isAiGenerated'] = True
    if ptype == 'reel':
        settings['shareToFeed'] = not a.reel_only
    if a.dry_run and not a.account:
        account, who = '<accountId>', '@' + QOSYL_IG
    else:
        account, who = instagram_account(a.account)
    print('аккаунт: ' + who)
    for m in media:
        if not (m.startswith('https://') or os.path.isfile(m)):
            raise Fail('%s: нет такого файла, а ссылка должна начинаться с https://.' % m)
    # Ключ идемпотентности считаем по содержимому файлов, а не по ссылке загрузки:
    # она каждый раз новая, и повтор после обрыва связи создал бы второй черновик.
    fp = [m if m.startswith('https://') else hashlib.sha256(open(m, 'rb').read()).hexdigest() for m in media]
    rid = a.request_id or 'qosyl-' + hashlib.sha256(json.dumps(
        [caption, a.title, account, settings, fp], sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:24]
    items = []
    for m in media:
        if m.startswith('https://'):
            items.append({'url': m})
        else:
            items.append({'url': 'file://' + os.path.abspath(m) if a.dry_run else upload(m)})
    body = {'mediaItems': items, 'isDraft': True, 'timezone': 'Asia/Almaty',
            'platforms': [{'platform': 'instagram', 'accountId': account, 'settings': settings}]}
    if caption:
        body['content'] = caption
    if a.title:
        body['title'] = a.title
    if a.dry_run:
        print('x-request-id: ' + rid)
        return print(json.dumps(body, ensure_ascii=False, indent=2))
    j = call('POST', '/v1/posts', body, headers={'x-request-id': rid})
    p = j.get('post') or j.get('existingPost') or {}
    print(j.get('message') or ('Такой черновик уже есть' if j.get('existingPost') else ''))
    show_post(p)
    for w in j.get('warnings') or []:
        warn(w)
    print('Поставить на время после «да»: python3 _tools/postzen.py schedule %s --at "ГГГГ-ММ-ДД ЧЧ:ММ" --yes' % p.get('_id'))


def need_yes(a, what):
    if not a.yes:
        raise Fail('%s — только после явного «да» Дамира на этот пост. Тогда добавь --yes.' % what)


def check_target(a):
    """Пост должен идти в Instagram Qosyl, если другой аккаунт не разрешили явно."""
    if a.any_account:
        return
    p = call('GET', '/v1/posts/' + urllib.parse.quote(a.id)).get('post', {})
    other = []
    for t in p.get('platforms') or []:
        if t.get('platform') == 'instagram':
            aid, acc = target(t)
            if not (acc and is_qosyl(acc)):
                other.append(handle(acc) if acc and acc.get('username') else str(aid))
    if other:
        raise Fail('Пост идёт не в @%s, а в %s. Если так и задумано и Дамир сказал «да» именно на этот аккаунт, '
                   'добавь --any-account.' % (QOSYL_IG, ', '.join(other)))


def cmd_schedule(a):
    need_yes(a, 'Расписание')
    at = parse_at(a.at)
    check_target(a)
    j = call('PUT', '/v1/posts/' + urllib.parse.quote(a.id), {'scheduledFor': at, 'timezone': 'Asia/Almaty'})
    print(j.get('message') or 'Готово')
    for w in j.get('warnings') or []:
        warn(w)
    # Проверяем по свежему чтению, а не по сообщению API.
    p = call('GET', '/v1/posts/' + urllib.parse.quote(a.id)).get('post', {})
    show_post(p)
    if p.get('status') != 'scheduled':
        raise Fail('Пост не встал в расписание: статус «%s».' % p.get('status'))


def cmd_publish(a):
    need_yes(a, 'Публикация')
    check_target(a)
    j = call('PUT', '/v1/posts/' + urllib.parse.quote(a.id), {'publishNow': True})
    print(j.get('message') or 'Отправлено')
    for w in j.get('warnings') or []:
        warn(w)
    # Сообщение API зависит от режима, а не от исхода, поэтому смотрим статус по площадкам.
    p = call('GET', '/v1/posts/' + urllib.parse.quote(a.id)).get('post', {})
    show_post(p)
    bad = [t.get('platform') for t in p.get('platforms') or [] if t.get('status') in ('failed', 'canceled')]
    if bad:
        raise Fail('Не опубликовано: %s. Причина — в строках error выше.' % ', '.join(bad))
    if p.get('status') != 'published':
        warn('Статус «%s». Проверить позже: python3 _tools/postzen.py post %s' % (p.get('status'), a.id))


def cmd_post(a):
    j = call('GET', '/v1/posts/' + urllib.parse.quote(a.id))
    if a.json:
        return print(json.dumps(j, ensure_ascii=False, indent=2))
    show_post(j.get('post', {}))


def cmd_posts(a):
    j = call('GET', '/v1/posts', query={'platform': 'instagram', 'status': a.status, 'limit': a.limit, 'sortBy': 'createdAt'})
    for p in j.get('posts', []):
        c = (p.get('title') or p.get('content') or '').strip().replace('\n', ' ')
        print('%s  %-10s  %s  %s' % (p.get('_id'), p.get('status'), when(p.get('scheduledFor')), c[:70]))
    if not j.get('posts'):
        print('Постов нет.')


DAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']


def cmd_best_time(a):
    j = call('GET', '/v1/analytics/best-time', query={'platform': 'instagram', 'accountId': a.account})
    slots = j.get('slots') or []
    if not slots:
        return print('Данных пока нет: PostZen считает по уже опубликованным постам.')
    print('Время по Астане. Вовлечённость = лайки + комментарии + репосты + сохранения; при 1–2 постах это догадка.')
    for x in slots[:a.top]:
        h = x['hour'] + 5    # API отдаёт день и час в UTC
        print('%s %02d:00  вовлечённость %.1f  постов %s'
              % (DAYS[(x['day_of_week'] + h // 24) % 7], h % 24, x.get('avg_engagement') or 0, x.get('post_count')))


def cmd_delete(a):
    need_yes(a, 'Удаление')
    j = call('DELETE', '/v1/posts/' + urllib.parse.quote(a.id))
    print(j.get('message') or 'Удалено')


def main(argv=None):
    ap = argparse.ArgumentParser(description='PostZen для Instagram Qosyl (черновики, расписание после «да»).')
    sub = ap.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('accounts', help='подключённые аккаунты (по умолчанию Instagram)')
    s.add_argument('--all', action='store_true', help='все площадки')
    s.add_argument('--json', action='store_true')
    s.set_defaults(fn=cmd_accounts)
    sub.add_parser('profiles', help='профили PostZen').set_defaults(fn=cmd_profiles)
    sub.add_parser('usage', help='план и остаток постов в месяце').set_defaults(fn=cmd_usage)
    s = sub.add_parser('connect', help='ссылка для подключения Instagram (открывает человек)')
    s.add_argument('--profile', help='id профиля PostZen (по умолчанию основной)')
    s.add_argument('--reauth', metavar='ACCOUNT_ID', help='переподключить уже добавленный аккаунт')
    s.set_defaults(fn=cmd_connect)
    s = sub.add_parser('upload', help='загрузить файлы, вывести publicUrl')
    s.add_argument('files', nargs='+')
    s.set_defaults(fn=cmd_upload)
    s = sub.add_parser('draft', help='создать черновик (ничего не публикует)')
    s.add_argument('--caption', help='подпись')
    s.add_argument('--caption-file', help='подпись из файла (UTF-8)')
    s.add_argument('--media', action='append', help='файл или https-ссылка; можно несколько раз')
    s.add_argument('--type', choices=['feed', 'reel', 'carousel', 'story'], help='по умолчанию по файлам')
    s.add_argument('--first-comment', help='первый комментарий')
    s.add_argument('--ai', action='store_true', help='пометка Instagram «сделано с ИИ»')
    s.add_argument('--reel-only', action='store_true', help='рилс не показывать в ленте профиля')
    s.add_argument('--account', help='id аккаунта PostZen (по умолчанию Instagram Qosyl)')
    s.add_argument('--title', help='внутреннее название в PostZen')
    s.add_argument('--request-id', help='ключ идемпотентности (по умолчанию — хеш поста)')
    s.add_argument('--dry-run', action='store_true', help='показать запрос и ничего не отправлять')
    s.set_defaults(fn=cmd_draft)
    s = sub.add_parser('schedule', help='поставить черновик на время (после «да»)')
    s.add_argument('id')
    s.add_argument('--at', required=True, help='"ГГГГ-ММ-ДД ЧЧ:ММ" по Астане или ISO со сдвигом')
    s.add_argument('--yes', action='store_true', help='Дамир сказал «да» на этот пост')
    s.add_argument('--any-account', action='store_true', help='разрешить Instagram не Qosyl (только по просьбе Дамира)')
    s.set_defaults(fn=cmd_schedule)
    s = sub.add_parser('publish', help='опубликовать черновик сейчас (после «да»)')
    s.add_argument('id')
    s.add_argument('--yes', action='store_true', help='Дамир сказал «да» на этот пост')
    s.add_argument('--any-account', action='store_true', help='разрешить Instagram не Qosyl (только по просьбе Дамира)')
    s.set_defaults(fn=cmd_publish)
    s = sub.add_parser('post', help='статус поста по площадкам')
    s.add_argument('id')
    s.add_argument('--json', action='store_true')
    s.set_defaults(fn=cmd_post)
    s = sub.add_parser('posts', help='последние посты Instagram')
    s.add_argument('--status', choices=['draft', 'scheduled', 'queued', 'publishing', 'published', 'partially_failed', 'failed', 'canceled'])
    s.add_argument('--limit', type=int, default=20)
    s.set_defaults(fn=cmd_posts)
    s = sub.add_parser('best-time', help='лучшее время для постов по прошлым постам (по Астане)')
    s.add_argument('--account', help='id аккаунта PostZen')
    s.add_argument('--top', type=int, default=8)
    s.set_defaults(fn=cmd_best_time)
    s = sub.add_parser('delete', help='удалить черновик или запланированный пост (после «да»)')
    s.add_argument('id')
    s.add_argument('--yes', action='store_true')
    s.set_defaults(fn=cmd_delete)
    a = ap.parse_args(argv)
    try:
        a.fn(a)
    except Fail as e:
        print('Ошибка: %s' % e, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
