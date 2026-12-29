import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { encryptSensitiveData } from '../src/common/utils/crypto.util';
import { PagarmeClient, PagarmeCharge, PagarmeError, PagarmeOrder } from '../src/modules/pagarme/pagarme.client';
import { PagarmeRecipientService } from '../src/modules/pagarme/pagarme-recipient.service';
import { PagarmePaymentsService } from '../src/modules/pagarme/pagarme-payments.service';
import { PagarmeWebhookService } from '../src/modules/pagarme/pagarme-webhook.service';
import { PagarmeSubscriptionsService } from '../src/modules/pagarme/pagarme-subscriptions.service';
import { normalizeOnlineFees } from '@autowash/shared';
import { pagarmeConfig } from '../src/modules/pagarme/pagarme.config';
import { buildSplit, paymentShares } from '../src/modules/pagarme/split-builder';

/** Pagar.me de mentira: guarda o que foi enviado e responde como a API v5 */
class FakePagarme {
  orders: Record<string, unknown>[] = [];
  remote = new Map<string, PagarmeOrder>();
  cancels: { id: string; amount?: number }[] = [];
  getOrderCalls = 0;
  nextCardStatus: 'paid' | 'failed' = 'paid';

  async createOrder(body: Record<string, unknown>): Promise<PagarmeOrder> {
    this.orders.push(body);
    const n = this.orders.length;
    const payment = (body.payments as Record<string, unknown>[])[0];
    const isPix = payment.payment_method === 'pix';
    const amount = ((body.items as { amount: number }[])[0]).amount;
    const charge: PagarmeCharge = {
      id: `ch_test_${n}`,
      status: isPix ? 'pending' : this.nextCardStatus,
      amount,
      paid_amount: !isPix && this.nextCardStatus === 'paid' ? amount : 0,
      paid_at: !isPix && this.nextCardStatus === 'paid' ? new Date().toISOString() : undefined,
      last_transaction: isPix
        ? { qr_code: `00020126pix-de-teste-${n}`, expires_at: new Date(Date.now() + 1800_000).toISOString() }
        : { card: { brand: 'Visa', last_four_digits: '4242' }, acquirer_message: this.nextCardStatus === 'failed' ? 'Transação recusada' : undefined },
    };
    const order: PagarmeOrder = { id: `or_test_${n}`, status: charge.status, amount, metadata: body.metadata as Record<string, string>, charges: [charge] };
    this.remote.set(order.id, order);
    return order;
  }
  async getOrder(id: string) {
    this.getOrderCalls++;
    return this.remote.get(id)!;
  }
  async getCharge(id: string) {
    for (const o of this.remote.values()) if (o.charges?.[0].id === id) return { ...o.charges[0], order: { id: o.id, metadata: o.metadata } };
    throw new Error('charge não existe');
  }
  async cancelCharge(id: string, amount?: number) {
    this.cancels.push({ id, amount });
    const charge = await this.getCharge(id);
    const canceled = (charge.canceled_amount ?? 0) + (amount ?? charge.amount);
    const updated = { ...charge, canceled_amount: canceled, status: canceled >= charge.amount ? 'canceled' : 'paid' };
    const order = this.remote.get(charge.order!.id)!;
    order.charges = [updated];
    return updated;
  }
  /** Simula o cliente pagando o Pix */
  pay(orderId: string) {
    const order = this.remote.get(orderId)!;
    const charge = order.charges![0];
    order.status = 'paid';
    order.charges = [{ ...charge, status: 'paid', paid_amount: charge.amount, paid_at: new Date().toISOString() }];
  }
}

