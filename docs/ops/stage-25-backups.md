# Этап 25 — бэкапы PostgreSQL: отчёт и проект интеграции

Статус по трём независимым осям (не смешивать):

| Ось | Статус |
|---|---|
| Код (скрипты, тесты) | **Готов**, ждёт приёмки куратора. Ничего не закоммичено и не выложено. |
| Локальная проверка | **Пройдена**: 48 контрактных тестов с моками + 3 прогона реального pg_dump→age→restore в контейнере. |
| Эксплуатационная настройка | **Не сделана** (по заданию): образ не собирался, compose/`.env`/VPS не менялись. Реальный offsite и restore из настоящего S3 — **BLOCKED** (нет credentials и приватного ключа). |

## Что добавлено (`git status`)

- `backend/ops/backups/lib.sh` — общие функции, `status.json`, проверка S3-настроек.
- `backend/ops/backups/agentdesk-backup.sh` — бэкап (`once` | `loop`).
- `backend/ops/backups/agentdesk-restore.sh` — проверка/восстановление в отдельную БД.
- `backend/ops/backups/Dockerfile` — проект образа (не собирался).
- `backend/ops/backups/integration-test.sh`, `integration-inner.sh`, `integration-run.sh` — проверка на синтетической БД в временном контейнере.
- `backend/test/backups.spec.ts`, `backend/test/fixtures/backup-bin/*` — тесты и моки (`pg_dump, psql, gzip, aws, age, df, mv, timeout` — **МОКИ**).
- `docs/ops/stage-25-backups.md` — этот файл.

`scripts/backup.sh`, compose, `.env.example`, `package.json` не менялись; новых npm-зависимостей нет.
Старый backup продолжает работать; новые файлы называются `agentdesk-<db>-<UTC>.sql.gz`, старые `backup_*.sql.gz` новая утилита не видит и не удаляет.

## Как это работает (после 25.1)

