# Архитектура независимого функционального аналога платформы (Редакция 2.0)

На основе результатов реверс-инжиниринга NextBot и строгих производственных требований разработана чистая, масштабируемая, мультиарендная (multi-tenant) архитектура платформы для подключения WhatsApp к ИИ-моделям.

---

## 1. Стек технологий

| Слой системы | Технологический стек | Назначение |
| :--- | :--- | :--- |
| **Frontend** | **Next.js 15 (App Router)**, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, Zustand | Пользовательский интерфейс, панель управления агентами, диалоги, real-time чат |
| **Backend** | **NestJS 11**, TypeScript, Fastify, RxJS | Модульное ядро API, оркестрация очередей, интеграции |
| **База данных** | **PostgreSQL 16** + `pgvector` | Персистентные реляционные данные, долговременная идемпотентность, RAG-эмбеддинги |
| **ORM** | **Prisma ORM** | Типобезопасные запросы, автомиграции |
| **Кэш и очереди** | **Redis 7 (AOF)** + **BullMQ** | Скользящий буфер сообщений, распределенные блокировки, отложенные очереди сообщений |
| **Шифрование** | **AES-256-GCM** (Node.js `crypto`) | Шифрование секретов, сессий Baileys и API-ключей в БД |
| **LLM Gateway** | Адаптерный слой (OpenAI, OpenRouter, Anthropic, Mock) | Единый интерфейс взаимодействия с языковыми моделями |
| **WhatsApp Layer**| Абстракция `IWhatsAppProvider` (WABA Cloud API + Baileys + Mock) | Модульное подключение мессенджеров |
| **Инфраструктура** | **Docker Compose**, Dockerfile | Контейнеризация и воспроизводимый запуск |

---

## 2. Ключевые архитектурные требования и механизмы надежности

```mermaid
graph TD
    InboundMsg[Входящее сообщение WhatsApp] --> IdempotencyGuard{1. Долговременная идемпотентность в PostgreSQL}
    IdempotencyGuard -->|Дубль найден| DiscardDuplicate[HTTP 200: Пропуск дубля]
    IdempotencyGuard -->|Новое сообщение| CheckStatus{2. Статус диалога}
    
    CheckStatus -->|Banned / Spam| DropMsg[Игнорирование]
    CheckStatus -->|Paused / Operator Active| SaveHistoryOnly[Запись в messages: ИИ молчит]
    CheckStatus -->|Active| CancelOldJobs[3. Отмена старых отложенных задач досылки]
    
    CancelOldJobs --> SlidingBuffer[4. Скользящий буфер в Redis]
    SlidingBuffer --> WaitTimer{Таймер N сек истек без новых сообщений?}
    WaitTimer -->|Новое сообщение| SlidingBuffer
    WaitTimer -->|Таймер истек| AcquireLock{5. Распределенный Lock на диалог}
    
    AcquireLock -->|Уже в обработке| RequeueJob[Отложить задачу в BullMQ]
    AcquireLock -->|Lock захвачен| TenantConcurrency{6. Проверка лимита параллелизма организации}
    
    TenantConcurrency -->|Лимит превышен| BackoffQueue[Backoff-очередь с ожиданием слота]
    TenantConcurrency -->|Слот свободен| CallLLM[7. Вызов LLM через адаптер]
    
    CallLLM --> SplittingEngine[8. Деление ответа на части и расчет задержек]
    SplittingEngine --> EnqueueOutbound[9. Постановка частей в BullMQ delayed queue]
    
    EnqueueOutbound --> PreSendCheck{10. Проверка актуальности ПЕРЕД отправкой}
    PreSendCheck -->|Оператор вмешался / статус Paused| AbortDelivery[ОТМЕНА отправки: сообщение не уходит]
    PreSendCheck -->|Диалог активен| DeliverWhatsApp[11. Доставка в WhatsApp клиенту]
```

### 2.1. Изоляция данных разных пользователей и организаций (Multi-Tenancy)
- Каждый пользователь входит в одну или несколько **Организаций (Organizations / Workspaces)**.
- Все ключевые таблицы (`agents`, `whatsapp_connections`, `dialogs`, `messages`, `inbound_deduplications`) содержат поле `organization_id UUID`.
- В NestJS реализован глобальный `TenancyGuard` и контекст запроса (`AsyncLocalStorage`), автоматически ограничивающий выборку данных текущей организацией (`where: { organizationId }`).

