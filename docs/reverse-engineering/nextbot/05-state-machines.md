# Диаграммы состояний и логика обработки сообщений (State Machines)

Документ формализует логику переходов состояний WhatsApp-подключений, жизненный цикл входящих сообщений, механизм буферизации, правила деления ответов и логику вмешательства оператора.

---

## 1. Конечный автомат WhatsApp-сессии (Connection State Machine)

Состояния виртуального инстанса при подключении через механизм Multi-Device (Green-API / Baileys):

```mermaid
stateDiagram-v2
    [*] --> Creating: Оплата тарифа / Заказ инстанса
    Creating --> NotAuthorized: Инстанс выделен в облаке
    
    NotAuthorized --> QrPending: Запрос QR-кода (/api/greenApi/getQrcode)
    NotAuthorized --> CodePending: Запрос кода привязки (/api/greenApi/getAuthorizationCode)
    
    QrPending --> NotAuthorized: Таймаут 20 секунд (QR устарел)
    CodePending --> NotAuthorized: Таймаут кода привязки
    
    QrPending --> Authorized: Успешное сканирование в WhatsApp
    CodePending --> Authorized: Подтверждение кода на смартфоне
    
    Authorized --> SleepMode: Смартфон не в сети > 14 дней
    SleepMode --> Authorized: Смартфон вышел в сеть
    
    Authorized --> Blocked: Бан номера со стороны WhatsApp/Meta
    Authorized --> NotAuthorized: Выход через приложение / /api/greenApi/logout
    
    Authorized --> Rebooting: Ручной перезапуск (/api/greenApi/rebootInstance)
    Rebooting --> Authorized: Успешный рестарт сервиса
    
    Blocked --> Recreating: Нажатие «Пересоздать инстанс»
    Recreating --> NotAuthorized: Новый виртуальный инстанс готов
```

### Таблица переходов состояний WhatsApp

| Исходное состояние | Событие / Триггер | Целевое состояние | Действия системы |
| :--- | :--- | :--- | :--- |
| `None` | Создание канала агента | `Creating` | Выделение порта/контейнера в провайдере |
| `Creating` | Контейнер готов | `NotAuthorized` | Инициализация Webhook URL на эндпоинт агента |
| `NotAuthorized` | Клик «Получить QR» | `QrPending` | Запуск таймера на 20 сек, рендер Base64 PNG |
| `QrPending` | Истечение 20 секунд | `NotAuthorized` | Скрытие QR-кода, показ кнопки «Перегрузить» |
| `QrPending` | Webhook `authorized` | `Authorized` | Сохранение номера телефона, включение авточтения |
| `Authorized` | Входящее сообщение | `Authorized` | Передача payload в очередь обработки |
| `Authorized` | Ручной логаут | `NotAuthorized` | Отвязка сессии, удаление auth-токенов |
| `Authorized` | Сигнал блокировки | `Blocked` | Email владельцу, красный бейдж в UI |

---

## 2. Полный жизненный цикл входящего сообщения (Pipeline)

Цепочка: **WhatsApp Webhook → Дедупликация → Проверка прав/бана → Буферизация → Сборка контекста → Вызов LLM → Деление ответа → Очередь отправки → Доставка**.

```mermaid
sequenceDiagram
    autonumber
    actor User as Клиент (WhatsApp)
    participant WA as WhatsApp / Green-API
    participant Webhook as API Gateway (/webhook)
    participant Redis as Redis (Буфер и Idempotency)
    participant Worker as Message Processing Worker
    participant DB as PostgreSQL (Supabase)
    participant LLM as Multi-LLM Adapter (OpenRouter)
    participant OutQueue as Outbound BullMQ Queue

    User->>WA: Отправка сообщения ("Здравствуйте!")
    WA->>Webhook: HTTP POST (incomingMessageReceived)
    
    Webhook->>Redis: SETNX idempotency:msg_id (Защита от дублей)
    alt Дубль обнаружен
        Webhook-->>WA: 200 OK (Игнорирование повтора)
    else Новое сообщение
        Webhook->>DB: Проверка статуса диалога (is_banned, is_paused)
        alt Диалог заблокирован (is_banned)
            Webhook-->>WA: 200 OK (Сообщение отброшено)
        else Диалог на паузе (is_paused)
            Webhook->>DB: INSERT into messages (Сохранение в историю)
            Webhook-->>WA: 200 OK (ИИ молчит)
        else Диалог активен
            Webhook->>DB: INSERT into messages (Сохранение в историю)
            Webhook->>Redis: PUSH в буфер dialog:{id}:buffer
            Webhook->>Redis: Установка таймера zset:buffer_timer (например, 10 сек)
            Webhook-->>WA: 200 OK
        end
    end

    Note over User,Redis: Клиент досылает второе сообщение ("Сколько стоит?")
    User->>WA: Отправка ("Сколько стоит?")
    WA->>Webhook: HTTP POST
    Webhook->>Redis: PUSH в буфер & Сброс таймера на новые 10 сек
    Webhook-->>WA: 200 OK

    Note over Redis,Worker: Таймер 10 секунд истек без новых сообщений
    Redis->>Worker: Событие buffer_ready (dialog_id)
    Worker->>Redis: POP всех фрагментов из буфера
    Worker->>Worker: Склейка: "Здравствуйте!\nСколько стоит?"
    
    Worker->>DB: Загрузка системного промпта, переменных и истории
    Worker->>LLM: Вызов chat.completions (Склеенный ввод + контекст)
    LLM-->>Worker: Ответ ("Добрый день! Наш прайс-лист...")

    Worker->>Worker: Деление ответа на части (Splitting Engine)
    
    loop Для каждой разделенной части
        Worker->>OutQueue: Enqueue delayed job (Часть текста, задержка N сек)
    end

    OutQueue->>WA: Отправка Части 1
    WA->>User: Доставка Части 1
    Note over OutQueue: Пауза (например, 2 сек или typing simulation)
    OutQueue->>WA: Отправка Части 2
    WA->>User: Доставка Части 2
    OutQueue->>DB: Запись в messages и биллинг BotCoins
```