1. Конфигурация валидируется до любых действий (код 2). `umask 077`, bash с `pipefail`, нужны `pgrep/pkill` (есть в busybox и macOS).
2. Блокировка: символическая ссылка `BACKUP_DIR/.agentdesk-backup.lock -> хост:PID`. `ln -s` атомарна и сразу несёт владельца, поэтому состояния «lock есть, владелец не записан» нет. **Живой lock по возрасту не снимается никогда.** Снимается только lock, владелец которого на ЭТОМ хосте заведомо мёртв (PID не существует, это наш же PID после рестарта контейнера, либо `/proc/<pid>/cmdline` не принадлежит backup); снятие сериализует guard-каталог, владелец перечитывается внутри. Владелец на другом хосте, мусор в ссылке или обычный каталог на месте lock — fail closed (код 75). Ручное снятие: `BACKUP_UNLOCK_CONFIRM=yes agentdesk-backup.sh unlock` после проверки, что бэкап не идёт. В compose задан фиксированный `hostname`, чтобы пересоздание контейнера не делало владельца «чужим».
3. Реальный лимит времени: watchdog шлёт `USR1` главному процессу через `BACKUP_MAX_RUNTIME_SEC` (5..86400). Обработчик останавливает всё своё дерево процессов (TERM, затем KILL), удаляет свой workspace, пишет `FAILED/TIMEOUT`, освобождает lock, код **124**. Долгие шаги (pg_dump|gzip, проверка архива, sha256, age, aws) идут через `wait`, поэтому сигнал обрабатывается сразу.
4. Свои временные файлы: каждый запуск работает в уникальном каталоге `BACKUP_DIR/.agentdesk-tmp.XXXXXX` (внутри `owner`). Общие `.agentdesk-*.partial/.err/.rc` больше не удаляются. Каталог упавшего запуска убирается только если его владелец на этом хосте заведомо мёртв; каталоги живых и чужих запусков сохраняются.
5. Место: не меньше `BACKUP_MIN_FREE_MB` и 3× размера прошлого дампа, иначе `DISK_SPACE`.
6. `pg_dump | gzip` в workspace; коды обоих шагов из `PIPESTATUS`. Проверка: полная распаковка + маркер конца дампа; расчёт sha256 и размера проверяется.
7. Шифрование age (если offsite настроен) — до публикации комплекта; его ошибка не отменяет локальный комплект.
8. **Полный локальный комплект** = `.sha256` + `manifest.json` + дамп (дамп перемещается последним, существующий файл не перезаписывается). Любая ошибка записи/rename любого артефакта → `FAILED/WRITE_FAILED`, созданные артефакты этого запуска удаляются, прошлые комплекты не тронуты.
9. Сразу после комплекта в `status.json` фиксируется `lastLocalSuccessAt/file/checksum/sizeBytes` — факт локального успеха не теряется при отказе offsite.
10. Offsite (если есть credentials): загрузка дампа и manifest с `--metadata sha256=…`, затем `head-object`. **Точная гарантия:** объект существует, его `ContentLength` равен локальному размеру, а метаданные `sha256` равны заявленным нами. Это **не** независимое хеширование удалённых байтов; байты проверяются только при скачивании (restore: sha256 зашифрованного объекта и архива по manifest).
11. **Политика ротации.** Ротация (и локальная, и удалённая) выполняется только после полного подтверждённого комплекта: при настроенном offsite — после проверенной загрузки; без credentials — после готового локального комплекта. **Пока offsite сломан, старые копии не удаляются нигде** (диск защищён проверкой места; монитор этапа 26 должен поднимать тревогу). Локальная ротация — только `agentdesk-<db>-<UTC>.sql.gz` этой БД + sidecar (минимум 2 копии); удалённая — только внутри непустого `BACKUP_S3_PREFIX`, по точному имени, не более 10 удалений, текущий объект не удаляется. Ошибки удаления не маскируются: `ROTATE_FAILED`, код 4.
12. Все записи `status.json` — под короткой блокировкой (см. контракт); если запись невозможна (в начале, при фиксации локального успеха, в конце), запуск не считается успешным (код 1).
13. TLS: только `https://` endpoint без логина; проверка сертификата не отключается. Ключи только из окружения. `set -x` нет (проверяется тестом).

### Коды выхода и статусы (`once`)

| Код | status | errorCode | Смысл |
|---|---|---|---|
| 0 | `OK` | null | локальный комплект + offsite подтверждены, ротация прошла |
| 0 | `LOCAL_ONLY` | null | **credentials нет**: offsite=`NOT_CONFIGURED`, это не «успех внешнего бэкапа»; локальная ротация выполнена |
| 1 | `FAILED` | `PG_DUMP_FAILED GZIP_FAILED ARCHIVE_INVALID DISK_SPACE WRITE_FAILED` | локального комплекта нет; также код 1, если не удалось записать `status.json` |
| 2 | — | — | неверная конфигурация запуска |
| 3 | `OFFSITE_FAILED` | `CONFIG_INVALID KEY_MISSING ENCRYPT_FAILED UPLOAD_FAILED VERIFY_FAILED` | локальный комплект есть (`lastLocalSuccessAt`, `file`, `checksum` записаны), offsite настроен и не удался; **никакой ротации** |
| 4 | `ROTATE_FAILED` | `ROTATE_FAILED` | новый комплект подтверждён (offsite=`OK` или `NOT_CONFIGURED`), но удаление старых копий не удалось |
| 75 | не меняется | — | уже идёт другой запуск / владелец lock неизвестен |
| 124 | `FAILED` | `TIMEOUT` | превышен `BACKUP_MAX_RUNTIME_SEC` |
| 143 | `FAILED` | `INTERRUPTED` | сигнал INT/TERM |

### Переменные окружения