### 2.2. Долговременная идемпотентность в PostgreSQL
- Redis с TTL в 60 секунд недостаточен для сценариев, когда Meta повторно отправляет вебхуки через часы при сбоях сети или перезапуске серверов.
- Реализована постоянная таблица `inbound_deduplications` в PostgreSQL:
  ```sql
  CREATE TABLE inbound_deduplications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      channel_type VARCHAR(32) NOT NULL,
      external_message_id VARCHAR(128) NOT NULL,
      received_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      status VARCHAR(32) NOT NULL,
      CONSTRAINT uq_channel_external_msg UNIQUE (channel_type, external_message_id)
  );
  ```
- При получении вебхука выполняется атомарный `INSERT ... ON CONFLICT DO NOTHING`. Если запись уже существует — запрос завершается со статусом `HTTP 200 OK` без запуска повторной генерации ответа.

### 2.3. Не более одного активного ответа ИИ на один диалог
- Для исключения состояния гонки (race conditions), когда два воркера параллельно отвечают в один и тот же диалог, используется распределенный замок в Redis:
  `SET lock:dialog:{dialogId} {workerId} NX EX 45`.
- Замок освобождается только после завершения генерации ответа и постановки задач в очередь отправки.

### 2.4. Настраиваемый лимит параллельных LLM-запросов (Tenant Concurrency Limiter)
- Каждой организации задается лимит параллельных генераций `max_concurrent_llm_jobs` (например, 5 для базового тарифа, 25 для корпоративного).
- Семафор в Redis (`concurrency:org:{orgId}`) контролирует число активных вызовов к LLM. При исчерпании лимита новые задачи откладываются в очередь BullMQ с задержкой 1–2 секунды до освобождения слота.

### 2.5. Проверка актуальности ответа непосредственно перед отправкой (Pre-Send Validation)
- Критическая уязвимость наивных реализаций чат-ботов: ответ ИИ генерируется, ставится в очередь с задержкой в 5 секунд, за это время оператор пишет в чат «Я сам отвечу», но отложенная задача просыпается и всё равно отправляет старый ответ бота поверх слов оператора.
- **Решение:** Воркер отправки сообщений (`OutboundDeliveryConsumer`) непосредственно перед вызовом API мессенджера выполняет проверку актуальности:
  1. Читает из базы данных свежее состояние `dialog`: `is_paused === true`?
  2. Проверяет время последнего сообщения оператора: было ли ручное сообщение после времени генерации ответа ИИ?
  3. Проверяет токен аннулирования задачи (`cancellation_token` в Redis).
  4. Если хотя бы одно условие истинно — отправка **немедленно прерывается (ABORT)**, задача переходит в статус `CANCELLED`, и сообщение не отправляется клиенту.

### 2.6. Корректная отмена отложенных частей ответа
- При нарезке длинного ответа на 3 части (с паузами 2 и 4 сек) создаются связанные задачи в BullMQ.
- Идентификаторы задач регистрируются в Redis: `SADD dialog:{dialogId}:pending_outbound_jobs {jobId}`.
- Если клиент присылает новое сообщение, либо оператор берет диалог на себя:
  Вызывается `cancelPendingOutboundJobs(dialogId)`:
  - Задачи удаляются из очереди BullMQ (`job.remove()`);
  - В Redis выставляется флаг аннулирования версии диалога `dialog:{dialogId}:generation_epoch`.

### 2.7. Перезапуск воркеров без потери сообщений
- Использование **BullMQ с персистентностью в Redis (AOF включен)**.
- Задачи не хранятся в памяти процессов Node.js.
- При аварийном завершении воркера механизм BullMQ `lockDuration` автоматически возвращает незавершенную задачу в очередь (`stalled job recovery`) для повторной обработки другим воркером.
- Реализован Graceful Shutdown (`beforeApplicationShutdown` в NestJS) с ожиданием завершения текущих активных вызовов.

### 2.8. Шифрование секретов и сессий мессенджера (AES-256-GCM)
- Сессионные ключи Baileys, токены WABA и пользовательские API-ключи LLM шифруются перед записью в PostgreSQL с использованием алгоритма **AES-256-GCM** с уникальным вектором инициализации (IV 12 байт) и тегом аутентификации (Auth Tag 16 байт).
- Мастер-ключ хранится в переменной окружения `APP_ENCRYPTION_KEY_HEX` (32 байта) и никогда не попадает в репозиторий или логи.

### 2.9. Лимиты расходов и защита от рекурсивных повторов
- Ограничение максимального количества ходов (turns) в рамках одного диалога в сутки (`max_turns_per_day: 50`).
- Максимальное число ретраев вызова LLM при ошибках: `maxRetries = 2` с экспоненциальным backoff (1s, 3s).
- Защита от бесконечного цикла: если LLM возвращает пустой ответ или повторяющуюся ошибку валидации — генерация прекращается с фиксацией ошибки в логах диалога.

