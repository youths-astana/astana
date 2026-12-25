# Qosyl — заметки для Claude

## Instagram Qosyl

Если задача про Instagram (рилс, подпись, карусель, сторис, директ, план постов), перед текстом прочитай `.claude/instagram-agent/voice.md` и пиши по нему. Навыки `/ig-*` лежат в `.claude/skills/`, а их описание и наши правки — в `.claude/instagram-agent/README.md`.

Публикация и расписание — только после явного «да» в этом разговоре. Без «да» делай черновики.

## PostZen

- Скрипт `python3 _tools/postzen.py`: `accounts`, `usage`, `connect`, `draft`, `schedule`, `publish`, `post`, `posts`, `best-time`, `delete`. Справка — `--help` и начало файла.
- Ключ лежит в окружении «astana» (Network secrets, хост `api.postzen.dev`). Прокси подставляет его сам. Ключ не писать в файлы, коммиты и чат; если его прислали в чат — попросить создать новый в app.postzen.dev/api-keys.
- `schedule`, `publish` и `delete` — только с `--yes`, а `--yes` ставится только после явного «да» на блок PUBLISH этого поста.
- В PostZen подключён не только Instagram Qosyl. Посты Qosyl — только в @qosyl.astana: скрипт берёт его сам, а в другой аккаунт пишет только с `--account` / `--any-account`, если Дамир попросил именно его.
