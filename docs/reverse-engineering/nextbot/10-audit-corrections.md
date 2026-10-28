# Журнал аудита достоверности и исправления неточностей (Audit Corrections)

**Дата аудита:** Октябрь 2026 г.  
**Цель:** Строгая калибровка утверждений отчёта, разграничение фактов, данных клиентского кода, домыслов и гипотез, а также фиксация подтверждённых первоисточников.

---

## 1. Сводная таблица исправлений и калибровки достоверности

| № | Предыдущее утверждение / Фрагмент | Выявленная неточность / Проблема | Фактическое подтвержденное состояние | Источник опровержения / Доказательство | Уровень достоверности |
| :- | :--- | :--- | :--- | :--- | :--- |
| **1** | *"Каталог из 378 наблюдаемых API-эндпоинтов"* (`04-api-observations.md`) | Число 378 взято из `manifest_extracted.json` (`sortedPages` со слэшем `/api/`). Это список серверных роутов Next.js Pages Router, а не 378 исследованных HTTP-контрактов. | Подтверждено наличие 378 путей в бандле. Детально исследованы и подтверждены контракты только ~25 ключевых эндпоинтов (Green-API, WABA, Dialogs, Agent CRUD, Storage, Messenger). Контракты остальных 350+ эндпоинтов вживую не вызывались. | `_buildManifest.js`, `manifest_extracted.json`, чанк `static_chunks_18qota67l5nqb.js` | `HIGH` (для списка роутов), `LOW` (для непроверенных контрактов) |
| **2** | *"83 таблицы реконструированной схемы PostgreSQL"* (`04-api-observations.md`) | Имена таблиц получены грепом вызовов `supabase.from("table_name")` в клиентском коде. Это доказывает только обращение к именам таблиц/представлений, но не полную схему DDL. | Полная реляционная схема (типы колонок, внешние ключи, триггеры, серверные функции RPC) неизвестна. Известны только поля, которые фронтенд явно запрашивает через `.select()` или передает в `.insert()`/`.upsert()`. | `scripts/extract_tables.js`, клиентские чанки Turbopack | `MEDIUM` (имена подтверждены, схема фрагментарна) |
| **3** | *"chat_fragment_buffer_time по умолчанию 5-10 секунд"* (`02-feature-inventory.md`) | В коде базового конструктора агента дефолтное значение другое. | В базовом шаблоне агента (`module 575728`) значение `chat_fragment_buffer_time: null` (буферизация отключена по умолчанию!). Значения 3, 5, 30 секунд применяются только при выборе конкретных отраслевых пресетов (`aiQualifier`, `flowerShop`). | Чанк `static_chunks_18qota67l5nqb.js` (модуль 575728), чанк `static_chunks_3hp4vq18-4amw.js` | `HIGH` (проверено по AST/коду) |
| **4** | *"Ответ getQrcode содержит expiresInSeconds: 20"* (`04-api-observations.md`) | Поле `expiresInSeconds` было домыслено на основе текстового описания из документации. | Метод `GreenApiApiService.getQrcode(agentHash)` возвращает **исключительно `r.qrCodeBase64`**. Поле `expiresInSeconds` в JSON-ответе бэкенда отсутствует. 20 секунд — это внешнее правило сканирования из видеоурока. | Чанк `static_chunks_18qota67l5nqb.js` (модуль 141282, строка вызова `getQrcode`) | `HIGH` (опровергнуто по коду клиента) |
| **5** | *"Все 64 экрана исследованы"* (`03-ui-map.md`) | Создавалось ложное впечатление, что все закрытые экраны личного кабинета были интерактивно открыты и исследованы. | В браузере через CDP/REA были открыты **только публичные экраны**: лендинг `https://nextbot.ru/`, `/login` и `/registration/empty`. Экраны кабинета (`/agents`, `/settings`, `/dialogs/[id]`, `/integrations`) исследованы **исключительно статическим анализом JS-компонентов и документации**, без авторизованной живой сессии. | Логи CDP в `01-environment.md`, сессия Chromium порт 9222 | `HIGH` (граница доступа строго зафиксирована) |
| **6** | *"Задержки и имитация печати предотвращают блокировки WhatsApp"* (`06-architecture.md`, `08-development-plan.md`) | Создавалось ощущение, что тайминги и деление сообщений полностью решают проблему банов в Baileys / Green-API. | Имитация набора текста (`composing`) и задержки в 2–5 секунд **не дают никакой гарантии защиты от блокировок**. Алгоритмы антиспама Meta анализируют жалобы пользователей, частоту диалогов с новыми номерами, поведенческие паттерны и сигнатуру Web-клиента. | Документация `doc.nextbot.ru/questions-answers/errors-description/channels/whatsapp`, опыт эксплуатации Baileys | `HIGH` (критический факт для архитектуры) |
| **7** | *"Настройки паузы и деления включены по умолчанию"* (`02-feature-inventory.md`) | В спецификации агента не было явного разделения флагов `enabled`. | В базовом агенте: `pause_settings.user_intervention = false`, `message_splitting_settings.enabled = false`, `context_limit_settings.enabled = false`. Все эти функции являются опциональными и выключены из коробки. | Чанк `static_chunks_18qota67l5nqb.js` (дефолтный объект агента) | `HIGH` |