---

## 3. Сравнение рисков: Baileys (Multi-Device) vs WABA (Cloud API)

> [!CAUTION]
> **Важное архитектурное предупреждение:** Задержки между сообщениями и имитация набора текста (`composing`) **НЕ ЯВЛЯЮТСЯ гарантией защиты от блокировок номера** в WhatsApp Web / Baileys!

| Фактор риска | WhatsApp Web Multi-Device (Baileys) | WhatsApp Business Platform (Официальный WABA) |
| :--- | :--- | :--- |
| **Причина блокировок** | Алгоритмы антиспама Meta анализируют: процент нажатий кнопки «Пожаловаться/Спам», соотношение входящих/исходящих первых контактов, сигнатуру WebSocket-клиента. | Блокировки номеров исключены при соблюдении Commerce Policy. При жалобах временно снижается Quality Rating шаблонов. |
| **Влияние задержек** | Задержки делают общение более естественным для восприятия человеком, но автоматический анализатор Meta легко детектирует эмуляцию браузерного клиента при массовой отправке. | Задержки не требуются. Скорость ограничена только Tier-лимитом Meta (от 1000 до 100 000+ диалогов/день). |
| **Стабильность сессии** | Сессия может разорваться при обновлении мобильного приложения WhatsApp, перезагрузке смартфона или сбросе связанных устройств пользователем. | Серверное подключение на базе HTTP Webhook с SLA Meta 99.9%. |
| **Стоимость** | Бесплатно за сообщения (оплата только сервера). | Оплата Meta по тарифам за 24-часовой диалог (Utility, Marketing, Service). |
| **Рекомендованная роль в архитектуре** | **Low-cost / Тестовый режим** для малого бизнеса с объемом < 50 диалогов в день с «прогретого» номера. | **Production-стандарт** для реального бизнеса, гарантирующий 100% сохранность клиентской базы. |

---

## 4. ER-диаграмма базы данных нашего MVP (Prisma)

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
    USERS ||--o{ ORGANIZATION_MEMBERS : belongs_to
    ORGANIZATIONS ||--o{ AGENTS : owns
    ORGANIZATIONS ||--o{ WHATSAPP_CONNECTIONS : owns
    ORGANIZATIONS ||--o{ DIALOGS : contains
    ORGANIZATIONS ||--o{ INBOUND_DEDUPLICATIONS : tracks
    AGENTS ||--o{ DIALOGS : assigned_to
    DIALOGS ||--o{ MESSAGES : contains
    DIALOGS ||--o{ OUTBOUND_JOBS : schedules

    ORGANIZATIONS {
        uuid id PK
        string name
        string slug UK
        int max_concurrent_llm_jobs
        timestamp created_at
    }

    USERS {
        uuid id PK
        string email UK
        string password_hash
        timestamp created_at
    }

    ORGANIZATION_MEMBERS {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        string role "OWNER | ADMIN | OPERATOR"
    }

    AGENTS {
        uuid id PK
        uuid organization_id FK
        string name
        boolean is_active
        text system_prompt
        string model
        float temperature
        int buffer_seconds
        jsonb splitting_config
        jsonb pause_config
        timestamp created_at
    }

    WHATSAPP_CONNECTIONS {
        uuid id PK
        uuid organization_id FK
        uuid agent_id FK
        string provider_type "MOCK | BAILEYS | WABA"
        string phone_number
        string status "DISCONNECTED | QR_READY | CONNECTED | BLOCKED"
        text encrypted_credentials
        timestamp connected_at
    }

    DIALOGS {
        uuid id PK
        uuid organization_id FK
        uuid agent_id FK
        string channel "WHATSAPP"
        string external_chat_id
        string client_name
        string client_phone
        boolean is_paused
        string pause_reason
        timestamp last_message_at
    }

    MESSAGES {
        uuid id PK
        uuid dialog_id FK
        string direction "INBOUND | OUTBOUND"
        string sender_type "CLIENT | AGENT | OPERATOR"
        text content
        int tokens_used
        timestamp created_at
    }

    INBOUND_DEDUPLICATIONS {
        uuid id PK
        uuid organization_id FK
        string channel_type
        string external_message_id
        string status "PROCESSING | COMPLETED"
        timestamp received_at
    }

    OUTBOUND_JOBS {
        uuid id PK
        uuid dialog_id FK
        string job_id UK
        string status "QUEUED | SENT | CANCELLED"
        text content
        timestamp scheduled_for
    }
```