| Переменная | По умолчанию | Диапазон / смысл |
|---|---|---|
| `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD`, `POSTGRES_PORT` | — / 5432 | как у текущего backup; `POSTGRES_DB` = `[A-Za-z0-9_]{1,63}` |
| `BACKUP_DIR` | `/backups` | абсолютный путь |
| `BACKUP_INTERVAL_HOURS` | 24 | 1..168 (режим loop) |
| `BACKUP_LOCAL_KEEP` | 7 | 2..60 |
| `BACKUP_MIN_FREE_MB` | 512 | запас места |
| `BACKUP_MAX_RUNTIME_SEC` | 7200 | 5..86400, жёсткий лимит времени запуска (по истечении — остановка, код 124) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | пусто | пусто ⇒ offsite `NOT_CONFIGURED` |
| `BACKUP_S3_ENDPOINT` | — | `https://…` |
| `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET` | — | обязательны при credentials |
| `BACKUP_S3_PREFIX` | — | непустой, свой для Agent Desk (напр. `agentdesk/prod`) |
| `BACKUP_AGE_RECIPIENT` | — | публичный `age1…` |
| `BACKUP_OFFSITE_KEEP` | 14 | 3..365 |
| `BACKUP_S3_RETRIES`, `BACKUP_RETRY_DELAY_SEC`, `BACKUP_S3_TIMEOUT_SEC` | 3, 5, 300 | 1..5, 0..60, 5..3600 |

Если credentials заданы, а что-то из остального неверно — это `OFFSITE_FAILED`/`CONFIG_INVALID`, а не «не настроено».

## Контракт `status.json` (его читает этап 26)

Файл `BACKUP_DIR/status.json` (или `BACKUP_STATUS_FILE`), права 600, `schemaVersion: 1`, по одному ключу на строку. Изменения 25.1 относительно первой версии (контракт ещё не принят этапом 26): добавлен `status=ROTATE_FAILED` и `errorCode=TIMEOUT`; `ROTATE_FAILED` больше не бывает при `status=OK`.
**Обновления** (backup и restore) идут через `ad_status_set key=value…` под короткой блокировкой `status.json.lock` (та же схема «symlink хост:PID»): внутри блокировки читается актуальный файл, меняются только переданные поля, запись атомарна (`tmp` → `mv`). Блокировка не держится на время дампа/восстановления. Читатели (этап 26) могут читать файл без блокировки — он всегда целый. **Повреждённый** файл (неизвестный ключ, неверный тип/значение, нет `schemaVersion: 1`) переименовывается в `status.json.corrupt-<время>`, значения из него не переносятся.

| Ключ | Тип | Значения |
|---|---|---|
| `schemaVersion` | число | `1` |
| `status` | строка | `RUNNING` (запуск идёт; если `lastAttemptAt` старый — процесс убит), `OK`, `LOCAL_ONLY`, `OFFSITE_FAILED`, `ROTATE_FAILED`, `FAILED` |
| `errorCode` | строка/null | `PG_DUMP_FAILED GZIP_FAILED ARCHIVE_INVALID DISK_SPACE WRITE_FAILED CONFIG_INVALID KEY_MISSING ENCRYPT_FAILED UPLOAD_FAILED VERIFY_FAILED ROTATE_FAILED TIMEOUT INTERRUPTED` |
| `offsite` | строка/null | `OK`, `FAILED`, `NOT_CONFIGURED` |
| `lastAttemptAt` | ISO UTC/null | начало последней попытки |
| `lastLocalSuccessAt` | ISO UTC/null | не затирается при неудачах |
| `lastOffsiteSuccessAt` | ISO UTC/null | не затирается при неудачах; ставится только после проверки метаданных объекта |
| `lastRestoreVerifiedAt` | ISO UTC/null | ставит **только** `agentdesk-restore.sh --execute` после сверки sha256, распаковки и числа таблиц |
| `file` | строка/null | имя последнего локального дампа |
| `checksum` | hex/null | sha256 последнего локального `.sql.gz` |
| `sizeBytes` | число/null | его размер |

