# Исходники рилсов Qosyl (23.12.2026)

Готовые ролики лежат черновиками в PostZen (25.12): «кружок за 10 секунд», «8 конкурсов в январе» (A) и «$100 000» (B), «0 ₸ за секции». Рекламные ролики про лагеря StudyMe (`reel2.html`, `leto-vybor.html`) в PostZen не кладём: метку платного партнёрства API не ставит, их публикует Дамир в приложении.

## Как собрать

- `node render2.js 'dedlainy.html#b' out.mp4 12.5` — 1080×1920, 30 к/с, H.264 без звука. Рядом появится обложка `out-oblozhka.jpg` (кадр 0).
- `node render.js reel1.html out.mp4 15 boxes.json` — то же для `reel1.html` и `reel2.html`; в `boxes.json` рамки подсветки на скриншотах.
- `node still.js besplatno.html sheet.jpg 0 2 5 9` — лист кадров для проверки (нужен ImageMagick `montage`).
- Нужны Playwright (в облаке есть) и ffmpeg (если нет: `apt-get install -y ffmpeg`). Шрифты Unbounded и Golos Text грузятся с fonts.googleapis.com.

## Страницы

- `reel1.html` — «кружок за 10 секунд», скриншоты сайта `s1…s5.png`.
- `dedlainy.html` — дедлайны конкурсов: `#a` «8 конкурсов в январе», `#b` «$100 000».
- `besplatno.html` — «0 ₸», скриншот `ui-catalog-free.png`.
- `reel2.html`, `leto-vybor.html` — лагеря StudyMe (реклама). Фото из `photos/camps/` сайта. У `england-campus-top.jpg` оставлен только верх: на полном кадре лица ребят.
- Каждая страница — анимация с `window.seek(t)` (кадр в момент t секунд). Новый ролик — копия страницы с новым текстом.

## Правила

- Цифры и даты — из `contests.json`, `camps.json`, `communities.json` в день сборки. Скриншоты сняты 23.12: если сайт изменился, переснять.
- Крючок в первом кадре, без заставки. Текст в середине кадра, не под кнопками Reels. 7–15 секунд. Лиц подростков без согласия нет.
