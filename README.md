# Agent Desk — MVP по мотивам NextBot

Учебный проект: разбор сервиса [nextbot.ru](https://nextbot.ru/) методом reverse engineering и собственная
MVP-реализация его ядра. «Agent Desk» — рабочее название нашего продукта.

## Что делает продукт

Компания создаёт **ИИ-агентов**, которые отвечают клиентам в **WhatsApp**. У каждого агента свой системный
промпт, модель и номер. Оператор видит все переписки в живом чате и в любой момент может перехватить диалог.

Ключевые механики (повторяют NextBot):

| Механика | Что происходит |
| --- | --- |
| Буфер входящих | Клиент пишет «дробно» («Здравствуйте» / «хочу сайт» / «для кофейни»). Агент ждёт N секунд после **последнего** фрагмента и отвечает один раз на всё. |
| Деление ответа | Длинный ответ уходит несколькими сообщениями с паузами, как будто печатает человек. |
| Пауза оператора | Ответ оператора ставит ИИ на паузу; неотправленные части ответа ИИ отменяются. Пауза снимается вручную или автоматически через заданное число часов. |
| Защита от дублей | Повторная доставка того же входящего (по ID сообщения) игнорируется. |
| Мультиарендность | Каждая организация видит только своих агентов и диалоги. |

## Структура репозитория

```
backend/        NestJS API + оркестратор сообщений
frontend/       Next.js кабинет оператора
docs/
  reverse-engineering/nextbot/   отчёты по разбору NextBot (01–10) и openapi.yaml
  design/prototype/              кликабельный прототип экранов (*.dc.html)
scripts/        скрипты разбора бандлов и документации NextBot
docker-compose.yml, .env.example
```

Сырые выгрузки разбора (`turbopack_chunks/`, `downloaded_chunks/`, `doc_cache/`) в git не хранятся.

## Стек

- **Backend:** NestJS 10, Prisma 5, PostgreSQL 16, Redis 7 (ioredis), BullMQ, JWT + bcrypt.
- **Frontend:** Next.js 15 (App Router), React 18, Tailwind 3, lucide-react.
- **Провайдеры:** WhatsApp — `mock` (по умолчанию) или `baileys`; LLM — `mock` (по умолчанию) или `openai`.

## Как устроен бэкенд

Модули в `backend/src/modules`: `auth`, `organizations`, `agents`, `whatsapp`, `dialogs`, `orchestrator`, `llm`,
`mock`, `crypto`, `redis`, `prisma`.

Путь входящего сообщения (`orchestrator`):

1. Проверка агента и дедупликация по `[organizationId, channelType, externalMessageId]`.
2. Диалог находится или создаётся (`upsert` по `agentId + clientPhone`), сообщение клиента сохраняется.
3. Если диалог на паузе — ответа нет (`DIALOG_PAUSED`).
4. Если у агента включён буфер — фрагмент кладётся в Redis, отложенная задача BullMQ переносится на
   «последний фрагмент + N секунд» (`BUFFERED`). Иначе ответ генерируется сразу (`PROCESSED`).
5. Генерация идёт под распределённым локом диалога; ответ ИИ делится на части, первая уходит сразу,
   остальные — отложенными задачами с проверкой паузы и вмешательства оператора перед отправкой.
6. Сбои LLM: фрагменты возвращаются в буфер, 3 попытки с экспоненциальной задержкой; после исчерпания
   в диалог пишется `lastError`. Лимит параллельных вызовов LLM на организацию — с переносом без траты попытки.

Модели БД (`backend/prisma/schema.prisma`): `Organization`, `User`, `OrganizationMember`, `Agent`,
`WhatsAppConnection`, `Dialog`, `Message`, `InboundDeduplication`, `OutboundJob`.

### API

| Метод | Путь | Назначение |
| --- | --- | --- |
| POST | `/api/auth/register` | регистрация + создание организации |
| POST | `/api/auth/login` | вход, возвращает JWT |
| GET | `/api/auth/me` | профиль и организации |
| GET, POST | `/api/agents` | список / создание агентов |
| GET, PATCH, DELETE | `/api/agents/:id` | агент (PATCH — частичный) |
| POST | `/api/agents/:id/whatsapp/connect` | подключение, QR |
| GET | `/api/agents/:id/whatsapp/status` | статус подключения |
| POST | `/api/agents/:id/whatsapp/disconnect` | отключение |
| POST | `/api/agents/:id/whatsapp/mock-scan` | имитация сканирования QR (только mock) |
| GET | `/api/dialogs?agentId=` | список диалогов |
| GET, POST | `/api/dialogs/:id/messages` | история / сообщение оператора (502 при сбое доставки) |
| PATCH | `/api/dialogs/:id/pause` | поставить или снять паузу |
| POST | `/api/mock/inbound-message` | входящее «от клиента» для симулятора (только mock) |

Все маршруты, кроме регистрации и входа, требуют `Authorization: Bearer <token>`.

## Кабинет (frontend)

| Экран | Путь | Что умеет |
| --- | --- | --- |
| Вход / регистрация | `/login` | вход, создание организации |
| Агенты | `/dashboard/agents` | карточки, статус WhatsApp, поиск |
| Редактор агента | `/dashboard/agents/[id]`, `/new` | промпт с переменными, модель, буфер, деление, пауза, подключение WhatsApp |
| Диалоги | `/dashboard/dialogs` | живой чат с опросом, ответ оператора, пауза, статусы доставки, ошибки ИИ |
| Симулятор | `/dashboard/simulator` | отправка входящих без WhatsApp, серия из 3 фрагментов, журнал ответов |

## Запуск локально

```bash
cp .env.example .env            # заполнить пароли, JWT_SECRET, APP_ENCRYPTION_KEY_HEX (64 hex)
docker compose up -d postgres redis
cd backend && npm install && npx prisma db push && npm run start:dev    # http://localhost:4000
cd frontend && npm install && npx next dev -p 3002                      # http://localhost:3002
```

Без ключей OpenAI и реального WhatsApp всё работает на mock-провайдерах: создайте агента, нажмите
«Симулировать сканирование», затем отправляйте сообщения из симулятора.

Тесты бэкенда: `cd backend && npx jest` (оркестратор, буфер, лок, паузы, повторы, WhatsApp-статус).

## Статус и ограничения

- Готово: ядро оркестратора, кабинет из 5 экранов, mock-провайдеры, Dockerfile'ы и docker-compose.
- Нет обновления токена: сессия живёт 15 минут (`JWT_EXPIRES_IN`).
- Не решено: отвечать ли ИИ на сообщения, пришедшие во время паузы, после её снятия.
- Не сделано: реальные WABA/Gupshup/Wazzup, OpenRouter, голос (ElevenLabs), база знаний, тарифы и биллинг
  из исходного NextBot — см. `docs/reverse-engineering/nextbot/02-feature-inventory.md` и `07-mvp-specification.md`.
