# -*- coding: utf-8 -*-
"""Сообщает Яндексу (и через IndexNow — Bing) о страницах сайта.

Запускать ПОСЛЕ того, как новые страницы залиты на GitHub и открылись на qosyl.club:
    python3 indexnow.py

Ключ — файл <ключ>.txt в корне сайта: по нему поисковик проверяет, что сайт наш.
Список адресов берётся из sitemap.xml, который собирает build.py.
"""
import glob, io, json, os, re, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
keys = [os.path.basename(p)[:-4] for p in glob.glob(os.path.join(HERE, '*.txt'))
        if re.fullmatch(r'[0-9a-f]{32}', os.path.basename(p)[:-4])]
if not keys:
    sys.exit('Нет файла-ключа <32 символа>.txt рядом со скриптом')
key = keys[0]
sitemap = io.open(os.path.join(HERE, 'sitemap.xml'), encoding='utf-8').read()
urls = re.findall(r'<loc>([^<]+)</loc>', sitemap)
host = re.match(r'https?://([^/]+)/', urls[0]).group(1)
body = json.dumps({'host': host, 'key': key, 'keyLocation': 'https://%s/%s.txt' % (host, key), 'urlList': urls}).encode('utf-8')
req = urllib.request.Request('https://yandex.com/indexnow', data=body, headers={'Content-Type': 'application/json; charset=utf-8'})
try:
    with urllib.request.urlopen(req, timeout=20) as r:
        print('Яндекс ответил %s — отправлено адресов: %d' % (r.status, len(urls)))
except urllib.error.HTTPError as e:
    print('Яндекс ответил %s: %s' % (e.code, e.read().decode('utf-8', 'replace')[:300]))
