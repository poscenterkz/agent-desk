# Наблюдаемые API-контракты и сетевые интерфейсы NextBot

Документ описывает структуру наблюдаемых API-эндпоинтов, извлеченных из статического анализа Turbopack-чанков Next.js, манифеста `_buildManifest.js` и кода сервисных классов фронтенда.

> [!NOTE]
> Все приведенные эндпоинты зафиксированы в кодовой базе фронтенда `rus.nextbot.ru`. Аутентификация запросов выполняется передачей JWT токена Supabase в заголовке `Authorization: Bearer <supabase_access_token>`.

---

## 1. Сводная классификация наблюдаемых API (378 эндпоинтов)

| Подсистема / Модуль | Кол-во эндпоинтов | Ключевое назначение |
| :--- | :--- | :--- |
| `greenApi` | 9 | Управление WhatsApp инстансами, QR-код, pairing code, перезагрузка, вебхуки |
| `waba` | 17 | Официальный WhatsApp Cloud API, Gupshup onboarding, шаблоны, Coexistence |
| `wazzup` | 6 | Интеграция с агрегатором Wazzup24 для каналов WhatsApp |
| `agent` | 28 | CRUD агентов, генерация промптов, версионирование, fine-tune, аудит |
| `dialogs` | 5 | Фильтрация диалогов, отмена отложенных сообщений, rewind истории |
| `messenger` | 3 | Прямая отправка текстовых и графических сообщений в мессенджеры |
| `queues` | 1 | Мониторинг очереди задач и лимитов параллелизма (`concurrencyStatus`) |
| `scenarios` | 2 | Семантическое сопоставление триггеров и ветвление диалогов |
| `userDataStorage` | 5 | Пользовательские реляционные таблицы внутри платформы |
| `userStorage` | 5 | Загрузка и хранение файлов пользователя (Backblaze B2 / S3) |
| `elevenlabs` | 4 | Голосовой синтез (TTS) и распознавание речи (STT) |
| `telegram / telegramPersonal` | 19 | Управление Telegram ботами и личными аккаунтами через QR |
| `crm (bitrix, amo, kommo, etc.)`| 50+ | Синхронизация лидов, сделок и передача диалогов оператору |
| `robokassa / createPayment` | 12 | Биллинг, пополнение баланса BotCoins и оплата инстансов |

---

## 2. Спецификация контрактов: WhatsApp (Green-API)

Базовый путь: `/api/greenApi/`

### 2.1. `POST /api/greenApi/getProperties`
- **Назначение:** получение текущего статуса инстанса WhatsApp, уровня заряда батареи телефона и срока подписки.
- **Request Headers:**
  - `Content-Type: application/json`
  - `Authorization: Bearer <token>`
- **Request Body:**
  ```json
  {
    "agentId": "550e8400-e29b-41d4-a716-446655440000"
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "ok": true,
    "statusKey": "authorized",
    "phoneNumber": "79001234567",
    "stateInstance": "authorized",
    "batteryLevel": 88,
    "daysLeft": 24,
    "tariffExpiresAt": "2026-11-20T12:00:00.000Z"
  }
  ```
- **Возможные значения `statusKey` / `stateInstance`:**
  - `notAuthorized` — инстанс свободен, ожидает сканирования QR.
  - `authorized` — успешно сопряжен со смартфоном.
  - `blocked` — аккаунт получил бан в WhatsApp.
  - `sleepMode` — смартфон отключен от интернета более 14 дней.

---

### 2.2. `POST /api/greenApi/getQrcode`
- **Назначение:** запрос динамического Base64 QR-кода для связывания смартфона через WhatsApp Multi-Device.
- **Request Body:**
  ```json
  {
    "agentHash": "550e8400-e29b-41d4-a716-446655440000"
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "qrCodeBase64": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA...",
    "expiresInSeconds": 20
  }
  ```
- **Коды ошибок:**
  - `400 Bad Request`: `{"error": "Инстанс не находится в состоянии ожидания авторизации"}`.
  - `500 Internal Server Error`: `{"error": "Ошибка получения QR-кода"}`.

---

### 2.3. `POST /api/greenApi/getAuthorizationCode`
- **Назначение:** альтернативная авторизация через pairing code по номеру телефона (без камеры).
- **Request Body:**
  ```json
  {
    "agentHash": "550e8400-e29b-41d4-a716-446655440000",
    "phoneNumber": "79001234567"
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "status": true,
    "code": "ABCD-1234"
  }
  ```

---

### 2.4. `POST /api/greenApi/rebootInstance` & `recreateInstance`
- **Назначение:** `rebootInstance` выполняет мягкий рестарт сессии; `recreateInstance` пересоздает виртуальный контейнер WhatsApp с новым идентификатором инстанса.
- **Request Body:**
  ```json
  {
    "agentHash": "550e8400-e29b-41d4-a716-446655440000"
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "ok": true,
    "message": "Инстанс отправлен на перезагрузку"
  }
  ```

---

### 2.5. `POST /api/greenApi/updateSettings`
- **Назначение:** настройка системных параметров доставки и чтения сообщений.
- **Request Body:**
  ```json
  {
    "agentHash": "550e8400-e29b-41d4-a716-446655440000",
    "settings": {
      "markIncomingMessagesReaded": true,
      "outgoingMessageWebhook": true,
      "stateWebhook": true,
      "incomingWebhook": true,
      "groupsAllowed": false
    }
  }
  ```

---

### 2.6. `POST /api/greenApi/transferInstance`
- **Назначение:** перенос подключенного номера WhatsApp на другого агента с переносом оплаченных дней.
- **Request Body:**
  ```json
  {
    "sourceAgentHash": "550e8400-e29b-41d4-a716-446655440000",
    "targetAgentHash": "660f9511-f3ac-52e5-b827-557766551111"
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "ok": true
  }
  ```