Рекомендуемые пороги для этапа 26: `status` ∈ {`FAILED`, `OFFSITE_FAILED`, `ROTATE_FAILED`} — тревога (при `OFFSITE_FAILED` старые копии не удаляются — следить за местом); `lastLocalSuccessAt` старше 2×интервал — тревога; `lastOffsiteSuccessAt` старше 2×интервал при настроенном offsite — тревога; `lastRestoreVerifiedAt` старше ~30 дней — напоминание. Пароли, endpoint, ключи, телефоны и текст дампа в файл не попадают (проверено тестом). Manifest содержит только имя, время, имя БД, размер, sha256, число таблиц, версию pg_dump.

## Проект интеграции (для куратора, **не применено**)

### Образ

`backend/ops/backups/Dockerfile`: основа `postgres:16-alpine` (совпадает с сервисом postgres — pg_dump 16, слои уже на VPS) + `apk add bash age aws-cli`. ENTRYPOINT вызывает `bash` явно — флаги bash под `sh` не используются.
Оценка по `apk` в временном контейнере (Alpine 3.24.3, ничего не ставилось в систему): `bash` 1.3 MiB, `age` 13 MiB, `aws-cli` 126 MiB установленного размера, всего +55 пакетов (python и зависимости aws-cli); точный прирост образа **не измерялся** — сборка не выполнялась (свободно на этой машине было ~100–400 MiB, задание запрещает тянуть крупное при нехватке места). Перед выкладкой проверить `df` на VPS: ориентир +200–250 MiB на образ.

### compose (замена сервиса `backup` в `docker-compose.prod.yml`)

```yaml
  backup:
    build:
      context: ./backend/ops/backups
    image: agentdesk-backup:stage25
    restart: unless-stopped
    hostname: agentdesk-backup   # фиксированный: lock с владельцем «хост:PID» переживает пересоздание контейнера
    mem_limit: 256m
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      POSTGRES_HOST: postgres
      POSTGRES_DB: ${POSTGRES_DB}
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      BACKUP_INTERVAL_HOURS: ${BACKUP_INTERVAL_HOURS:-24}
      BACKUP_LOCAL_KEEP: ${BACKUP_LOCAL_KEEP:-7}
      AWS_ACCESS_KEY_ID: ${BACKUP_AWS_ACCESS_KEY_ID:-}
      AWS_SECRET_ACCESS_KEY: ${BACKUP_AWS_SECRET_ACCESS_KEY:-}
      BACKUP_S3_ENDPOINT: ${BACKUP_S3_ENDPOINT:-}
      BACKUP_S3_REGION: ${BACKUP_S3_REGION:-}
      BACKUP_S3_BUCKET: ${BACKUP_S3_BUCKET:-}
      BACKUP_S3_PREFIX: ${BACKUP_S3_PREFIX:-}
      BACKUP_AGE_RECIPIENT: ${BACKUP_AGE_RECIPIENT:-}
      BACKUP_OFFSITE_KEEP: ${BACKUP_OFFSITE_KEEP:-14}
    volumes:
      - ./backups:/backups
    logging:
      driver: "json-file"
      options: { max-size: "10m", max-file: "5" }
```

Отдельный S3-ключ `BACKUP_AWS_*` (а не общие `AWS_*` проекта) — только с правами `PutObject/GetObject/ListBucket/DeleteObject` на prefix Agent Desk. Контейнер работает от root, как и текущий (том `./backups` уже принадлежит root); ужесточение до `USER postgres` требует `chown` тома — отдельное решение.
Для этапа 26 смонтировать `./backups` в сервис мониторинга как `:ro` и читать `status.json`.

### Порядок переключения (когда куратор решит)

