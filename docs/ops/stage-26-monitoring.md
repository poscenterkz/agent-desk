# Этап 26 — мониторинг с Telegram: отчёт и проект интеграции

Статусы по трём осям:

| Ось | Статус |
|---|---|
| Код (CLI, проверки, состояние, Telegram-клиент, тесты) | **Готов**, ждёт приёмки куратора. Не закоммичен. |
| Локальная проверка | tsc, полный Jest, `nest build` в изолированной копии — см. «Результаты». Telegram, HTTP и БД — **моки**. |
| Эксплуатация | **НЕ настроена**: нет запуска (compose/systemd), нет бота/chat_id, нет внешнего монитора, нет проверки на настоящей БД/WhatsApp/Telegram. **Мониторинг не считается завершённым**, пока независимый внешний монитор не настроен и не проверен. |

## Что добавлено

- `backend/ops/monitoring/`: `types.ts`, `config.ts`, `checks.ts`, `prisma-db.ts`, `state.ts`, `notify.ts`, `telegram.ts`, `runner.ts`, `cli.ts`.
- `backend/test/monitoring.spec.ts` — 67 тестов.
- Backend Dockerfile **не менялся**: `nest build` компилирует весь проект, поэтому `dist/ops/monitoring/cli.js` попадает в существующий образ (проверено сборкой). Схема БД, `/api/health`, `.env`, Nest-модули и новые HTTP-эндпоинты не менялись; новых npm-зависимостей нет.

## Независимость от Nest

`node dist/ops/monitoring/cli.js …` — отдельный процесс: не загружает `AppModule`/Nest-приложение, не требует работающего API. Из кода приложения подключён только `src/common/net/safe-fetch.ts` (все HTTP-запросы монитора, включая Telegram, идут через него; прямого `fetch(` нет — проверяется тестом). БД — только через Prisma-клиент напрямую (`MONITOR_DATABASE_URL`, лучше отдельная роль только на SELECT). Проверено: скомпилированный CLI при мёртвом API (порт без слушателя) вернул JSON-снимок `overall=degraded`, `api.health fail API_UNREACHABLE`, код 1, без `.env`.

## CLI

```
node dist/ops/monitoring/cli.js check                 # один проход, JSON в stdout, ничего не шлёт и не пишет
node dist/ops/monitoring/cli.js run-once [--dry-run]  # проверки + уведомления; без MONITOR_NOTIFY=on это dry-run
node dist/ops/monitoring/cli.js loop                  # run-once каждые MONITOR_INTERVAL_SEC (singleton)
node dist/ops/monitoring/cli.js send-test --confirm   # одно тестовое сообщение (нужен MONITOR_NOTIFY=on)
флаг: --profile full|external
```

Коды выхода. `check` (только проверки; состояние не читается и не пишется): `0` ok, `1` degraded, `3` not_configured, `2` неверная конфигурация.
`run-once`/`loop` — **приоритет сверху вниз**, в JSON всегда есть `notify`, `notifyCode`, `deliveryConfigured`, `snapshot`, поэтому комбинации различимы:

| Код | Когда |
|---|---|
| 5 | состояние нельзя прочитать/записать (в том числе после отправки: `notifyCode=STATE_WRITE_FAILED_AFTER_SEND`) |
| 75 | уже идёт другой проход (блокировка занята или владелец не определён) |
| 4 | доставка в Telegram не удалась (`notify=FAILED`, `notifyCode=TELEGRAM_*`), даже если проверки здоровы |
| 1 | наблюдаемая деградация (есть `fail`), в том числе при успешной доставке |
| 3 | `not_configured` в проверках **или не настроен Telegram** (токен/chat_id) — это не здоровая эксплуатация; в dry-run видно `notifyCode=TELEGRAM_NOT_CONFIGURED`, `deliveryConfigured=false` |
| 0 | всё исправно и доставка настроена |

`send-test`: `0` отправлено, `3` Telegram не настроен, `4` отказ, `2` нет `--confirm`/`MONITOR_NOTIFY=on`.

**Dry-run по умолчанию**: уведомления включаются только `MONITOR_NOTIFY=on`. В dry-run состояние не пишется, в вывод попадает `wouldSend` (что ушло бы). Нет токена/chat_id → `NOT_CONFIGURED`, доставка не имитируется. Реальное сообщение в Telegram **не отправлялось** (нужны секреты и разрешение пользователя).

## Нормализованный результат

```json
{"timestamp":"2026-10-30T12:00:00.000Z","overall":"ok|degraded|not_configured","checks":[{"id":"api.db","status":"ok|fail|not_configured|unknown|skipped","code":"OK"}]}
```