describe('Pagar.me: split, cobrança, estorno e webhook', () => {
  let prisma: PrismaService;
  let payments: PagarmePaymentsService;
  let webhooks: PagarmeWebhookService;
  let feeRates: jest.SpyInstance;
  let ownerEnabled: jest.SpyInstance;
  const fake = new FakePagarme();
  const created = { appointments: [] as string[], recipient: '' };
  let userId: string;
  const env = { ...process.env };

  const newAppointment = async (code: string) => {
    const a = await prisma.appointment.create({
      data: {
        readableCode: code,
        userId,
        customerName: 'Cliente Teste Pagar.me',
        customerPhone: '51988888888',
        vehicleLabel: 'Honda Civic',
        vehiclePlate: 'TST1A23',
        vehicleSize: 'MEDIUM',
        startsAt: new Date(Date.now() + 86_400_000),
        endsAt: new Date(Date.now() + 86_400_000 + 3_600_000),
        totalPriceCents: 7000,
        priceSnapshotJson: '{}',
        status: 'CONFIRMED',
      },
    });
    created.appointments.push(a.id);
    return a;
  };

  beforeAll(async () => {
    Object.assign(process.env, {
      PAGARME_SECRET_KEY: 'sk_test_fake',
      PAGARME_PUBLIC_KEY: 'pk_test_fake',
      PAGARME_PLATFORM_RECIPIENT_ID: 're_platform_test',
      PAGARME_PLATFORM_FEE_PERCENT: '10',
      PAGARME_SOURCE_TAG: 'studio85',
      PAGARME_WEBHOOK_USER: '',
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PrismaService,
        PagarmeRecipientService,
        PagarmePaymentsService,
        PagarmeSubscriptionsService,
        PagarmeWebhookService,
        { provide: PagarmeClient, useValue: fake },
      ],
    }).compile();
    prisma = module.get(PrismaService);
    payments = module.get(PagarmePaymentsService);
    webhooks = module.get(PagarmeWebhookService);
    // Taxas fixas no teste (sem taxa): não dependem do que outro teste grava nas configurações
    feeRates = jest.spyOn(payments, 'feeRates').mockResolvedValue(normalizeOnlineFees());

    // Cliente com CPF, celular e e-mail (exigidos para pagar online)
    const user = await prisma.user.create({
      data: {
        name: 'Cliente Teste Pagar.me',
        email: `pagarme.${Date.now()}@studio85.test`,
        phone: '51988888888',
        cpfEncrypted: encryptSensitiveData('52998224725'),
        passwordHash: 'x',
        status: 'ACTIVE',
      },
    });
    userId = user.id;
    const recipient = await prisma.paymentRecipient.create({
      data: {
        type: 'individual', name: 'Lava Jato Teste', email: 'dono@studio85.test', documentEncrypted: encryptSensitiveData('52998224725'),
        documentLast4: '4725', phone: '51988888888', birthOrFoundingDate: '1990-01-01', incomeCents: 500000, professionalOccupation: 'Empresário',
        street: 'R. Amapá', streetNumber: '16', neighborhood: 'Cavalhada', city: 'Porto Alegre', state: 'RS', zipCode: '91740460',
        bankHolderName: 'Lava Jato Teste', bankCode: '260', branchNumber: '0001', accountEncrypted: encryptSensitiveData('12345678'),
        accountLast4: '5678', accountCheckDigit: '9', accountType: 'checking', pagarmeRecipientId: 're_washer_test', status: 'active',
        // O sistema usa o recebedor mais antigo: este passa na frente de qualquer outro do banco de dev
        createdAt: new Date('2000-01-01T00:00:00Z'),
      },
    });
    created.recipient = recipient.id;
    // Outros testes rodam em paralelo no mesmo banco: este usa sempre o próprio recebedor
    const recipients = module.get(PagarmeRecipientService);
    jest.spyOn(recipients, 'current').mockImplementation(() => prisma.paymentRecipient.findUnique({ where: { id: created.recipient } }));
    // A chave do dono fica no banco compartilhado: aqui é simulada para não afetar os outros testes
    ownerEnabled = jest.spyOn(recipients, 'ownerEnabled').mockResolvedValue(true);
  });

  afterAll(async () => {
    const orders = await prisma.order.findMany({ where: { appointmentId: { in: created.appointments } }, select: { id: true } });
    const pays = await prisma.payment.findMany({ where: { orderId: { in: orders.map((o) => o.id) } }, select: { id: true } });
    await prisma.financialEntry.deleteMany({ where: { paymentId: { in: pays.map((p) => p.id) } } });
    await prisma.refund.deleteMany({ where: { paymentId: { in: pays.map((p) => p.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: pays.map((p) => p.id) } } });
    await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
    await prisma.appointment.deleteMany({ where: { id: { in: created.appointments } } });
    await prisma.paymentRecipient.deleteMany({ where: { id: created.recipient } });
    await prisma.pagarmeWebhookEvent.deleteMany({ where: { eventId: { startsWith: 'hook_test_' } } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    process.env = env;
  });

  it('1. Split: lava-jato paga taxas e responde por tudo; plataforma com comissão limpa; soma 100', () => {
    const rules = buildSplit('re_w', 're_p', 10);
    expect(rules.reduce((acc, r) => acc + r.amount, 0)).toBe(100);
    expect(rules[0]).toMatchObject({ recipient_id: 're_w', amount: 90, options: { liable: true, charge_processing_fee: true, charge_remainder_fee: true } });
    expect(rules[1]).toMatchObject({ recipient_id: 're_p', amount: 10, options: { liable: false, charge_processing_fee: false, charge_remainder_fee: false } });
    expect(buildSplit('re_w', 're_p', 0)).toEqual([expect.objectContaining({ recipient_id: 're_w', amount: 100 })]);
    expect(() => buildSplit('re_w', 're_p', 101)).toThrow();
  });

  it('2. Pix: pedido com split, metadata de origem e QR; pedir de novo reaproveita o mesmo Pix', async () => {
    const a = await newAppointment(`TST-PIX-${Date.now() % 100000}`);
    const pix = await payments.createPix(userId, a.id);
    const body = fake.orders.at(-1)! as { metadata: Record<string, string>; payments: { pix: { expires_in: number }; split: unknown[] }[] };
    expect(body.metadata).toMatchObject({ source: 'studio85', appointment_id: a.id, payment_id: pix.id });
    expect(body.payments[0].pix.expires_in).toBe(1800);
    expect(body.payments[0].split).toEqual(buildSplit('re_washer_test', 're_platform_test', 10));
    expect(pix.status).toBe('PENDING');
    expect(pix.pix?.qrCodeImage).toMatch(/^data:image\/png;base64,/);

    const again = await payments.createPix(userId, a.id);
    expect(again.id).toBe(pix.id);
    expect(fake.orders.filter((o) => (o.metadata as Record<string, string>).appointment_id === a.id)).toHaveLength(1);
  });

  it('3. Cartão: só o token chega; aprovado vira pago e entra no caixa', async () => {
    const a = await newAppointment(`TST-CARD-${Date.now() % 100000}`);
    fake.nextCardStatus = 'paid';
    const paid = await payments.createCard(userId, a.id, { cardToken: 'token_abc123', installments: 1 });
    const body = fake.orders.at(-1)! as { payments: { credit_card: Record<string, unknown>; split: unknown[] }[] };
    expect(body.payments[0].credit_card).toEqual({ installments: 1, statement_descriptor: 'STUDIO85', card_token: 'token_abc123' });
    expect(body.payments[0].split).toHaveLength(2);
    expect(paid).toMatchObject({ status: 'PAID', card: { brand: 'Visa', last4: '4242' } });
    const entries = await prisma.financialEntry.findMany({ where: { paymentId: paid.id } });
    expect(entries.map((e) => [e.entryType, e.amountCents])).toEqual([['SALE', 7000]]);
  });

  it('4. Estorno parcial: chama o Pagar.me com o valor e registra a devolução no caixa', async () => {
    const pay = await prisma.payment.findFirstOrThrow({ where: { provider: 'PAGARME', status: 'PAID', order: { appointmentId: { in: created.appointments } } } });
    const result = await payments.refund(pay.id, { amountCents: 2000 }, userId);
    expect(fake.cancels.at(-1)).toEqual({ id: pay.providerTransactionId, amount: 2000 });
    expect(result.payment).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedCents: 2000 });
    const refundEntry = await prisma.financialEntry.findFirst({ where: { paymentId: pay.id, entryType: 'REFUND' } });
    expect(refundEntry?.amountCents).toBe(-2000);
  });

  it('5. Webhook: ignora outro sistema com 200, reconsulta a API e não processa duas vezes', async () => {
    const foreign = await webhooks.receive({ id: 'hook_test_foreign', type: 'order.paid', data: { id: 'or_de_outro_sistema', metadata: { source: 'auroraprompts' } } });
    expect(foreign.status).toBe('ignored');
    expect(await prisma.pagarmeWebhookEvent.count({ where: { eventId: 'hook_test_foreign' } })).toBe(0);

    const pending = await prisma.payment.findFirstOrThrow({ where: { provider: 'PAGARME', method: 'PIX', status: 'PENDING', order: { appointmentId: { in: created.appointments } } } });
    fake.pay(pending.externalOrderId!);
    const calls = fake.getOrderCalls;
    // Payload mente ("status: failed"): o sistema confia só na reconsulta à API
    const event = { id: 'hook_test_paid', type: 'order.paid', data: { id: pending.externalOrderId!, status: 'failed', metadata: { source: 'studio85' } } };
    expect((await webhooks.receive(event)).status).toBe('stored');
    const stored = await prisma.pagarmeWebhookEvent.findUniqueOrThrow({ where: { eventId: 'hook_test_paid' } });
    await webhooks.process(stored.id);
    expect(fake.getOrderCalls).toBeGreaterThan(calls);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('PAID');
    expect((await webhooks.receive(event)).status).toBe('duplicate');
    expect(await prisma.financialEntry.count({ where: { paymentId: pending.id, entryType: 'SALE' } })).toBe(1);
  });

  it('6. Webhook: Basic Auth só é exigido quando configurado', () => {
    process.env.PAGARME_WEBHOOK_USER = '';
    expect(() => webhooks.assertAuthorized(undefined)).not.toThrow();
    process.env.PAGARME_WEBHOOK_USER = 'pagarme';
    process.env.PAGARME_WEBHOOK_PASS = 'segredo-forte';
    expect(() => webhooks.assertAuthorized(undefined)).toThrow(UnauthorizedException);
    expect(() => webhooks.assertAuthorized(`Basic ${Buffer.from('pagarme:errada').toString('base64')}`)).toThrow(UnauthorizedException);
    expect(() => webhooks.assertAuthorized(`Basic ${Buffer.from('pagarme:segredo-forte').toString('base64')}`)).not.toThrow();
    process.env.PAGARME_WEBHOOK_USER = '';
  });

  it('7. Conferência automática: Pix pago sem webhook entra no caixa; consultado há pouco espera a vez', async () => {
    const a = await newAppointment(`TST-SYNC-${Date.now() % 100000}`);
    const pix = await payments.createPix(userId, a.id);
    const pay = await prisma.payment.findUniqueOrThrow({ where: { id: pix.id } });
    fake.pay(pay.externalOrderId!);

    // Acabou de ser consultado: ainda não entra na rodada
    await payments.reconcilePending();
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: pix.id } })).status).toBe('PENDING');

    await prisma.payment.update({ where: { id: pix.id }, data: { lastSyncedAt: new Date(Date.now() - 10 * 60 * 1000) } });
    await payments.reconcilePending();
    const after = await prisma.payment.findUniqueOrThrow({ where: { id: pix.id } });
    expect(after.status).toBe('PAID');
    const entries = await prisma.financialEntry.findMany({ where: { paymentId: pix.id } });
    expect(entries.map((e) => [e.entryType, e.amountCents])).toEqual([['SALE', 7000]]);
  });

  it('8. Modo temporário: sem recebedor do lava-jato, só abre com a opção ligada e tudo fica com a plataforma', async () => {
    await prisma.paymentRecipient.update({ where: { id: created.recipient }, data: { status: 'affiliation' } });
    try {
      process.env.PAGARME_FALLBACK_TO_PLATFORM = '';
      expect((await payments.onlineConfig()).enabled).toBe(false);

      process.env.PAGARME_FALLBACK_TO_PLATFORM = 'true';
      expect((await payments.onlineConfig()).enabled).toBe(true);
      const a = await newAppointment(`TST-PLAT-${Date.now() % 100000}`);
      const pix = await payments.createPix(userId, a.id);
      const body = fake.orders.at(-1)! as { payments: Record<string, unknown>[] };
      expect(body.payments[0]).not.toHaveProperty('split');
      const pay = await prisma.payment.findUniqueOrThrow({ where: { id: pix.id } });
      expect(pay).toMatchObject({ platformFeePercent: 100, platformFeeCents: 7000, recipientCents: 0 });
    } finally {
      process.env.PAGARME_FALLBACK_TO_PLATFORM = '';
      await prisma.paymentRecipient.update({ where: { id: created.recipient }, data: { status: 'active' } });
    }
  });

  it('9. Taxa do cartão por conta do cliente, em item separado; Pix sem taxa; parcelas limitadas', async () => {
    const rates = normalizeOnlineFees({ cardPercentBp: [389, 418, 450], maxInstallments: 2 });
    feeRates.mockResolvedValue(rates);
    try {
      const config = await payments.onlineConfig();
      expect(config).toMatchObject({ maxInstallments: 2, fees: { pixPercentBp: 0, cardPercentBp: [389, 418, 450] } });

      const a = await newAppointment(`TST-FEE-${Date.now() % 100000}`);
      const pix = await payments.createPix(userId, a.id);
      const pixBody = fake.orders.at(-1)! as { items: { amount: number; description: string }[] };
      expect(pixBody.items.map((i) => i.amount)).toEqual([7000]);
      expect(pix).toMatchObject({ amountCents: 7000, customerFeeCents: 0, installments: 1 });

      // Pediu 3x, o dono aceita até 2x: cobra em 2x com a taxa de 2x
      const b = await newAppointment(`TST-FEE2-${Date.now() % 100000}`);
      fake.nextCardStatus = 'paid';
      const card = await payments.createCard(userId, b.id, { cardToken: 'token_fee', installments: 3 });
      const cardBody = fake.orders.at(-1)! as { items: { amount: number; description: string }[]; payments: { credit_card: { installments: number } }[] };
      expect(cardBody.payments[0].credit_card.installments).toBe(2);
      expect(cardBody.items[1].description).toBe('Taxa do cartão');
      expect(card).toMatchObject({ status: 'PAID', installments: 2, amountCents: Math.ceil(7000 / (1 - 0.0418)) });
    } finally {
      feeRates.mockResolvedValue(normalizeOnlineFees());
    }
  });

  it('10. Pagamento no app desligado pelo dono: o app não oferece e não cobra; ligado de novo, volta', async () => {
    ownerEnabled.mockResolvedValue(false);
    try {
      expect(await payments.onlineConfig()).toMatchObject({ enabled: false, publicKey: null });
      const a = await newAppointment(`TST-OFF-${Date.now() % 100000}`);
      const before = fake.orders.length;
      await expect(payments.createPix(userId, a.id)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(fake.orders.length).toBe(before);
    } finally {
      ownerEnabled.mockResolvedValue(true);
    }
    expect((await payments.onlineConfig()).enabled).toBe(true);
  });

  it('11. Taxas do cartão vêm do servidor: só as parcelas listadas; valor estranho corta a lista; Pix sempre sem taxa', () => {
    const original = process.env.PAGARME_FEE_CARD_PERCENTS;
    try {
      process.env.PAGARME_FEE_CARD_PERCENTS = '3.89, 4.18';
      expect(pagarmeConfig.feeRates).toMatchObject({ pixPercentBp: 0, pixFixedCents: 0, cardFixedCents: 0, cardPercentBp: [389, 418], maxInstallments: 2 });
      process.env.PAGARME_FEE_CARD_PERCENTS = '3.89,abc,5';
      expect(pagarmeConfig.feeRates).toMatchObject({ cardPercentBp: [389], maxInstallments: 1 });
      process.env.PAGARME_FEE_CARD_PERCENTS = '';
      expect(pagarmeConfig.feeRates).toMatchObject({ cardPercentBp: [0], maxInstallments: 1 });
    } finally {
      process.env.PAGARME_FEE_CARD_PERCENTS = original;
    }
  });

  it('12. Divisão no painel do dono: comissão combinada (também no modo temporário), taxa do Pix por conta da estética', () => {
    const rates = { commissionPercent: 5, storeCommissionPercent: 0, pixCostPercent: 1.19 };
    const base = { refundedCents: 0, customerFeeCents: 0 };
    // Pix de R$ 150 com divisão: 5% da plataforma, 1,19% do Pagar.me (R$ 1,79, igual ao cobrado na conta)
    expect(paymentShares({ ...base, method: 'PIX', amountCents: 15000, platformFeePercent: 5 }, rates)).toEqual({
      netCents: 15000, commissionPercent: 5, commissionCents: 750, customerFeeCents: 0, pixFeeCents: 179, chargebackCents: 0, washerCents: 14071, onPlatformAccount: false,
    });
    // Modo temporário (gravado com 100%): a comissão continua 5% e o resto é repassado
    expect(paymentShares({ ...base, method: 'PIX', amountCents: 10000, platformFeePercent: 100 }, rates)).toMatchObject({
      commissionPercent: 5, commissionCents: 500, pixFeeCents: 119, washerCents: 9381, onPlatformAccount: true,
    });
    // Cartão: a taxa do cartão é do cliente; a comissão incide sobre o valor pago
    expect(paymentShares({ ...base, method: 'CREDIT_CARD', amountCents: 10405, customerFeeCents: 405, platformFeePercent: 5 }, rates)).toMatchObject({
      commissionCents: 520, customerFeeCents: 405, pixFeeCents: 0, washerCents: 9480,
    });
    // Chargeback: o valor contestado sai da parte da estética (não entra no repasse)
    expect(paymentShares({ ...base, status: 'DISPUTED', method: 'CREDIT_CARD', amountCents: 10000, platformFeePercent: 100 }, rates)).toMatchObject({
      chargebackCents: 10000, commissionCents: 500, washerCents: -500, onPlatformAccount: true,
    });
    // Pix devolvido inteiro: sem comissão, mas a taxa do Pix não volta
    expect(paymentShares({ ...base, method: 'PIX', amountCents: 10000, refundedCents: 10000, platformFeePercent: 5 }, rates)).toMatchObject({
      netCents: 0, commissionCents: 0, pixFeeCents: 119, washerCents: -119,
    });
    // Conveniência no modo temporário: sem comissão; o repasse é o valor menos a taxa do Pix
    expect(paymentShares({ ...base, method: 'PIX', amountCents: 300, platformFeePercent: 100, store: true }, rates)).toMatchObject({
      commissionPercent: 0, commissionCents: 0, pixFeeCents: 4, washerCents: 296, onPlatformAccount: true,
    });
    // Conveniência com divisão: vale o gravado (0% hoje; um pagamento antigo com 5% continua mostrando os 5% que o Pagar.me separou)
    expect(paymentShares({ ...base, method: 'PIX', amountCents: 10000, platformFeePercent: 0, store: true }, rates)).toMatchObject({ commissionCents: 0, washerCents: 9881 });
    expect(paymentShares({ ...base, method: 'PIX', amountCents: 10000, platformFeePercent: 5, store: true }, rates)).toMatchObject({ commissionCents: 500 });
  });

  it('12b. Conveniência sem comissão: com divisão vai 100% para a estética; no modo temporário cai na conta da plataforma', async () => {
    const target = async (code: string) => {
      const a = await newAppointment(code);
      const order = await prisma.order.create({ data: { appointmentId: a.id, userId, subtotalCents: 5000, totalCents: 5000 } });
      return {
        orderId: order.id,
        payerId: userId,
        user: { name: 'Cliente Teste Pagar.me', email: 'cliente@studio85.test', cpf: '52998224725', phone: '51988888888' },
        itemCode: code,
        itemDescription: `Conveniência ${code}`,
        metadata: { store_order_code: code },
        store: true,
      };
    };
    const split = await payments.pixFor(await target(`TST-LOJ-${Date.now() % 100000}`), 5000);
    const body = fake.orders.at(-1)! as { payments: { split?: { recipient_id: string; amount: number }[] }[] };
    expect(body.payments[0].split).toEqual([expect.objectContaining({ recipient_id: 're_washer_test', amount: 100 })]);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: split.id } })).toMatchObject({ platformFeePercent: 0, platformFeeCents: 0, recipientCents: 5000 });

    await prisma.paymentRecipient.update({ where: { id: created.recipient }, data: { status: 'affiliation' } });
    try {
      process.env.PAGARME_FALLBACK_TO_PLATFORM = 'true';
      const fallback = await payments.pixFor(await target(`TST-LOJT-${Date.now() % 100000}`), 5000);
      expect((fake.orders.at(-1)! as { payments: Record<string, unknown>[] }).payments[0]).not.toHaveProperty('split');
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: fallback.id } })).toMatchObject({ platformFeePercent: 100 });
    } finally {
      process.env.PAGARME_FALLBACK_TO_PLATFORM = '';
      await prisma.paymentRecipient.update({ where: { id: created.recipient }, data: { status: 'active' } });
    }
  });

  it('13. Resumo e lista do dono: só pagamentos do Studio 85, com a área e a comissão real', async () => {
    const summary = await payments.summary();
    expect(summary.rates).toMatchObject({ commissionPercent: 10, storeCommissionPercent: 0, pixCostPercent: 1.19 });
    expect(summary.areas.wash.count + summary.areas.store.count).toBeGreaterThan(0);
    const rows = await payments.list();
    const ours = rows.filter((r) => r.appointment?.customerName === 'Cliente Teste Pagar.me');
    expect(ours.length).toBeGreaterThan(0);
    expect(ours.every((r) => r.area === 'WASH')).toBe(true);
    // O Pix do modo temporário mostra a comissão combinada, não os 100% gravados
    const fallback = ours.find((r) => r.onPlatformAccount);
    expect(fallback?.platformFeePercent).toBe(10);
  });

  it('14. Cartão: com um em andamento no mesmo pedido, espera; 5 recusados na hora, bloqueia', async () => {
    const a = await newAppointment(`TST-LIM-${Date.now() % 100000}`);
    fake.nextCardStatus = 'failed';
    const first = await payments.createCard(userId, a.id, { cardToken: 'token_recusado', installments: 1 });
    expect(first.status).toBe('FAILED');
    const pay = await prisma.payment.findUniqueOrThrow({ where: { id: first.id } });

    // Cartão ainda sem resposta no mesmo pedido: não cobra de novo
    await prisma.payment.update({ where: { id: pay.id }, data: { status: 'PENDING' } });
    await expect(payments.assertCardAttempts(userId, pay.orderId)).rejects.toBeInstanceOf(ConflictException);
    await prisma.payment.update({ where: { id: pay.id }, data: { status: 'FAILED' } });

    for (let i = 0; i < 4; i++) await payments.createCard(userId, a.id, { cardToken: `token_recusado_${i}`, installments: 1 });
    const before = fake.orders.length;
    await expect(payments.createCard(userId, a.id, { cardToken: 'token_mais_um', installments: 1 })).rejects.toBeInstanceOf(BadRequestException);
    expect(fake.orders.length).toBe(before);
    // Não fica bloqueando os outros testes deste usuário
    await prisma.payment.updateMany({ where: { orderId: pay.orderId, status: 'FAILED' }, data: { createdAt: new Date(Date.now() - 2 * 3_600_000) } });
    fake.nextCardStatus = 'paid';
  });

  it('14b. Cartão: vários envios ao mesmo tempo no mesmo pedido cobram uma vez só', async () => {
    const a = await newAppointment(`TST-RAJ-${Date.now() % 100000}`);
    fake.nextCardStatus = 'paid';
    // O Pagar.me demora a responder: os envios chegam enquanto o primeiro ainda está em andamento
    const slow = jest.spyOn(fake, 'createOrder').mockImplementation(async function (this: FakePagarme, body) {
      await new Promise((r) => setTimeout(r, 300));
      return FakePagarme.prototype.createOrder.call(this, body);
    });
    try {
      const before = fake.orders.length;
      const results = await Promise.allSettled(
        [1, 2, 3, 4].map((i) => payments.createCard(userId, a.id, { cardToken: `token_rajada_${i}`, installments: 1 })),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof ConflictException)).toBe(true);
      expect(fake.orders.length - before).toBe(1);
    } finally {
      slow.mockRestore();
    }
  });

  it('15. Webhook: pedido que não existe mais no Pagar.me (404) não fica tentando de novo', async () => {
    const getOrder = jest.spyOn(fake, 'getOrder').mockRejectedValue(new PagarmeError('Not found', 404));
    const timers = jest.spyOn(global, 'setTimeout');
    try {
      const event = { id: 'hook_test_gone', type: 'order.paid', data: { id: 'or_que_sumiu', metadata: { source: 'studio85' } } };
      expect((await webhooks.receive(event)).status).toBe('stored');
      const stored = await prisma.pagarmeWebhookEvent.findUniqueOrThrow({ where: { eventId: 'hook_test_gone' } });
      await webhooks.process(stored.id);
      const after = await prisma.pagarmeWebhookEvent.findUniqueOrThrow({ where: { id: stored.id } });
      expect(after.processedAt).toBeNull();
      expect(after.error).toBeTruthy();
      // Sem tentativa sobrando: a varredura de 5 em 5 minutos também não pega de novo
      expect(after.attempts).toBe(5);
      expect(timers.mock.calls.filter(([, delay]) => Number(delay) >= 30_000)).toHaveLength(0);
    } finally {
      timers.mockRestore();
      getOrder.mockRestore();
    }
  });

  it('16. Webhook: o mesmo aviso chegando duas vezes ao mesmo tempo é gravado uma vez só', async () => {
    const event = { id: 'hook_test_twice', type: 'order.updated', data: { id: 'or_test_1', metadata: { source: 'studio85' } } };
    const results = await Promise.all([webhooks.receive(event), webhooks.receive(event)]);
    expect(results.map((r) => r.status).sort()).toEqual(['duplicate', 'stored']);
    expect(await prisma.pagarmeWebhookEvent.count({ where: { eventId: 'hook_test_twice' } })).toBe(1);
  });
});
