import type { AgentFunctionInput } from '@/lib/types';

export interface FunctionTemplateItem {
  id: string;
  title: string;
  description: string;
  data: AgentFunctionInput;
}

export const FUNCTION_TEMPLATES: FunctionTemplateItem[] = [
  {
    id: 'save_user_data',
    title: 'save_user_data',
    description:
      'Сохранить контакты квалифицированного ' +
      'клиента и передать менеджеру',
    data: {
      name: 'save_user_data',
      description:
        'Сохранить контакты квалифицированного ' +
        'клиента и передать менеджеру',
      isActive: true,
      parameters: [
        { name: 'name', type: 'string', description: 'Имя клиента', required: true },
        { name: 'phone', type: 'string', description: 'Телефон для связи', required: true },
        { name: 'budget', type: 'string', description: 'Бюджет проекта', required: false },
        { name: 'comment', type: 'string', description: 'Комментарий к заявке', required: false },
      ],
      responseMode: 'template',
      templateText:
        'Спасибо, {{name}}! Менеджер свяжется ' +
        'с вами по номеру {{phone}}.',
      afterAction: 'pause',
      saveToVariables: true,
      webhook: null,
    },
  },
  {
    id: 'save_unqualified_lead',
    title: 'save_unqualified_lead',
    description: 'Зафиксировать нецелевое обращение',
    data: {
      name: 'save_unqualified_lead',
      description: 'Зафиксировать нецелевое обращение',
      isActive: true,
      parameters: [
        {
          name: 'reason',
          type: 'string',
          description: 'Причина отказа',
          required: true,
        },
        { name: 'contact', type: 'string', description: 'Контакт клиента', required: false },
      ],
      responseMode: 'ai',
      templateText: null,
      afterAction: 'continue',
      saveToVariables: true,
      webhook: null,
    },
  },
];