`overall`: любой `fail` → `degraded`; иначе любой `not_configured`/`unknown` → `not_configured`; `ok` только когда всё включённое исправно. Секретных данных в снимке нет (только id и код).

## Проверки и пороги

| id | Что | Сбой (code) | Примечание |
|---|---|---|---|
| `api.health`, `api.db`, `api.redis` | `GET MONITOR_API_URL` (HTTPS, таймаут `MONITOR_HTTP_TIMEOUT_MS`=8000, TLS проверяется) | `API_UNREACHABLE/TIMEOUT/TLS_ERROR/DNS_FAILED`, `API_HTTP_<код>`, `API_BAD_RESPONSE`, `API_INCONSISTENT`, `DB_DOWN`, `REDIS_DOWN` | `/api/health` не менялся. Настоящий контракт: 200 только при `status=ok` и `db&&redis`; 503 при `status=degraded` и отказавшей зависимости — тогда API жив, падает конкретная зависимость. Любое противоречие (200 при db=false, 503 при обеих true, 503 при status=ok, 200 при degraded) и произвольный 503 без JSON — **fail** (`API_INCONSISTENT` / `API_HTTP_503`) |
| `frontend` | `GET MONITOR_FRONTEND_URL`, 2xx/3xx | `FRONTEND_*` | |
| `disk` | `statfs(MONITOR_DISK_PATH)` | `DISK_LOW_PERCENT` (<`MONITOR_DISK_MIN_FREE_PERCENT`=10), `DISK_LOW_BYTES` (<`MONITOR_DISK_MIN_FREE_MB`=2048) | см. «Диск хоста» |
| `backup.local` | `MONITOR_BACKUP_STATUS_FILE` по контракту этапа 25 (`schemaVersion=1`, строгая проверка ключей/типов) | `BACKUP_STATUS_MISSING/INVALID`, `BACKUP_FAILED/TIMEOUT/ROTATE_FAILED`, `BACKUP_NEVER_SUCCEEDED`, `BACKUP_LOCAL_STALE` (старше `MONITOR_BACKUP_MAX_AGE_HOURS`=50), `BACKUP_RUNNING_STALE` (RUNNING дольше `MONITOR_BACKUP_RUNNING_STALE_MIN`=180) | свежий RUNNING на фоне свежего успеха не тревожит |
| `backup.offsite` | то же | `OFFSITE_FAILED/NEVER_SUCCEEDED/STALE`; `OFFSITE_NOT_CONFIGURED` → **not_configured, не «здоров»** и без уведомления | |
| `backup.restore` | `lastRestoreVerifiedAt` | только `unknown` с кодом `RESTORE_NEVER_VERIFIED/STALE/RECENT` (>`MONITOR_RESTORE_MAX_AGE_DAYS`=35) | информация, уведомлений нет |
| `whatsapp.<полный UUID агента>` | только агенты из `MONITOR_WHATSAPP_EXPECTED_AGENT_IDS` (UUID, через запятую, **без телефонов**; дубликаты и регистр нормализуются) | `WA_DISCONNECTED/BLOCKED/NEEDS_QR/CONNECTION_MISSING` | `skipped`: агент неактивен (`Agent.isActive=false`) или провайдер MOCK; чужие агенты игнорируются |
| `llm.failures` | окно `MONITOR_LLM_WINDOW_MIN`=30 | `LLM_FAILURES_HIGH`, если диалогов с окончательным сбоем ≥ `MONITOR_LLM_MIN_FAILED_DIALOGS`=3 **и** их доля среди (сбои + подтверждённо отправленные ответы `SENT`) ≥ `MONITOR_LLM_MIN_FAILURE_RATIO`=0.5. Если число ответов обрезано верхней границей — `unknown/LLM_WINDOW_TRUNCATED` | см. честные ограничения |

`unknown` (БД недоступна/таймаут `MONITOR_DB_TIMEOUT_MS`=4000, ошибка statfs) и `not_configured`/`skipped` **не меняют состояние тревог** (нет хлопков и ложных «восстановлений»), но делают `overall=not_configured` и видны в `check`.

### Честные ограничения сигналов

