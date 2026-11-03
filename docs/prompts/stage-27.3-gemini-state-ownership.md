# Этап 27.3 — не публиковать чужое состояние под новым ID

Только frontend/**, без новых пакетов/изменения API/коммитов/деплоя/перезапуска :3002/:4000.
Прочитай AGENTS.md и stage-27.2-gemini-request-generation.md. Гонки запросов и saved/draft исправления сохранить.

## Точное воспроизведение куратора

Использованы настоящие WhatsAppPanel и createHarness/loadWhatsAppPanel из твоего скрипта,
без браузера и сети. Записаны ВСЕ onConnectionChange, а не только последнее значение:

1. Отрендерить A, flushEffects; первый whatsappStatus(A) завершить CONNECTED с phoneNumber='synthetic-A'.
2. Дождаться microtasks/effects. Очистить журнал callbacks.
3. render({agentId:'B',onConnectionChange}), flushEffects. Не завершать ни одного ответа B.
4. Журнал:
   - {agentId:'B',connection.status:'CONNECTED',phoneNumber:'synthetic-A',loading:false}
   - {agentId:'B',connection:null,loading:true}

Причина: effect сброса лишь планирует setState, а effect публикации того же render замыкает старый connection,
но помечает его НОВЫМ agentId и generation. Проверка в AgentForm `state.agentId===agentId` пропускает такой callback.
Это не доказательство, что зелёный бейдж успевает быть виден пользователю в браузере (batching отдельно),
но инвариант изоляции состояния нарушен. Нельзя принимать чужое соединение даже на промежуточном callback.

## Исправить

- Связать connection/loading/error с ID/поколением, которому данные действительно принадлежат.
  На новом ID публиковать только null/loading до ответа его актуального поколения.
  Не брать владельца старых данных из новых props или уже увеличенного ref.
- Если применяется keyed remount, доказать изоляцию реальной формы и панели; компонентный контракт всё равно
  должен иметь понятную семантику. Не чинить одной проверкой последнего callback в тесте.
- Проверить ВСЕ callbacks при A->B и A->B->A, включая первый эффект после render и до ответа B.
- Корректно обработать catch/finally мутаций. В mockScan catch сейчас нет request ordering guard,
  а pairingCode не имеет request sequence. Определить применимую политику и покрыть запоздалые мутации
  (как минимум connect и pairing) и error->success/success->error в одном поколении.
- Не заявлять «синхронный сброс» для обычного useEffect: это отложенный сброс после commit.

## Доказательства и тесты

Текущие 27 проверок и frontend tsc куратор повторил: PASS. Гонка A->B->A и реальный focus-handler
теперь действительно тестируются — это принято. Но отчёт по saved/draft снова завышен:
сценарии 20–25 рендерят карточку с вручную заданными props; они НЕ запускают save/reject/reset AgentForm.
Шапка скрипта обещает реальный save lifecycle и mutation-generation test, которых набор не исполняет.

Добавить настоящий AgentForm hook-harness: load -> edit -> pending save -> reject (saved snapshot прежний)
-> success (snapshot из ответа) -> отмена черновика существующим действием. Перехватывать props настоящей
AgentReadinessCard либо читать реальный VDOM; не дублировать алгоритм saved/draft внутри теста.
Если часть невозможно исполнить, прямо отметить BLOCKED в отчёте и исправить комментарии/число сценариев,
а не называть SSR готовых props проверкой жизненного цикла формы. Это разрешённый исход задания 27.2.

Повторить 7 auth, обновлённые readiness и tsc --noEmit --incremental false, строки <=120, diff --check.
Новые npm ci/build/крупные копии в этом подэтапе не нужны. Browser/standalone не заявлять PASS без запуска.
Отчёт по фактическому коду и исполненным тестам, без утверждения «все требования полностью выполнены»
при отсутствующих интеграционных проверках. Приложение вне frontend не менять.