---

## 3. Автомат буферизации сообщений (Sliding Window Buffer)

```mermaid
stateDiagram-v2
    [*] --> Idle: Диалог в покое
    
    Idle --> Buffering: Первое входящее сообщение (Фрагмент 1)
    note right of Buffering
        Запуск скользящего таймера T
        (chat_fragment_buffer_time, 3-30 сек)
    end note
    
    Buffering --> Buffering: Поступил новый Фрагмент (Таймер продлен на T)
    
    Buffering --> Flushing: Таймер T истек
    note right of Flushing
        Сбор всех фрагментов:
        text = fragments.join('\n')
    end note
    
    Flushing --> ProcessingLLM: Передача в конвейер генерации
    ProcessingLLM --> Idle: Ответ сформирован и отправлен
```

---

## 4. Конвейер отправки и прерывание при вмешательстве (Interruption Abort)

Один из ключевых механизмов естественного диалога: если агент досылает длинный ответ частями, а клиент присылает новый вопрос, **недосланные части немедленно аннулируются**.

```mermaid
stateDiagram-v2
    [*] --> Splitting: Получен ответ от LLM
    Splitting --> Queuing: Разделение на части [Часть 1, Часть 2, Часть 3]
    
    Queuing --> SendingPart1: Отправка Части 1
    SendingPart1 --> WaitingDelay: Доставка успешна. Задержка перед Частью 2
    
    WaitingDelay --> SendingPart2: Таймер задержки истек
    
    state WaitingDelay {
        [*] --> InDelay
        InDelay --> AbortTriggered: Входящее сообщение от клиента!
    }
    
    AbortTriggered --> CancelRemaining: Очистка очереди [Часть 2, Часть 3]
    CancelRemaining --> NewBuffer: Переход к обработке нового сообщения клиента
    
    SendingPart2 --> Complete: Все части отправлены
    Complete --> [*]
```

---

## 5. Автомат вмешательства оператора (Human-in-the-Loop)

```mermaid
stateDiagram-v2
    [*] --> BotActive: Агент активен и ведет диалог
    
    BotActive --> OperatorPaused: Оператор отправил сообщение из веб-интерфейса
    note right of OperatorPaused
        Код состояния:
        PAUSE_DIALOG_OPERATOR_INTERVENTION
        Таймер автовозобновления запущен
    end note
    
    OperatorPaused --> OperatorPaused: Оператор продолжает писать (таймер продлевается)
    
    OperatorPaused --> BotActive: Таймер автовозобновления (interval_hours) истек
    OperatorPaused --> BotActive: Оператор вручную нажал «Снять с паузы»
    
    BotActive --> ManuallyPaused: Оператор нажал «Пауза» в сайдбаре
    ManuallyPaused --> BotActive: Оператор нажал «Возобновить»
```

---

## 6. Защита от перегрузок и лимиты параллелизма (Concurrency Control)

Для предотвращения исчерпания лимитов токенов в минуту (TPM) и запросов в минуту (RPM) при пиковом наплыве сообщений:

```mermaid
graph TD
    IncomingWebhooks[Входящие вебхуки мессенджеров] --> PreBuffer[Redis Incoming Set]
    PreBuffer --> BullMQPool[BullMQ Priority Queue]
    
    subgraph ConcurrencyManager[Concurrency Manager / Concurrency Status]
        Limiter{Активных запросов к LLM < MAX_CONCURRENCY?}
        Limiter -->|Да| ExecLLM[Вызов LLM API]
        Limiter -->|Нет| DelayWait[Отложить задачу в Redis c backoff]
        DelayWait --> BullMQPool
    end
    
    BullMQPool --> Limiter
    ExecLLM --> TokenTracker[Учет токенов и BotCoins]
    TokenTracker --> OutboundBuffer[Очередь отправки]
```

- **Параметры очереди:**
  - `concurrency`: настраиваемый пул одновременных вызовов LLM на узел (рекомендуется 10–25 параллельных запросов).
  - `retry`: автоматический экспоненциальный retry при ошибках `429 Rate Limit` или `503 Service Unavailable` от LLM-провайдера.
  - `max_wait_ms`: максимальное время удержания в очереди до возврата сообщения об ошибке клиенту.