1. Бэкап БД вручную (по `CLAUDE.md`), сборка образа по одному.
2. Запустить one-shot **без** остановки старого сервиса: `docker compose run --rm backup once` — получить локальный дамп и `status.json` (`LOCAL_ONLY`).
3. Только после проверки — заменить сервис, `up -d backup`, старый `scripts/backup.sh` убрать отдельным коммитом. Старые `backup_*.sql.gz` остаются как есть.
4. После получения credentials и recipient — `once`, затем restore-проверка (ниже) и только потом считать offsite настроенным.

### `.env.example` (только placeholders)

```
BACKUP_INTERVAL_HOURS=24
BACKUP_LOCAL_KEEP=7
BACKUP_S3_ENDPOINT=https://s3.example.com
BACKUP_S3_REGION=eu-central-1
BACKUP_S3_BUCKET=your-bucket
BACKUP_S3_PREFIX=agentdesk/prod
BACKUP_OFFSITE_KEEP=14
BACKUP_AWS_ACCESS_KEY_ID=
BACKUP_AWS_SECRET_ACCESS_KEY=
BACKUP_AGE_RECIPIENT=age1...public-recipient-only
```

## Восстановление

Команда: `agentdesk-restore.sh --source local:<файл>|s3:latest|s3:<имя.sql.gz.age> --target-db restore_<имя> [--age-identity <файл ключа>] [--execute]`.

- Без `--execute` — dry-run: проверка параметров, ничего не скачивается и не создаётся.
- Целевой сервер задаётся **только** `RESTORE_PGHOST` / `RESTORE_PGUSER` / `RESTORE_PGPASSWORD` / `RESTORE_PGPORT` (значений по умолчанию нет). Имя БД обязано быть `restore_[a-z0-9_]+`, существующая БД не перезаписывается. `postgres`, `aibot.poscenter.kz`, значение `POSTGRES_HOST` и `POSTGRES_DB` запрещены; обход — только флагом `--allow-known-host` по отдельному решению куратора (тесты его не используют).
- Для `s3:*` обязателен `--source-db <БД>`: `latest` выбирается только среди объектов `agentdesk-<эта БД>-<UTC>.sql.gz.age` **прямо** в `BACKUP_S3_PREFIX` (вложенные пути, чужие БД, похожие имена и соседние prefix игнорируются; manifest обязан указывать ту же БД). Нет подходящего — отказ, а не «ближайший».
- **Что проверяет restore (и чего нет):** sha256 зашифрованного объекта и архива по manifest, конец дампа, успешный SQL в одной транзакции, число таблиц `public` = manifest. Содержимое/число строк таблиц с источником **не сверяется**. Сверку строк и md5 делает только synthetic `integration-test.sh` — это проверка кода на тестовой БД, а не возможность основной команды.
- Шаги: скачать → проверить sha256 зашифрованного объекта по manifest → `age -d` → sha256 архива → проверка конца дампа → `CREATE DATABASE` → restore в одной транзакции → число таблиц `public` равно manifest → `lastRestoreVerifiedAt`. При ошибке созданная БД удаляется (`KEEP_DB=1` оставляет для разбора).
- Пример (на отдельном тестовом сервере, не на проде):

```bash
docker run -d --name adbk-restore-pg -e POSTGRES_PASSWORD=change-me postgres:16-alpine
docker compose run --rm -e RESTORE_PGHOST=adbk-restore-pg -e RESTORE_PGUSER=postgres -e RESTORE_PGPASSWORD=change-me \
  -v /secure/path/age-key.txt:/key.txt:ro backup \
  /opt/agentdesk-backup/agentdesk-restore.sh --source s3:latest --source-db agentdesk --age-identity /key.txt --target-db restore_check --execute
```

(первую команду выполнить в той же docker-сети, что и `compose run`; `--entrypoint` у `compose run` нужно заменить на `bash`.)

## Мастер-ключ `APP_ENCRYPTION_KEY_HEX` и приватный ключ age