- **WhatsApp**: используется записанный в БД статус `WhatsAppConnection.status` (его пишет сессионный менеджер по событиям Baileys), а не живой запрос к сокету — отдельный процесс его выполнить не может. `connectedAt` как признак здоровья не используется. Если процесс API убит, запись может остаться `CONNECTED`; это ловит `api.health`. Умышленное отключение пользователем через UI даёт `DISCONNECTED` и отличается от аварии только тем, что агент не вынесен из списка ожидаемых или `isActive`: для длительного отключения уберите ID из `MONITOR_WHATSAPP_EXPECTED_AGENT_IDS` или деактивируйте агента.
- **ИИ**: `Dialog.lastErrorAt` — одно поле на диалог, перезаписываемое последним окончательным сбоем (после исчерпания повторов, а также при отсутствии ключа). Поэтому `dialogsWithFinalFailure` — число **диалогов**, чей последний сбой попал в окно, а не частота неуспешных вызовов LLM; знаменатель — исходящие ответы агента (`senderType=AGENT`, не `FAILED`) за окно. Это приближение «доли диалогов с последним сбоем», а не SLO провайдера. Событий отдельных LLM-вызовов в БД нет; добавлять таблицу запрещено заданием.
- **Нагрузка на БД и семантика агрегатов.** `LIMIT` внутри подзапроса ограничивает число считаемых строк, но **не гарантирует**, что БД не читает больше: на `dialogs."lastErrorAt"` и `messages."createdAt"` нет отдельных индексов, возможен просмотр таблицы. Защита по времени — `SET LOCAL statement_timeout` = `MONITOR_DB_TIMEOUT_MS` (при превышении `unknown/DB_TIMEOUT`). Счётчики берутся с `LIMIT cap+1` (сбои 10 000, ответы 100 000) и помечаются `…Truncated`: обрезанные значения не выдаются за точные. Если обрезаны ответы, доля сбоев завышена и срабатывание не подтверждается (`unknown`); если обрезаны сбои, доля — нижняя граница, срабатывание достоверно. Успешным ответом считается только `status='SENT'` (`PENDING` и `FAILED` не считаются). Сравнение «диалоги с последним сбоем» и «отправленные сообщения» — **не** доля неуспешных LLM-вызовов. Индекс/миграция — только по отдельному согласованию.
- **Диск хоста**: `df` внутри контейнера показывает overlay, а не диск VPS. Монитор считает диск только по явному `MONITOR_DISK_PATH`, который должен быть **read-only bind mount каталога хоста** (например `/` или `/opt/agentdesk` хоста → `/host:ro`). Если устройство пути совпадает с корнем контейнера — `not_configured/DISK_PATH_IS_CONTAINER_ROOT`, а не «ok» (отключается `MONITOR_DISK_ALLOW_CONTAINER_ROOT=true`, делать не нужно). Альтернатива — host-collector на самом VPS (cron, пишет JSON в смонтированный каталог): в этой реализации не сделан.

## Состояние, дебаунс, cooldown, recovery

Файл `MONITOR_STATE_DIR/state.json` (по умолчанию `/state`, том контейнера), права 600, атомарная запись, строгая валидация при чтении (повреждённый файл переименовывается в `state.json.corrupt-*`, старт с пустого). Схема:

```json
{"schemaVersion":1,
 "checks":{"api.redis":{"fail":3,"ok":0,"alerting":true,"since":"…Z","lastCode":"REDIS_DOWN",
            "lastNotifiedAt":"…Z","pending":"alert|recovery","reminder":false,"downMin":12,"nextAttemptAt":"…Z"}},
 "sent":["…Z"]}
```

Ограничения: ≤200 проверок, ≤100 отметок `sent` (хранится только последний час), id/код проверяются регулярными выражениями.

| Параметр | По умолчанию | Диапазон |
|---|---|---|
| `MONITOR_FAIL_THRESHOLD` (подряд отказов до тревоги) | 3 | 1..20 |
| `MONITOR_RECOVER_THRESHOLD` (подряд успехов до «восстановлено») | 2 | 1..20 |
| `MONITOR_COOLDOWN_MIN` (напоминание «всё ещё проблема»; 0 = не напоминать) | 360 | 0 или 5..10080 |
| `MONITOR_RETRY_BACKOFF_MIN` (повтор после неудачной доставки) | 5 | 1..120 |
| `MONITOR_MAX_MESSAGES_PER_HOUR` (глобальный предохранитель) | 6 | 1..60 |
| `MONITOR_INTERVAL_SEC` (loop) | 60 | 30..3600 |

