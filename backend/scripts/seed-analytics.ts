import { PrismaClient } from '@prisma/client';
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('Отказ: seed:analytics запрещён в production (NODE_ENV=production)');
    process.exit(1);
  }

  // Parse --email <email>
  const args = process.argv.slice(2);
  const emailIdx = args.indexOf('--email');
  if (emailIdx === -1 || !args[emailIdx + 1]) {
    console.error('Использование: npm run seed:analytics -- --email <email>');
    process.exit(1);
  }
  const email = args[emailIdx + 1];

  const user = await prisma.user.findUnique({
    where: { email },
    include: { memberships: { include: { organization: true } } },
  });

  if (!user || user.memberships.length === 0) {
    console.error(`Пользователь с email "${email}" не найден или не состоит в организации.`);
    process.exit(1);
  }

  const organization = user.memberships[0].organization;
  const organizationId = organization.id;
  console.log(`Инициализация демо-данных для пользователя: ${email}, организация: ${organization.name} (${organizationId})`);

  // 1. Очистка предыдущих демо-данных
  // Удаляем демо-диалоги по префиксу номера 7999000 (каскадно удалит messages и function_calls)
  const deletedDialogs = await prisma.dialog.deleteMany({
    where: {
      organizationId,
      clientPhone: { startsWith: '7999000' },
    },
  });
  console.log(`Удалено старых демо-диалогов: ${deletedDialogs.count}`);

  // Удаляем демо-агентов
  await prisma.agent.deleteMany({
    where: {
      organizationId,
      name: { in: ['Демо-продажи', 'Демо-поддержка'] },
    },
  });

  // 2. Обеспечиваем минимум 2 агентов
  let agents = await prisma.agent.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'asc' },
  });

  if (agents.length < 2) {
    const demo1 = await prisma.agent.create({
      data: {
        organizationId,
        name: 'Демо-продажи',
        systemPrompt: 'Вы ИИ-консультант отдела продаж. Помогайте клиентам с выбором тарифа.',
        model: 'gpt-4o-mini',
        temperature: 0.5,
        bufferSeconds: 0,
      },
    });
    const demo2 = await prisma.agent.create({
      data: {
        organizationId,
        name: 'Демо-поддержка',
        systemPrompt: 'Вы ИИ-специалист технической поддержки.',
        model: 'gpt-4o-mini',
        temperature: 0.3,
        bufferSeconds: 0,
      },
    });
    agents = [demo1, demo2];
    console.log('Созданы демо-агенты: "Демо-продажи" и "Демо-поддержка"');
  }

  // 3. Создаем функции на агентах при необходимости
  for (const ag of agents) {
    const existingFns = await prisma.agentFunction.findMany({ where: { agentId: ag.id } });
    if (!existingFns.find((f) => f.name === 'save_user_data')) {
      await prisma.agentFunction.create({
        data: {
          agentId: ag.id,
          name: 'save_user_data',
          description: 'Сохранение контакта пользователя',
          parameters: [
            { name: 'name', type: 'string', description: 'Имя', required: true },
            { name: 'phone', type: 'string', description: 'Телефон', required: true },
          ],
          responseMode: 'template',
          templateText: 'Спасибо, {{name}}! Заявка принята.',
        },
      });
    }
    if (!existingFns.find((f) => f.name === 'save_unqualified_lead')) {
      await prisma.agentFunction.create({
        data: {
          agentId: ag.id,
          name: 'save_unqualified_lead',
          description: 'Сохранение дисквалифицированного лида',
          parameters: [
            { name: 'reason', type: 'string', description: 'Причина', required: true },
          ],
          responseMode: 'ai',
        },
      });
    }
  }

  // 4. Генерация 50 диалогов за последние 30 дней
  const now = new Date();
  const numDialogs = 50;
  console.log(`Генерация ${numDialogs} демо-диалогов...`);

  const clientNames = [
    'Алексей', 'Мария', 'Дмитрий', 'Елена', 'Сергей', 'Анна', 'Иван', 'Ольга',
    'Андрей', 'Татьяна', 'Максим', 'Наталья', 'Артем', 'Екатерина', 'Роман',
  ];

  const clientQuestions = [
    'Здравствуйте! Подскажите стоимость внедрения бота?',
    'Добрый день! Как подключить WhatsApp к CRM?',
    'Привет! У вас есть интеграция с 1С?',
    'Здравствуйте, сколько стоит тариф на 5 операторов?',
    'Добрый вечер! Можно ли протестировать бота бесплатно?',
    'Здравствуйте, не могу войти в личный кабинет.',
    'Подскажите, какие модели ИИ поддерживаются?',
    'Здравствуйте! Нам нужна консультация по безопасности данных.',
  ];

  const agentAnswers = [
    'Здравствуйте! Базовый тариф начинается от 4 900 руб/мес, включая 1 номер WhatsApp.',
    'Добрый день! Да, интеграция с CRM настраивается через вебхуки и REST API за 10 минут.',
    'Да, у нас есть готовый коннектор для 1С:Предприятие через протокол OData.',
    'Для 5 операторов отлично подойдёт тариф Pro, доступна скидка при оплате за год.',
    'Конечно! Предоставляем 14 дней полного демо-доступа с тестовым балансом токенов.',
    'Проверьте, пожалуйста, ссылку восстановления пароля на вашей почте.',
    'Поддерживаются модели семейства GPT-4o, Claude 3.5 Sonnet, а также локальные LLM.',
  ];

  const operatorMessages = [
    'Здравствуйте, подключился оператор поддержки. Сейчас решим вопрос.',
    'Добрый день! Передал ваш запрос техническому специалисту.',
    'Здравствуйте! Уточнил информацию по вашему договору.',
  ];

  // Pause reasons distribution for a few dialogs (5 dialogs on pause)
  const pausedIndices = new Map<number, string>([
    [3, 'OPERATOR_INTERVENTION'],
    [11, 'MANUAL_OPERATOR'],
    [19, 'STOP_PHRASE'],
    [27, 'FUNCTION'],
    [35, 'OPERATOR_INTERVENTION'],
  ]);

  for (let i = 1; i <= numDialogs; i++) {
    const assignedAgent = agents[(i - 1) % agents.length];
    const clientPhone = `7999000${String(i).padStart(4, '0')}`;
    const clientName = clientNames[i % clientNames.length];

    // Spread across 30 days: dayOffset 0 to 29
    const dayOffset = (i * 7) % 30;
    const dialogCreatedAt = new Date(now.getTime() - dayOffset * 24 * 3600 * 1000 - ((i * 37) % 600) * 1000);

    const isPaused = pausedIndices.has(i);
    const pauseReason = isPaused ? pausedIndices.get(i)! : null;
    const pausedAt = isPaused ? new Date(dialogCreatedAt.getTime() + 1800000) : null;

    const dialog = await prisma.dialog.create({
      data: {
        organizationId,
        agentId: assignedAgent.id,
        clientPhone,
        clientName,
        externalChatId: `${clientPhone}@s.whatsapp.net`,
        isPaused,
        pauseReason,
        pausedAt,
        createdAt: dialogCreatedAt,
        updatedAt: new Date(dialogCreatedAt.getTime() + 3600000),
        lastMessageAt: new Date(dialogCreatedAt.getTime() + 3600000),
      },
    });

    // 2 to 12 messages in each dialog
    const numMessages = 2 + ((i * 3) % 11);
    let msgTime = new Date(dialogCreatedAt.getTime() + 60000);

    for (let m = 0; m < numMessages; m++) {
      msgTime = new Date(msgTime.getTime() + (60000 + (m * 45000)));

      if (m % 2 === 0) {
        // CLIENT inbound
        const text = clientQuestions[(i + m) % clientQuestions.length];
        await prisma.message.create({
          data: {
            dialogId: dialog.id,
            direction: 'INBOUND',
            senderType: 'CLIENT',
            content: text,
            tokensUsed: 0,
            status: 'SENT',
            createdAt: msgTime,
          },
        });
      } else {
        // Outbound: mostly AGENT, sometimes OPERATOR
        const isOperator = (i % 5 === 0 && m >= 3);
        const isFailed = (i * 13 + m) % 33 === 0; // ~3% FAILED

        if (isOperator) {
          const text = operatorMessages[(i + m) % operatorMessages.length];
          await prisma.message.create({
            data: {
              dialogId: dialog.id,
              direction: 'OUTBOUND',
              senderType: 'OPERATOR',
              content: text,
              tokensUsed: 0,
              status: isFailed ? 'FAILED' : 'SENT',
              createdAt: msgTime,
            },
          });
        } else {
          const text = agentAnswers[(i + m) % agentAnswers.length];
          const tokensUsed = 80 + ((i * 73 + m * 29) % 821); // 80 - 900
          await prisma.message.create({
            data: {
              dialogId: dialog.id,
              direction: 'OUTBOUND',
              senderType: 'AGENT',
              content: text,
              tokensUsed,
              status: isFailed ? 'FAILED' : 'SENT',
              createdAt: msgTime,
            },
          });
        }
      }
    }

    // Function calls for ~60% of dialogs, ensuring both demo agents have function calls
    const hasFunctionCall = (i === 1 || i === 2) || (Math.random() < 0.6);
    if (hasFunctionCall) {
      const fnName = Math.random() < 0.5 ? 'save_unqualified_lead' : 'save_user_data';
      const rand = Math.random();
      let fnStatus = 'OK';
      let fnResult = JSON.stringify({ ok: true });
      if (rand >= 0.85 && rand < 0.95) {
        fnStatus = 'ERROR';
        fnResult = 'Ошибка вебхука: таймаут соединения';
      } else if (rand >= 0.95) {
        fnStatus = 'INVALID_ARGS';
        fnResult = 'Ошибка аргументов: отсутствует обязательное поле';
      }

      await prisma.functionCall.create({
        data: {
          dialogId: dialog.id,
          name: fnName,
          arguments: fnName === 'save_user_data' ? { name: clientName, phone: clientPhone } : { reason: 'Бюджет ниже минимального' },
          result: fnResult,
          status: fnStatus,
          durationMs: 150 + Math.floor(Math.random() * 400),
          createdAt: new Date(dialogCreatedAt.getTime() + 120000),
        },
      });
    }
  }

  console.log('✅ Генерация демо-данных успешно завершена!');
}

main()
  .catch((e) => {
    console.error('Ошибка при генерации демо-данных:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
