import {
  parseRecipientsCsv,
  renderCampaignTemplate,
} from '../src/common/utils/csv-parser';
import { CampaignsService } from '../src/modules/campaigns/campaigns.service';
import { ConflictException, BadRequestException } from '@nestjs/common';

describe('Stage 15 - Campaigns', () => {
  describe('CSV Parser & Template Rendering', () => {
    it('should parse CSV with comma separator, quotes, BOM and Russian headers', () => {
      const csvWithBom =
        '\uFEFF"телефон","имя","city"\n"8 (999) 111-22-33","Иван Иванов","Москва"\n"79001234567","Петр","Казань"';

      const result = parseRecipientsCsv(csvWithBom);
      expect(result.recipients.length).toBe(2);
      expect(result.duplicates).toBe(0);
      expect(result.invalid.length).toBe(0);

      // Verify phone normalized: 89991112233 -> 79991112233
      expect(result.recipients[0].phone).toBe('79991112233');
      expect(result.recipients[0].name).toBe('Иван Иванов');
      expect(result.recipients[0].variables).toEqual({ city: 'Москва' });

      expect(result.recipients[1].phone).toBe('79001234567');
      expect(result.recipients[1].name).toBe('Петр');
      expect(result.recipients[1].variables).toEqual({ city: 'Казань' });
    });

    it('should parse CSV with semicolon separator and escaped quotes', () => {
      const csv = 'phone;name;discount\n89990001122;"ООО ""Вектор""";15\n89990003344;Анна;20';
      const result = parseRecipientsCsv(csv);

      expect(result.recipients.length).toBe(2);
      expect(result.recipients[0].phone).toBe('79990001122');
      expect(result.recipients[0].name).toBe('ООО "Вектор"');
      expect(result.recipients[0].variables).toEqual({ discount: '15' });
    });

    it('should detect in-file duplicates and collect invalid phone rows', () => {
      const csv =
        'phone,name\n' +
        '79991112233,User 1\n' +
        '89991112233,User 1 Dup\n' + // Duplicate after normalization
        'invalid_phone,Bad User\n' + // Invalid phone
        '79992223344,User 2';

      const result = parseRecipientsCsv(csv);
      expect(result.recipients.length).toBe(2);
      expect(result.duplicates).toBe(1);
      expect(result.invalid.length).toBe(1);
      expect(result.invalid[0]).toEqual({ row: 4, reason: 'Неверный номер' });
    });

    it('should throw 400 if variable column name is invalid', () => {
      const badHeaderCsv = 'phone,name,Invalid-Col!\n79991112233,Ivan,123';
      expect(() => parseRecipientsCsv(badHeaderCsv)).toThrow(BadRequestException);
    });

    it('should render template when all variables exist', () => {
      const template = 'Привет, {{name}}! Твой город: {{city}}. Звони на {{phone}}.';
      const recipient = {
        phone: '79991112233',
        name: 'Иван',
        variables: { city: 'Алматы' },
      };

      const res = renderCampaignTemplate(template, recipient);
      expect('text' in res).toBe(true);
      if ('text' in res) {
        expect(res.text).toBe('Привет, Иван! Твой город: Алматы. Звони на 79991112233.');
      }
    });

    it('should return error if a required variable is missing or empty', () => {
      const template = 'Здравствуйте, {{name}}! Ваш промокод: {{promo}}.';
      const recipientWithoutPromo = {
        phone: '79991112233',
        name: 'Иван',
        variables: {},
      };

      const res = renderCampaignTemplate(template, recipientWithoutPromo);
      expect('error' in res).toBe(true);
      if ('error' in res) {
        expect(res.error).toBe('Нет значения для {{promo}}');
      }
    });

    it('should return error if {{name}} is used but recipient has no name', () => {
      const template = 'Привет, {{name}}!';
      const recipientNoName = {
        phone: '79991112233',
        name: undefined,
        variables: {},
      };

      const res = renderCampaignTemplate(template, recipientNoName);
      expect('error' in res).toBe(true);
      if ('error' in res) {
        expect(res.error).toBe('Нет значения для {{name}}');
      }
    });
  });

  describe('CampaignsService: Status Transitions & Queue Processing', () => {
    let campaignsService: CampaignsService;
    let prismaMock: any;
    let whatsappMock: any;
    let orchestratorMock: any;

    beforeEach(() => {
      prismaMock = {
        campaign: {
          findMany: jest.fn(),
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          delete: jest.fn(),
        },
        campaignRecipient: {
          findMany: jest.fn(),
          groupBy: jest.fn().mockResolvedValue([]),
          count: jest.fn(),
          createMany: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
          deleteMany: jest.fn(),
        },
        dialog: {
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        message: {
          create: jest.fn(),
        },
        agent: {
          findFirst: jest.fn(),
        },
      };

      whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      };

      orchestratorMock = {
        scheduleNextFollowUp: jest.fn().mockResolvedValue(undefined),
      };

      campaignsService = new CampaignsService(
        prismaMock,
        { get: jest.fn() } as any,
        whatsappMock,
        orchestratorMock,
      );
    });

    it('should transition status from DRAFT to RUNNING on start', async () => {
      prismaMock.campaign.findFirst.mockResolvedValue({
        id: 'camp-1',
        organizationId: 'org-1',
        status: 'DRAFT',
      });
      prismaMock.campaignRecipient.count.mockResolvedValue(10);
      prismaMock.campaign.update.mockResolvedValue({ id: 'camp-1', status: 'RUNNING' });
      prismaMock.campaignRecipient.groupBy.mockResolvedValue([]);

      const res = await campaignsService.startCampaign('org-1', 'camp-1', {});
      expect(prismaMock.campaign.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'camp-1' },
          data: expect.objectContaining({
            status: 'RUNNING',
          }),
        }),
      );
    });

    it('should throw 400 on start if campaign has 0 recipients', async () => {
      prismaMock.campaign.findFirst.mockResolvedValue({
        id: 'camp-empty',
        organizationId: 'org-1',
        status: 'DRAFT',
      });
      prismaMock.campaignRecipient.count.mockResolvedValue(0);

      await expect(
        campaignsService.startCampaign('org-1', 'camp-empty', {}),
      ).rejects.toThrow(BadRequestException);
    });

    it('should pause RUNNING campaign and resume PAUSED campaign', async () => {
      // Pause
      prismaMock.campaign.findFirst.mockResolvedValue({
        id: 'camp-run',
        organizationId: 'org-1',
        status: 'RUNNING',
      });
      prismaMock.campaign.update.mockResolvedValue({ id: 'camp-run', status: 'PAUSED' });

      await campaignsService.pauseCampaign('org-1', 'camp-run');
      expect(prismaMock.campaign.update).toHaveBeenCalledWith({
        where: { id: 'camp-run' },
        data: { status: 'PAUSED' },
      });

      // Resume
      prismaMock.campaign.findFirst.mockResolvedValue({
        id: 'camp-paused',
        organizationId: 'org-1',
        status: 'PAUSED',
      });
      prismaMock.campaign.update.mockResolvedValue({ id: 'camp-paused', status: 'RUNNING' });

      await campaignsService.resumeCampaign('org-1', 'camp-paused');
      expect(prismaMock.campaign.update).toHaveBeenCalledWith({
        where: { id: 'camp-paused' },
        data: { status: 'RUNNING' },
      });
    });

    it('should mark all PENDING recipients as SKIPPED on cancel', async () => {
      prismaMock.campaign.findFirst.mockResolvedValue({
        id: 'camp-to-cancel',
        organizationId: 'org-1',
        status: 'RUNNING',
      });

      await campaignsService.cancelCampaign('org-1', 'camp-to-cancel');

      expect(prismaMock.campaign.update).toHaveBeenCalledWith({
        where: { id: 'camp-to-cancel' },
        data: { status: 'CANCELLED' },
      });

      expect(prismaMock.campaignRecipient.updateMany).toHaveBeenCalledWith({
        where: { campaignId: 'camp-to-cancel', status: 'PENDING' },
        data: { status: 'SKIPPED', error: 'Рассылка отменена' },
      });
    });

    it('should skip banned dialog with SKIPPED "Клиент заблокирован"', async () => {
      const campaign = {
        id: 'camp-banned-test',
        organizationId: 'org-1',
        agentId: 'agent-1',
        template: 'Привет, {{name}}!',
      };
      const recipient = {
        id: 'rec-banned',
        phone: '79991234567',
        name: 'Иван',
        variables: {},
      };

      prismaMock.dialog.findUnique.mockResolvedValue({
        id: 'dialog-banned',
        isBanned: true,
      });

      await campaignsService.sendToRecipient(campaign, recipient);

      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
      expect(prismaMock.campaignRecipient.update).toHaveBeenCalledWith({
        where: { id: 'rec-banned' },
        data: {
          status: 'SKIPPED',
          error: 'Клиент заблокирован',
          dialogId: 'dialog-banned',
        },
      });
    });

    it('should mark recipient FAILED if WhatsApp send fails', async () => {
      const campaign = {
        id: 'camp-fail-test',
        organizationId: 'org-1',
        agentId: 'agent-1',
        template: 'Привет!',
      };
      const recipient = {
        id: 'rec-fail',
        phone: '79991234567',
        name: null,
        variables: {},
      };

      prismaMock.dialog.findUnique.mockResolvedValue({
        id: 'dialog-ok',
        isBanned: false,
      });

      whatsappMock.sendMessage.mockRejectedValue(new Error('WhatsApp Disconnected'));

      await campaignsService.sendToRecipient(campaign, recipient);

      expect(prismaMock.campaignRecipient.update).toHaveBeenCalledWith({
        where: { id: 'rec-fail' },
        data: {
          status: 'FAILED',
          error: 'WhatsApp Disconnected',
          dialogId: 'dialog-ok',
        },
      });
    });

    it('should mark recipient SENT, save message with kind: campaign, and schedule follow-up', async () => {
      const campaign = {
        id: 'camp-sent-test',
        organizationId: 'org-1',
        agentId: 'agent-1',
        template: 'Привет, {{name}}!',
      };
      const recipient = {
        id: 'rec-sent',
        phone: '79991234567',
        name: 'Иван',
        variables: {},
      };

      prismaMock.dialog.findUnique.mockResolvedValue({
        id: 'dialog-ok',
        isBanned: false,
      });

      await campaignsService.sendToRecipient(campaign, recipient);

      expect(whatsappMock.sendMessage).toHaveBeenCalledWith('agent-1', '79991234567', 'Привет, Иван!');
      expect(prismaMock.message.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            kind: 'campaign',
            tokensUsed: 0,
            content: 'Привет, Иван!',
          }),
        }),
      );
      expect(prismaMock.campaignRecipient.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'rec-sent' },
          data: expect.objectContaining({
            status: 'SENT',
            dialogId: 'dialog-ok',
          }),
        }),
      );
      expect(orchestratorMock.scheduleNextFollowUp).toHaveBeenCalledWith('dialog-ok', 0);
    });
  });
});