**26.1 — очередь и состояние.** Сообщение собирается из ограниченной пачки (≤20 строк, ≤3500 символов) с **явным списком включённых id**; после успешной отправки подтверждаются и откладываются только они, остальные остаются в очереди (`pending`) и уходят следующими сообщениями с учётом `MONITOR_MAX_MESSAGES_PER_HOUR`; в тексте строка «В очереди ещё N». Порядок: новые тревоги → восстановления → напоминания (напоминания не вытесняют недоставленные тревоги). Ключ состояния для WhatsApp — **полный UUID** (`whatsapp.<uuid>`), в тексте — только короткая метка. `skipped` (агент деактивирован, MOCK) и `not_configured` **удаляют** состояние проверки вместе с очередью (тревога/напоминание/recovery отменяются, фиктивного «восстановлено» нет); `unknown` не подтверждает ни сбой, ни восстановление и очередь не трогает.
**Чтение состояния**: нет файла (ENOENT) — первый старт; любая другая ошибка чтения (EACCES, EIO, EISDIR) → `STATE_READ_FAILED`, код 5, уведомления не отправляются, дедупликация не сбрасывается. Невалидное содержимое в рабочем режиме переименовывается в `state.json.corrupt-*` (если переименовать нельзя — тоже код 5). Режимы `check`/`dry-run`/`MONITOR_NOTIFY!=on` состояние **только читают**: без `mkdir`, `rename`, записи и блокировки, поэтому не вмешиваются в рабочий монитор.
**Singleton**: блокировка `monitor.lock` — символическая ссылка `хост:PID` (создаётся атомарно вместе с владельцем); устаревшая (владелец на этом хосте мёртв, ESRCH) снимается под guard-каталогом с повторной проверкой владельца; чужой хост, мусор, `EPERM`, живой PID — fail closed (код 75); повторный захват тем же процессом невозможен; ошибка создания ссылки не по `EEXIST` (права, read-only) — код 5, а не «занято».

Правила: тревога после N подряд отказов; чередование сбой/успех (flapping) тревоги не даёт; одно сообщение на проход (все изменения объединены); recovery — один раз после M подряд успехов и **только если тревога была доставлена**; повторы — не чаще cooldown. Порядок «сохранить состояние → отправить»: если состояние записать нельзя, **ничего не отправляется** (код 5) — спам-цикла нет; при сбое Telegram тревога остаётся «ожидающей» и повторяется не чаще `RETRY_BACKOFF` (429 — после `Retry-After`). Redis монитором не используется вовсе: его падение — обычная проверка `api.redis`, а состояние лежит в файле.

## Telegram

Фиксированный хост `https://api.telegram.org`, через `safeFetch`, таймаут 10 с. 401/403/404 → `UNAUTHORIZED` и 400 → `BAD_REQUEST` (без повторов); 429 → ожидание `Retry-After` до 30 с и повтор, иначе `RATE_LIMITED` с отложенным повтором; 5xx/сеть → до 3 попыток (1 с, 2 с). Успехом считается только подтверждение Bot API: валидный JSON, `ok===true` и `result.message_id` (целое); HTTP 200 с `{ok:false}`, пустым или невалидным телом — `BAD_RESPONSE` (без повторов, доставка не засчитывается). Токен только из `MONITOR_TELEGRAM_BOT_TOKEN` или файла `MONITOR_TELEGRAM_BOT_TOKEN_FILE`; нигде не логируется, в результатах — только код. Текст — обычный (без Markdown), безопасные формулировки: без URL, токенов, chat_id, телефонов, текстов диалогов; WhatsApp-агент называется 8 первыми символами id.

## Проект интеграции (для куратора, **не применено**)

Образ тот же `agentdesk-backend`. Пример сервиса (singleton, ограниченные ресурсы):

```yaml
  monitor:
    image: agentdesk-backend:${TAG}          # тот же образ, что у backend
    restart: unless-stopped
    command: ["node", "dist/ops/monitoring/cli.js", "loop"]
    user: "node"
    read_only: true
    mem_limit: 192m
    cpus: 0.25
    pids_limit: 64
    environment:
      MONITOR_NOTIFY: ${MONITOR_NOTIFY:-off}      # включать только после проверки send-test
      MONITOR_API_URL: https://aibot.poscenter.kz/api/health
      MONITOR_FRONTEND_URL: https://aibot.poscenter.kz/
      MONITOR_DISK_PATH: /host
      MONITOR_BACKUP_STATUS_FILE: /backups/status.json
      MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: ${MONITOR_WHATSAPP_EXPECTED_AGENT_IDS:-}
      MONITOR_DATABASE_URL: ${MONITOR_DATABASE_URL:-}     # отдельная роль PostgreSQL только SELECT
      MONITOR_TELEGRAM_BOT_TOKEN_FILE: /run/secrets/telegram_bot_token
      MONITOR_TELEGRAM_CHAT_ID: ${MONITOR_TELEGRAM_CHAT_ID:-}
      MONITOR_STATE_DIR: /state
    volumes:
      - monitor_state:/state
      - ./backups:/backups:ro                  # status.json этапа 25
      - /:/host:ro                             # или конкретный каталог хоста для диска
    secrets: [telegram_bot_token]
```