- В SQL-дампе ключи ИИ (`LlmCredential`) и данные сессий WhatsApp лежат **зашифрованными**. Без исходного `APP_ENCRYPTION_KEY_HEX` после восстановления они не расшифруются: ключи ИИ придётся вводить заново, WhatsApp — подключать заново по QR. Остальные данные восстановятся.
- Хранить `APP_ENCRYPTION_KEY_HEX` **отдельно от VPS и от бэкапов**: в менеджере паролей владельца + вторая копия офлайн (распечатка/зашифрованная флешка в другом месте). Не класть в тот же S3-bucket и не в Git. Проверка: после смены/потери ключа восстановление не может быть заявлено полным.
- Приватный ключ age (`age-keygen -o key.txt`) создаётся на компьютере владельца, **не на VPS**; в конфигурацию попадает только строка `age1…`. Приватный ключ — тоже в менеджере паролей + офлайн-копия. Потеря ключа = все зашифрованные offsite-копии нечитаемы.
- Эта работа настоящий `.env` не читала и ничего не копировала.

## Результаты проверок (факты, после 25.1)

- `npx tsc --noEmit --incremental false` — exit 0.
- `npx jest --runInBand` (полный набор) — 21 набор, **370/370**, 138 с, exit 0. `test/backups.spec.ts` — 68 тестов (были 48), все на **моках** `pg_dump/psql/aws/age/df/mv/rm/timeout` и сбоев `gzip` (каталог `test/fixtures/backup-bin`).
- Новые регрессии 25.1: сценарий куратора (3 старых дампа, KEEP=2, отказ S3 → код 3, ни один файл не удалён); отказ загрузки дампа / manifest / HEAD / метаданных → код 3 без локальной и удалённой ротации; ошибка записи `.sha256` / manifest / дампа и недоступный `status.json` в начале и в конце; повреждённый `status.json`; ошибка удаления локально (код 4) и в S3 (код 4); живой, но «старый» lock; чужой хост / мусор / каталог без владельца → код 75; stale lock и 6 одновременных запусков без пересечения; `unlock`; превышение `BACKUP_MAX_RUNTIME_SEC` (код 124, зависший mock-child действительно убит); SIGTERM с проверкой гибели child; чужие partial и каталог живого запуска сохраняются; параллельные обновления `status.json` четырьмя процессами; `s3:latest` с объектами чужой БД, вложенным путём, похожими именами и соседним prefix; обязательный `--source-db`.
- Одна из новых проверок (`latest выбирает…`) один раз упала в промежуточном полном прогоне набора и не воспроизвелась при трёх повторах; причина установлена на этапе 26: два запуска backup в одной UTC-секунде дают одинаковое имя дампа, и скрипт честно отказывается перезаписывать существующий файл (WRITE_FAILED); тест запускал бэкап в beforeEach и сразу ещё раз. Тест исправлен (локальные дампы удаляются перед вторым запуском), поведение скрипта не менялось.
- Синтетическая интеграция в контейнере (`integration-test.sh`) в 25.1 **не перезапускалась**: по заданию запрещены Docker build/pull и новые контейнерные интеграции из-за нехватки диска. Скрипт обновлён под `--source-db` и не проверен после изменений 25.1. Результаты 25 (3 прогона) относятся к коду до 25.1.
- BLOCKED / не проверено: сборка образа и запуск в нём, настоящий `aws` и TLS к S3, offsite-restore из настоящего хранилища, поведение lock между разными контейнерами одного тома, `timeout`-семантика на Alpine bash 5 (проверено только на macOS bash 3.2).
- Остаточные ограничения: sha256 вычисляется синхронно (не прерывается сигналом до завершения самого хеширования — секунды–минуты на большом файле); lock владельца на другом хосте снимается только вручную (`unlock`); без credentials старые копии ротируются по `BACKUP_LOCAL_KEEP` (политика LOCAL_ONLY), с credentials — только после подтверждённого offsite.
