#!/bin/sh
# Двойной щелчок по этому файлу пересоздаёт страницы для поисковиков.
cd "$(dirname "$0")" || exit 1
python3 build.py
echo ""
echo "Готово. Загрузи на GitHub файлы: communities.json, c-*.html, catalog.html, sitemap.xml, robots.txt"
echo "Окно можно закрыть."