Замечания: `read_only` требует writable `/state` (том) — уже есть; публичные адреса проверяются из контейнера (если внутри сети — `MONITOR_ALLOW_PRIVATE_TARGETS=true` и http-адрес сервиса). Монтировать `/:/host:ro` целиком — решение куратора (можно ограничиться каталогом на нужной файловой системе). Роль БД: `CREATE ROLE monitor LOGIN PASSWORD '…'; GRANT CONNECT ON DATABASE …; GRANT SELECT ON agents, whatsapp_connections, dialogs, messages TO monitor;` (в `.env` пароль вводит пользователь). Образ Dockerfile и healthcheck не менялись.

Порядок включения: 1) `check` на проде; 2) `run-once --dry-run` и `loop` с `MONITOR_NOTIFY=off` несколько часов; 3) бот и chat_id → `MONITOR_NOTIFY=on` + `send-test --confirm` (разрешение пользователя); 4) только затем loop с уведомлениями.

## Внешний монитор (отдельно от VPS) — **BLOCKED**

VPS не может сообщить о собственном полном отключении. Профиль `--profile external` выполняет только HTTPS-проверки (`api.*`, `frontend`) с той же дедупликацией, cooldown и Telegram-клиентом, и своим каталогом состояния. Запуск на независимом хосте (место выбирает пользователь), например по cron раз в 1–5 минут:

```bash
docker run --rm -v /var/lib/agentdesk-monitor:/state \
  -e MONITOR_PROFILE=external -e MONITOR_NOTIFY=on -e MONITOR_INSTANCE_LABEL=external \
  -e MONITOR_API_URL=https://aibot.poscenter.kz/api/health -e MONITOR_FRONTEND_URL=https://aibot.poscenter.kz/ \
  -e MONITOR_TELEGRAM_BOT_TOKEN_FILE=/run/token -v /etc/agentdesk-monitor/token:/run/token:ro -e MONITOR_TELEGRAM_CHAT_ID=… \
  agentdesk-backend:TAG node dist/ops/monitoring/cli.js run-once
```

Нужны: независимый хост, образ или архив `dist`+`node_modules` на нём, отдельный бот/чат-токен (желательно другой, чем у внутреннего монитора). Не настроено и не проверено.

## Результаты проверок (после 26.1)

- `npx tsc --noEmit --incremental false` — exit 0.
- Полный `npx jest --runInBand` **после последней правки** (рабочий каталог `backend`): 22 набора, **476/476**, 165 с, exit 0. `test/monitoring.spec.ts` — 106 тестов (HTTP, Telegram, БД, statfs — моки; блокировки проверены реальными дочерними процессами и реальной ФС).
- `npm run build` в изолированной копии (без `.env`, `node_modules` по символической ссылке, рабочие `dist`/процессы не затрагивались; копия удалена): exit 0, `dist/ops/monitoring/cli.js` создан. Скомпилированный `run-once --dry-run` при мёртвом API и несуществующем `MONITOR_STATE_DIR` вернул JSON `degraded` и **не создал** каталог состояния (read-only режим подтверждён).
- Регрессии 26.1 по пунктам: 1 — календарные даты и допуск будущего 5 мин; 2 — skipped/not_configured/unknown и очередь (в том числе сквозной сценарий); 3 — dry-run/check не меняют диск и не берут блокировку; 4 — шесть вариантов ложного HTTP 200 от Telegram; 5 — 45 записей в пачке, 40 тревог за 2 сообщения, лимит в час; 6 — 6 реальных процессов (в том числе при stale-lock), EPERM, повторный захват, перекрывающиеся `runOnce`; 7 — EISDIR/EACCES, сбой записи до и после отправки; 8 — таблица кодов и сценарии; 9 — коллизия префикса UUID, дубликаты; 10 — противоречивый health; 11 — проверка SQL мок-клиентом Prisma и схемой.
- **BLOCKED / не проверено**: SQL на настоящей PostgreSQL (Docker-демон был недоступен, общую БД не трогал; текст запросов сверен только со `schema.prisma` и мок-клиентом); настоящий Telegram и доставка; настоящий WhatsApp; внешний независимый монитор; запуск в контейнере с ограничениями ресурсов и bind-mount диска хоста; поведение на Alpine.
- Остаточные ограничения: EPERM/чужой PID-пространство в контейнерах (другой PID-namespace) трактуются как «неопределённо» — блокировка не снимается автоматически; при потере/повреждении `state.json` одна тревога может повториться после переименования файла.