---

## 2. Подтверждённый код базового агента NextBot (Первоисточник)

Для исключения дальнейших разночтений фиксируется точный фрагмент кода фабрики агента по умолчанию из `static_chunks_18qota67l5nqb.js` (модуль `575728`):

```javascript
// Первоисточник: static_chunks_18qota67l5nqb.js (линия модуля 575728)
{
  agent_name: tG(t, "agentsPage.defaultAgent.agentName", "Новый агент"),
  system_prompt: n,
  system_prompt_settings: {
    system_prompt_variants: [{ id: 1, name: tL(1, r), content: n }],
    current_prompt_id: 1
  },
  llm_settings: {
    temperature: 0.5,
    model_text_generation: "gpt-5.6-terra", // t$
    reasoning_effort: "none",              // tj
    llm_tool_calls_limit: 10
  },
  embeddings_settings: {
    similarity_score: 0.25,
    match_count: 3,
    smart_query_check: false,
    embeddings_check: false,
    number_to_request: 10
  },
  error_message_chat: tG(t, "agentsPage.defaultAgent.errorMessage", "Извините, я недоступен, пожалуйста, обратитесь позже."),
  file_processing_settings: {
    image_recognition_enabled: true,
    image_sending_enabled: false,
    image_urls_cleaning_enabled: false,
    video_recognition_enabled: false,
    video_sending_enabled: false,
    video_urls_cleaning_enabled: false,
    document_recognition_enabled: false,
    document_sending_enabled: false,
    document_urls_cleaning_enabled: false,
    audio_recognition_model: "elevenlabs",
    audio_synthesis_enabled: false,
    audio_synthesis_condition: "none"
  },
  context_limit_settings: {
    enabled: false,
    tokens: { limit: 4000, enabled: false },
    messages_count: { limit: 20, enabled: false },
    time: { limit: 60, enabled: false }
  },
  delayed_messages_settings: {
    enabled: false,
    schedule: []
  },
  message_splitting_settings: {
    enabled: false,
    delimiter: { type: "double_newline" },
    delay: { type: "fixed", fixed_seconds: 2 }
  },
  chat_fragment_buffer_time: null, // <-- ПОДТВЕРЖДЕНО: NULL ПО УМОЛЧАНИЮ!
  api_keys: {},
  schedule_settings: {
    schedule_enabled: false,
    schedule: null
  },
  text_formatting_type: "adaptive_clean",
  pause_settings: {
    user_intervention: false,
    interval_enabled: false,
    interval_hours: 0,
    exemption_messages: [],
    ignore_first_message: false
  },
  spending_limit_settings: {
    agent: { enabled: false, amount: 0, message: "" },
    user: { enabled: false, amount: 0, message: "", period: "daily" }
  },
  pii_encryption_settings: {
    enabled: false,
    entity_types: []
  },
  copilot_settings: {
    enabled: false,
    use_in_context: false
  },
  scenarios: [],
  functions_GPT: [],
  openai_web_search_tool: { enabled: false, contextSize: "medium" },
  openai_file_search_tool: { enabled: false },
  system_functions_GPT: [],
  variables_catalog: [],
  variable_values: {},
  timezone: "Europe/Moscow"
}
```

---

## 3. Подтверждённый контракт GreenApiApiService (Первоисточник)

Из модуля `141282` чанка `static_chunks_18qota67l5nqb.js` зафиксированы точные параметры вызовов:

1. `getProperties`: отправляет `{ agentId }`, ожидает поля ответа (`statusKey`, `stateInstance`, `ok`).
2. `getQrcode`: отправляет `{ agentHash }`, проверяет `t.ok`, возвращает **только `r.qrCodeBase64`**.
3. `getAuthorizationCode`: отправляет `{ agentHash, phoneNumber }`, возвращает `{ status: boolean, code: string }`.
4. `logout`: отправляет `{ agentHash }`.
5. `rebootInstance`: отправляет `{ agentHash }`.
6. `recreateInstance`: отправляет `{ agentHash }`.
7. `updateSettings`: отправляет `{ agentHash, settings }`.
8. `transferInstance`: отправляет `{ sourceAgentHash, targetAgentHash }`.

---

## 4. Выводы для проектирования нашего аналога

1. **Не копировать недокументированные поля:** в нашем API контракт `/api/agents/:id/whatsapp/qr` возвращает явно `{ qrBase64: string, status: string }` без предположений о серверном таймере провайдера.
2. **Архитектурный реализм WhatsApp:** явное позиционирование Baileys как **экспериментального / low-cost канала для небольших объёмов** с обязательным предупреждением пользователя о рисках блокировки номера со стороны Meta, независимо от настроек задержек и имитации печати.
3. **Безопасная конфигурация по умолчанию:** буфер сообщений в нашем MVP по умолчанию выставлять в `5` секунд только если пользователь выбрал пресет "Умный диалог", а при пустом агенте — сохранять возможность работы без буферизации (`0` сек).