---

### 2.7. `POST /api/greenApi/webhook/[agentId]`
- **Назначение:** прием входящих событий от Green-API (входящие сообщения, статусы доставки, статус инстанса).
- **Request Body (типичный вебхук входящего текстового сообщения Green-API):**
  ```json
  {
    "typeWebhook": "incomingMessageReceived",
    "instanceData": {
      "idInstance": 1101823456,
      "wid": "79001234567@c.us",
      "typeInstance": "whatsapp"
    },
    "timestamp": 1784889900,
    "idMessage": "BAE5F1234567890",
    "senderData": {
      "chatId": "79998887766@c.us",
      "chatName": "Иван Клиент",
      "sender": "79998887766@c.us",
      "senderName": "Иван"
    },
    "messageData": {
      "typeMessage": "textMessage",
      "textMessageData": {
        "textMessage": "Здравствуйте! Хочу уточнить наличие товара."
      }
    }
  }
  ```

---

## 3. Спецификация контрактов: Управление диалогами

### 3.1. `POST /api/dialogs/cancel-delayed-messages`
- **Назначение:** отмена запланированных фоновых напоминаний (follow-up) для конкретного диалога, если клиент ответил раньше времени или оператор закрыл сделку.
- **Request Body:**
  ```json
  {
    "dialogId": "d82f3a41-89bc-43df-9730-84a123bc4567"
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "ok": true,
    "cancelledCount": 1
  }
  ```

---

### 3.2. `POST /api/dialogs/chat-window/rewind`
- **Назначение:** откат истории диалога до указанного сообщения с возможностью исправления входящего текста и повторной генерации ответа ИИ.
- **Request Body:**
  ```json
  {
    "agentHash": "550e8400-e29b-41d4-a716-446655440000",
    "messageId": "msg_991823746",
    "message": "Скорректированный текст пользователя"
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "ok": true,
    "newHistory": [...]
  }
  ```

---

### 3.3. `POST /api/messenger/sendMessage`
- **Назначение:** ручная отправка текстового сообщения оператором в чат мессенджера от лица бота или менеджера.
- **Request Body:**
  ```json
  {
    "agentHash": "550e8400-e29b-41d4-a716-446655440000",
    "chatId": "79998887766@c.us",
    "message": "Добрый день! Я менеджер компании, подключаюсь к диалогу.",
    "messengerType": "whatsapp"
  }
  ```
- **Побочный эффект:** если в агенте включен флаг `pause_settings.user_intervention`, данный вызов автоматически переводит диалог в состояние `PAUSE_DIALOG_OPERATOR_INTERVENTION`.

---

## 4. Спецификация контрактов: ИИ-Агенты

### 4.1. `POST /api/agent/create`
- **Назначение:** создание нового ИИ-агента с полной конфигурацией.
- **Request Body:**
  ```json
  {
    "agent": {
      "agent_hash": "550e8400-e29b-41d4-a716-446655440000",
      "agent_name": "Отдел продаж",
      "system_prompt": "Ты — квалификатор...",
      "system_prompt_settings": {
        "system_prompt_variants": [
          { "id": 1, "name": "Основной", "content": "Ты — квалификатор..." }
        ],
        "current_prompt_id": 1
      },
      "llm_settings": {
        "temperature": 0.5,
        "model_text_generation": "gpt-5.6-terra",
        "reasoning_effort": "none",
        "llm_tool_calls_limit": 10
      },
      "embeddings_settings": {
        "similarity_score": 0.25,
        "match_count": 3,
        "smart_query_check": false,
        "embeddings_check": false,
        "number_to_request": 10
      },
      "chat_fragment_buffer_time": 5,
      "message_splitting_settings": {
        "enabled": true,
        "delimiter": { "type": "double_newline" },
        "delay": { "type": "fixed", "fixed_seconds": 2 }
      },
      "pause_settings": {
        "user_intervention": true,
        "interval_enabled": true,
        "interval_hours": 2,
        "exemption_messages": [],
        "ignore_first_message": false
      },
      "timezone": "Europe/Moscow"
    }
  }
  ```
- **Response Shape (200 OK):**
  ```json
  {
    "ok": true,
    "agent": { ... }
  }
  ```

---

## 5. Обнаруженная схема базы данных (Supabase PostgreSQL: 83 таблицы)

Прямой статический аудит обращений `.from("<table_name>")` позволил полностью реконструировать схему реляционной базы данных:

```
[Пользователи и безопасность]
users, user_profiles, user_read_status, user_utm, user_notification, memberships

[ИИ-Агенты]
agents, flexible_prompts_avito_pro, scenario_vectors, python_scripts

[Диалоги и сообщения]
dialogs, messages, file_search_results

[WhatsApp и каналы связи]
green_api_properties, waba_properties, waba_templates, waba_contacts, wazzup_properties,
telegram_properties, vk_properties, instagram_properties, avito_properties, avito_pro_properties

[База знаний и RAG]
embeddings, nbr_files, nbr_chunks, nbr_chunk_representations

[Интеграции CRM]
bitrix_properties, envycrm_properties, yclient_properties, altegio_properties, notion_properties, google_calendar_properties

[Биллинг и подписки]
subscriptions, payments, agent_payments, balance_bucks_history, activation_keys, paid_referrer, referrer_bill

[Статистика и аналитика]
statistics_agent_spendings, statistics_user_spendings, statistics_dialogs, statistics_events,
statistics_model_tokens, statistics_tools, statistics_tags, statistics_waba_billing
```
