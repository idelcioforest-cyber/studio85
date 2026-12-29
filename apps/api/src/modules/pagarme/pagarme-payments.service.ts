import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Payment, PaymentStatus, Prisma } from '@prisma/client';
import * as QRCode from 'qrcode';
import { CardPaymentInput, FeeCharge, OnlineFeeRates, RefundPaymentInput, cardCharge, pixCharge } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSensitiveData } from '../../common/utils/crypto.util';
import { addDays, toZonedDateString, zonedTimeToUtc } from '../../common/utils/timezone.util';
import { PagarmeCharge, PagarmeClient, PagarmeError, PagarmeOrder } from './pagarme.client';
import { pagarmeConfig } from './pagarme.config';
import { PagarmeRecipientService } from './pagarme-recipient.service';
import { ON_PLATFORM_ACCOUNT_PERCENT, ShareRates, buildSplit, paymentShares, platformShareCents } from './split-builder';

const PIX_EXPIRES_IN_SECONDS = 1800;
const SYNC_MIN_INTERVAL_MS = 5000;
// Conferência automática: pedidos de até 1 dia, cada um no máximo a cada 2 minutos
const RECONCILE_WINDOW_MS = 86_400_000;
const RECONCILE_MIN_AGE_MS = 2 * 60 * 1000;
const RECONCILE_BATCH = 20;
const TIME_ZONE = 'America/Sao_Paulo';
// Atendimentos que ainda podem ser pagos online
const PAYABLE_STATUSES = ['CONFIRMED', 'CHECK_IN', 'IN_PROGRESS', 'READY'];
// Status em que o dinheiro entrou (mesmo que depois estornado ou contestado)
const SETTLED: PaymentStatus[] = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED'];

const ADMIN_ROW_INCLUDE = {
  order: { include: { appointment: true, storeOrder: { select: { code: true, customerName: true, fulfillment: true } } } },
} satisfies Prisma.PaymentInclude;
type AdminPaymentRow = Prisma.PaymentGetPayload<{ include: typeof ADMIN_ROW_INCLUDE }>;

/** Quem paga e o que está sendo pago numa cobrança online (agendamento ou pedido da conveniência) */
export interface OnlineChargeTarget {
  orderId: string;
  /** Conta do app que está pagando (freio de tentativas com cartão) */
  payerId: string;
  user: { name: string; email: string; cpf: string; phone: string };
  itemCode: string;
  itemDescription: string;
  metadata: Record<string, string>;
  /** Venda da conveniência: tem a comissão dela (hoje nenhuma), não a da lavagem */
  store?: boolean;
}

/** Pagamento mudou de situação (pago, expirado, estornado...): outros módulos reagem (ex.: a conveniência) */
export type PaymentChangeListener = (payment: Payment, storeOrderId: string | null) => Promise<void>;

/**
 * Pagamento online (Pix e cartão) com split no Pagar.me. Opcional: quem não paga online paga na loja.
 * O status sempre vem da API (resposta da criação, consulta ou webhook reconsultado), nunca do navegador.
 */
@Injectable()
export class PagarmePaymentsService {
  private readonly logger = new Logger(PagarmePaymentsService.name);
  private readonly listeners: PaymentChangeListener[] = [];

  constructor(
    private prisma: PrismaService,
    private client: PagarmeClient,
    private recipients: PagarmeRecipientService,
  ) {}

  /** Pedido como está no Pagar.me agora (usado pela conferência da conveniência) */
  fetchRemoteOrder(externalOrderId: string) {
    return this.client.getOrder(externalOrderId);
  }

  onPaymentChange(listener: PaymentChangeListener) {
    this.listeners.push(listener);
  }

  /** O site só mostra "Pagar agora" com Pagar.me configurado e o recebedor do lava-jato liberado */
  async onlineConfig() {
    const enabled = await this.recipients.isActive();
    const { maxInstallments, ...fees } = await this.feeRates();
    return {
      enabled,
      publicKey: enabled ? pagarmeConfig.publicKey : null,
      maxInstallments,
      // Taxas repassadas ao cliente: o app mostra o total de cada opção antes de pagar
      fees,
    };
  }

  /** Taxas do cartão (da plataforma) com o limite de parcelas escolhido pelo dono */
  async feeRates(): Promise<OnlineFeeRates> {
    const settings = await this.prisma.businessSettings.findFirst({ select: { maxInstallments: true } });
    const rates = pagarmeConfig.feeRates;
    return { ...rates, maxInstallments: Math.min(settings?.maxInstallments ?? 1, rates.maxInstallments) };
  }

  async createPix(userId: string, appointmentId: string) {
    const { appointment, user, order } = await this.loadPayable(userId, appointmentId);

    const reusable = await this.prisma.payment.findFirst({
      where: {
        orderId: order.id,
        provider: 'PAGARME',
        method: 'PIX',
        status: 'PENDING',
        expiresAt: { gt: new Date(Date.now() + 60_000) },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (reusable) return this.view(reusable);

    const charge = pixCharge(appointment.totalPriceCents, await this.feeRates());
    return this.createOnline(userId, appointment, user, order, 'PIX', charge, 1, (split) => ({
      payment_method: 'pix',
      pix: { expires_in: PIX_EXPIRES_IN_SECONDS },
      ...(split ? { split } : {}),
    }));
  }

  async createCard(userId: string, appointmentId: string, input: CardPaymentInput) {
    const { appointment, user, order } = await this.loadPayable(userId, appointmentId);
    const rates = await this.feeRates();
    const installments = Math.min(input.installments, rates.maxInstallments);
    const charge = cardCharge(appointment.totalPriceCents, installments, rates);
    return this.createOnline(userId, appointment, user, order, 'CREDIT_CARD', charge, installments, (split) => ({
      payment_method: 'credit_card',
      credit_card: { installments, statement_descriptor: 'STUDIO85', card_token: input.cardToken },
      ...(split ? { split } : {}),
    }));
  }

  /**
   * Freio para cartão: muitas recusas seguidas da mesma conta parecem teste de cartão roubado (risco de bloqueio
   * da conta do Pagar.me), e dois envios ao mesmo tempo poderiam cobrar duas vezes.
   */
  async assertCardAttempts(userId: string, orderId: string, db: Prisma.TransactionClient = this.prisma) {
    const recent = (minutes: number) => ({ gt: new Date(Date.now() - minutes * 60_000) });
    const mine = { OR: [{ order: { userId } }, { order: { appointment: { userId } } }, { order: { storeOrder: { userId } } }] };
    const card = { provider: 'PAGARME' as const, method: 'CREDIT_CARD' as const };
    const [failed, runningMine, runningHere] = await Promise.all([
      db.payment.count({ where: { ...card, ...mine, status: 'FAILED', createdAt: recent(60) } }),
      db.payment.count({ where: { ...card, ...mine, status: 'PENDING', createdAt: recent(2) } }),
      db.payment.count({ where: { ...card, orderId, status: 'PENDING', createdAt: recent(2) } }),
    ]);
    if (runningHere > 0) throw new ConflictException('Já tem um pagamento com cartão em andamento. Aguarde a resposta.');
    // Os cartões ainda sem resposta contam junto: uma rajada ao mesmo tempo não passa do limite
    if (failed + runningMine >= 5) throw new BadRequestException('Muitas tentativas com cartão na última hora. Pague com Pix, na loja ou tente mais tarde.');
  }

  /** Consulta do cliente (polling do Pix): reconsulta a API no máximo a cada 5 s enquanto estiver pendente */
  async getForClient(userId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, provider: 'PAGARME', order: { appointment: { userId } } },
    });
    if (!payment) throw new NotFoundException('Pagamento não encontrado.');

    if (
      payment.status === 'PENDING' &&
      payment.externalOrderId &&
      (!payment.lastSyncedAt || Date.now() - payment.lastSyncedAt.getTime() > SYNC_MIN_INTERVAL_MS)
    ) {
      try {
        const updated = await this.applyOrder(await this.client.getOrder(payment.externalOrderId));
        if (updated) return this.view(updated);
      } catch (error) {
        this.logger.warn(`Consulta do pedido ${payment.externalOrderId} falhou: ${(error as Error).message}`);
      }
    }
    return this.view(payment);
  }

  /**
   * Rede de segurança do webhook: reconsulta no Pagar.me os pagamentos ainda em aberto
   * (Pix gerado, cartão em análise). Se um aviso se perder, o pagamento entra no caixa mesmo assim.
   */
  async reconcilePending(): Promise<number> {
    if (!pagarmeConfig.apiReady) return 0;
    const now = Date.now();
    const pending = await this.prisma.payment.findMany({
      where: {
        provider: 'PAGARME',
        status: { in: ['PENDING', 'AUTHORIZED'] },
        externalOrderId: { not: null },
        createdAt: { gt: new Date(now - RECONCILE_WINDOW_MS) },
        OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(now - RECONCILE_MIN_AGE_MS) } }],
      },
      orderBy: { createdAt: 'asc' },
      take: RECONCILE_BATCH,
      select: { externalOrderId: true },
    });
    for (const { externalOrderId } of pending) {
      try {
        await this.applyOrder(await this.client.getOrder(externalOrderId!));
      } catch (error) {
        this.logger.warn(`Conferência do pedido ${externalOrderId} falhou: ${(error as Error).message}`);
      }
    }
    return pending.length;
  }

  /** Aplica o pedido reconsultado na API ao pagamento local (criação, consulta e webhook) */
  async applyOrder(order: PagarmeOrder): Promise<Payment | null> {
    const charge = order.charges?.[0];
    const payment = await this.prisma.payment.findFirst({
      where: {
        provider: 'PAGARME',
        OR: [{ externalOrderId: order.id }, ...(order.metadata?.payment_id ? [{ id: order.metadata.payment_id }] : [])],
      },
    });
    if (!payment || !charge) return payment;
    return this.applyCharge({ ...charge, order: { id: order.id, metadata: order.metadata } }, payment.id);
  }

  /** Aplica a cobrança reconsultada: status, estornos e lançamentos no caixa, numa transação com trava */
  async applyCharge(charge: PagarmeCharge, knownPaymentId?: string): Promise<Payment | null> {
    const located =
      knownPaymentId ??
      (
        await this.prisma.payment.findFirst({
          where: {
            provider: 'PAGARME',
            OR: [{ providerTransactionId: charge.id }, ...(charge.order?.id ? [{ externalOrderId: charge.order.id }] : [])],
          },
          select: { id: true },
        })
      )?.id;
    if (!located) return null;

    let changed = false;
    let storeOrderId: string | null = null;
    const result = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM payments WHERE id = ${located} FOR UPDATE`;
        const payment = await tx.payment.findUniqueOrThrow({ where: { id: located }, include: { order: { include: { appointment: true, storeOrder: true } } } });
        const next = this.mapCharge(charge, payment);
        storeOrderId = payment.order.storeOrderId;
        const tx0 = charge.last_transaction;

        const becamePaid = !SETTLED.includes(payment.status) && SETTLED.includes(next.status);
        const refundDelta = next.refundedCents - payment.refundedCents;
        changed = next.status !== payment.status || next.refundedCents !== payment.refundedCents;
        const origin =
          payment.order.appointment?.readableCode ??
          (payment.order.storeOrder ? `Conveniência ${payment.order.storeOrder.code}` : payment.order.subscriptionId ? 'Assinatura' : 'Online');
        const label = `${origin} · Pagar.me ${payment.method === 'PIX' ? 'Pix' : 'cartão'}`;

        const updated = await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: next.status,
            providerTransactionId: charge.id,
            refundedCents: next.refundedCents,
            paidAt: becamePaid ? (charge.paid_at ? new Date(charge.paid_at) : new Date()) : payment.paidAt,
            failureReason: next.failureReason,
            cardBrand: tx0?.card?.brand ?? payment.cardBrand,
            cardLast4: tx0?.card?.last_four_digits ?? payment.cardLast4,
            lastSyncedAt: new Date(),
            rawResponseJson: JSON.stringify(charge).slice(0, 60_000),
          },
        });

        if (becamePaid) {
          await tx.financialEntry.create({
            data: { paymentId: payment.id, entryType: 'SALE', amountCents: payment.amountCents, description: label.slice(0, 255) },
          });
        }
        if (refundDelta > 0) {
          await tx.financialEntry.create({
            data: { paymentId: payment.id, entryType: 'REFUND', amountCents: -refundDelta, description: `Estorno · ${label}`.slice(0, 255) },
          });
        }
        if (becamePaid || refundDelta > 0) {
          const orderStatus =
            next.status === 'REFUNDED' ? 'REFUNDED' : next.status === 'PARTIALLY_REFUNDED' ? 'PARTIALLY_REFUNDED' : 'PAID';
          await tx.order.update({ where: { id: payment.orderId }, data: { status: orderStatus } });
        }
        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    if (changed) {
      for (const listener of this.listeners) {
        await listener(result, storeOrderId).catch((error) =>
          this.logger.error(`Falha ao avisar a mudança do pagamento ${result.id}: ${(error as Error).message}`),
        );
      }
    }
    return result;
  }

  /** Estorno total ou parcial pelo admin. O Pagar.me desfaz o split proporcionalmente. */
  async refund(paymentId: string, input: RefundPaymentInput, adminUserId: string | null) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.provider !== 'PAGARME') throw new NotFoundException('Pagamento online não encontrado.');
    if (!['PAID', 'PARTIALLY_REFUNDED'].includes(payment.status) || !payment.providerTransactionId) {
      throw new BadRequestException('Só dá para estornar pagamentos online já pagos.');
    }
    const remaining = payment.amountCents - payment.refundedCents;
    const amount = input.amountCents ?? remaining;
    if (amount > remaining) throw new BadRequestException(`O máximo para estornar é ${formatBRL(remaining)}.`);

    let charge: PagarmeCharge;
    try {
      charge = await this.client.cancelCharge(payment.providerTransactionId, amount === remaining && !input.amountCents ? undefined : amount);
    } catch (error) {
      throw new BadRequestException(error instanceof PagarmeError ? `Pagar.me recusou o estorno: ${error.message}` : 'Falha ao estornar.');
    }

    await this.prisma.refund.create({
      data: {
        paymentId: payment.id,
        amountCents: amount,
        reason: (input.reason || 'Estorno pelo admin').slice(0, 255),
        providerRefundId: charge.id,
        status: 'PROCESSED',
        approvedById: adminUserId,
      },
    });
    await this.applyCharge(charge, payment.id);
    // Relido com o pedido: a linha mostra a área e a comissão certas (a conveniência não tem comissão)
    const updated = await this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id }, include: ADMIN_ROW_INCLUDE });
    return { success: true, message: `Estorno de ${formatBRL(amount)} enviado ao Pagar.me.`, payment: this.adminRow(updated) };
  }

  async list(from?: string, to?: string) {
    const range = this.range(from, to);
    const payments = await this.prisma.payment.findMany({
      where: { provider: 'PAGARME', createdAt: { gte: range.start, lt: range.end } },
      include: ADMIN_ROW_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return payments.map((p) => this.adminRow(p));
  }

  /**
   * Resumo do dono: só os pagamentos do Studio 85 (lavagem e conveniência), gravados aqui. A conta do Pagar.me
   * é compartilhada com outros sistemas, que nunca entram nestas contas.
   */
  async summary(from?: string, to?: string) {
    const range = this.range(from, to);
    const [payments, fees, washer] = await Promise.all([
      this.prisma.payment.findMany({
        where: { provider: 'PAGARME', createdAt: { gte: range.start, lt: range.end } },
        select: {
          status: true,
          method: true,
          amountCents: true,
          refundedCents: true,
          platformFeePercent: true,
          customerFeeCents: true,
          order: { select: { storeOrderId: true } },
        },
      }),
      this.feeRates(),
      this.recipients.activeWasher(),
    ]);
    const rates = this.shareRates();
    const area = () => ({ count: 0, netCents: 0, washerCents: 0 });
    const areas = { wash: area(), store: area() };
    const totals = { soldCents: 0, refundedCents: 0, platformCents: 0, customerFeesCents: 0, pixFeesCents: 0, chargebacksCents: 0, washerCents: 0 };
    const platformAccount = { count: 0, netCents: 0, toTransferCents: 0 };
    const pending = { count: 0, cents: 0 };
    const chargebacks = { count: 0, cents: 0 };
    for (const p of payments) {
      if (p.status === 'PENDING') {
        pending.count++;
        pending.cents += p.amountCents;
      }
      if (!SETTLED.includes(p.status)) continue;
      const share = paymentShares({ ...p, store: Boolean(p.order.storeOrderId) }, rates);
      totals.soldCents += p.amountCents;
      totals.refundedCents += p.refundedCents;
      // Estorno desfaz a divisão na proporção: a comissão incide só sobre o que ficou
      totals.platformCents += share.commissionCents;
      totals.customerFeesCents += share.customerFeeCents;
      totals.pixFeesCents += share.pixFeeCents;
      totals.chargebacksCents += share.chargebackCents;
      totals.washerCents += share.washerCents;
      const target = p.order.storeOrderId ? areas.store : areas.wash;
      target.count++;
      target.netCents += share.netCents;
      target.washerCents += share.washerCents;
      if (share.onPlatformAccount) {
        platformAccount.count++;
        platformAccount.netCents += share.netCents;
        platformAccount.toTransferCents += share.washerCents;
      }
      if (p.status === 'DISPUTED') {
        chargebacks.count++;
        chargebacks.cents += p.amountCents;
      }
    }
    return {
      from: range.from,
      to: range.to,
      ...totals,
      netCents: totals.soldCents - totals.refundedCents,
      areas,
      // Modo temporário: o que caiu na conta da plataforma e a parte da estética automotiva a repassar
      platformAccount,
      pending,
      chargebacks,
      rates: {
        commissionPercent: rates.commissionPercent,
        storeCommissionPercent: rates.storeCommissionPercent,
        pixCostPercent: rates.pixCostPercent,
        cardPercents: fees.cardPercentBp.map((bp) => bp / 100),
        maxInstallments: fees.maxInstallments,
        // Pagamentos novos caem na conta da plataforma (sem recebedor liberado e com o modo temporário ligado)
        onPlatformAccountNow: !washer && pagarmeConfig.fallbackToPlatform,
      },
    };
  }

  private shareRates(): ShareRates {
    return pagarmeConfig.shareRates;
  }

  async view(p: Payment) {
    return {
      id: p.id,
      status: p.status,
      method: p.method,
      amountCents: p.amountCents,
      customerFeeCents: p.customerFeeCents,
      installments: p.installments,
      refundedCents: p.refundedCents,
      paidAt: p.paidAt,
      failureReason: p.failureReason,
      card: p.cardLast4 ? { brand: p.cardBrand, last4: p.cardLast4 } : null,
      pix:
        p.method === 'PIX' && p.status === 'PENDING' && p.pixQrCode
          ? {
              qrCode: p.pixQrCode,
              qrCodeImage: await QRCode.toDataURL(p.pixQrCode, { margin: 1, width: 300, errorCorrectionLevel: 'M' }),
              expiresAt: p.expiresAt,
            }
          : null,
    };
  }

  private adminRow(p: AdminPaymentRow) {
    const order = p.order;
    const appointment = order.appointment ?? null;
    const shares = paymentShares({ ...p, store: Boolean(order.storeOrderId) }, this.shareRates());
    const share = SETTLED.includes(p.status) ? shares : null;
    return {
      id: p.id,
      status: p.status,
      method: p.method,
      amountCents: p.amountCents,
      refundedCents: p.refundedCents,
      platformFeePercent: shares.commissionPercent,
      customerFeeCents: p.customerFeeCents,
      installments: p.installments,
      platformCents: share?.commissionCents ?? 0,
      pixFeeCents: share?.pixFeeCents ?? 0,
      washerCents: share?.washerCents ?? 0,
      // Caiu na conta da plataforma (modo temporário): a parte da estética automotiva é repassada
      onPlatformAccount: p.platformFeePercent === ON_PLATFORM_ACCOUNT_PERCENT,
      paidAt: p.paidAt,
      createdAt: p.createdAt,
      failureReason: p.failureReason,
      card: p.cardLast4 ? { brand: p.cardBrand, last4: p.cardLast4 } : null,
      chargeId: p.providerTransactionId,
      area: order.storeOrderId ? 'STORE' : 'WASH',
      // Mensalidade de assinatura não tem agendamento
      isSubscription: Boolean(order.subscriptionId),
      appointment: appointment
        ? {
            code: appointment.readableCode,
            customerName: appointment.customerName,
            vehicleLabel: appointment.vehicleLabel,
            vehiclePlate: appointment.vehiclePlate,
            startsAt: appointment.startsAt,
          }
        : null,
      storeOrder: order?.storeOrder
        ? { code: order.storeOrder.code, customerName: order.storeOrder.customerName, fulfillment: order.storeOrder.fulfillment }
        : null,
    };
  }

  private async loadPayable(userId: string, appointmentId: string) {
    if (!(await this.recipients.isActive())) {
      throw new ServiceUnavailableException('O pagamento online está indisponível no momento. Você pode pagar na loja.');
    }
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, userId },
      include: { services: true, order: { include: { payments: true } }, user: true },
    });
    if (!appointment) throw new NotFoundException('Agendamento não encontrado.');
    if (!PAYABLE_STATUSES.includes(appointment.status)) throw new BadRequestException('Este agendamento não pode mais ser pago.');
    if (appointment.totalPriceCents <= 0) throw new BadRequestException('Este agendamento não tem valor a pagar.');
    if (appointment.order?.payments.some((p) => ['PAID', 'PARTIALLY_REFUNDED'].includes(p.status))) {
      throw new ConflictException('Este agendamento já está pago.');
    }

    const user = appointment.user!;
    const phone = (user.phone || appointment.customerPhone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    if (!user.email || !user.cpfEncrypted || phone.length < 10) {
      throw new BadRequestException('Complete seu cadastro (CPF e celular) para pagar online.');
    }

    const order =
      appointment.order ??
      (await this.prisma.order
        .create({
          data: {
            appointmentId: appointment.id,
            userId,
            subtotalCents: appointment.totalPriceCents - appointment.telebuscaFeeCents,
            telebuscaFeeCents: appointment.telebuscaFeeCents,
            totalCents: appointment.totalPriceCents,
          },
          include: { payments: true },
        })
        .catch(async (error) => {
          // Dois envios ao mesmo tempo no primeiro pagamento: o outro já criou o pedido, usa o mesmo
          if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
          return this.prisma.order.findUniqueOrThrow({ where: { appointmentId: appointment.id }, include: { payments: true } });
        }));

    return {
      appointment,
      order,
      user: { name: user.name, email: user.email, cpf: decryptSensitiveData(user.cpfEncrypted), phone },
    };
  }

  private async createOnline(
    payerId: string,
    appointment: Awaited<ReturnType<PagarmePaymentsService['loadPayable']>>['appointment'],
    user: { name: string; email: string; cpf: string; phone: string },
    order: { id: string },
    method: 'PIX' | 'CREDIT_CARD',
    price: FeeCharge,
    installments: number,
    paymentFor: (split: ReturnType<typeof buildSplit> | undefined) => Record<string, unknown>,
  ) {
    const services = appointment.services.map((s) => s.serviceNameSnapshot).join(' + ');
    return this.chargeOrder(
      {
        orderId: order.id,
        payerId,
        user,
        itemCode: appointment.readableCode,
        itemDescription: `${services} · ${appointment.vehicleLabel}`,
        metadata: { appointment_id: appointment.id, booking_code: appointment.readableCode },
      },
      method,
      price,
      installments,
      paymentFor,
    );
  }

  /** Pix do pedido (reaproveita o QR ainda válido) */
  async pixFor(target: OnlineChargeTarget, baseCents: number) {
    const reusable = await this.prisma.payment.findFirst({
      where: { orderId: target.orderId, provider: 'PAGARME', method: 'PIX', status: 'PENDING', expiresAt: { gt: new Date(Date.now() + 60_000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (reusable) return this.view(reusable);
    const charge = pixCharge(baseCents, await this.feeRates());
    return this.chargeOrder(target, 'PIX', charge, 1, (split) => ({
      payment_method: 'pix',
      pix: { expires_in: PIX_EXPIRES_IN_SECONDS },
      ...(split ? { split } : {}),
    }));
  }

  async cardFor(target: OnlineChargeTarget, baseCents: number, input: CardPaymentInput) {
    const rates = await this.feeRates();
    const installments = Math.min(input.installments, rates.maxInstallments);
    const charge = cardCharge(baseCents, installments, rates);
    return this.chargeOrder(target, 'CREDIT_CARD', charge, installments, (split) => ({
      payment_method: 'credit_card',
      credit_card: { installments, statement_descriptor: 'STUDIO85', card_token: input.cardToken },
      ...(split ? { split } : {}),
    }));
  }

  /** Cria o pagamento local e o pedido no Pagar.me, com split (ou tudo para a plataforma no modo temporário) */
  async chargeOrder(
    target: OnlineChargeTarget,
    method: 'PIX' | 'CREDIT_CARD',
    price: FeeCharge,
    installments: number,
    paymentFor: (split: ReturnType<typeof buildSplit> | undefined) => Record<string, unknown>,
  ) {
    const user = target.user;
    const washer = await this.recipients.activeWasher();
    // Modo temporário sem recebedor do lava-jato: o valor todo fica na conta da plataforma, sem divisão
    const agreedPercent = target.store ? pagarmeConfig.storeFeePercent : this.recipients.feePercentFor(washer);
    const feePercent = washer ? agreedPercent : ON_PLATFORM_ACCOUNT_PERCENT;
    const split = washer ? buildSplit(washer.pagarmeRecipientId!, pagarmeConfig.platformRecipientId, feePercent) : undefined;
    const amount = price.totalCents;
    const platformCents = platformShareCents(amount, feePercent);

    const data = {
      orderId: target.orderId,
      provider: 'PAGARME' as const,
      method,
      amountCents: amount,
      status: 'PENDING' as const,
      platformFeePercent: feePercent,
      platformFeeCents: platformCents,
      recipientCents: amount - platformCents,
      customerFeeCents: price.feeCents,
      installments,
    };
    // Cartão: confere o freio e já grava o pagamento em andamento sob a trava da conta, para que envios ao
    // mesmo tempo (duas abas, um script) entrem um de cada vez e vejam o anterior
    const payment =
      method === 'CREDIT_CARD'
        ? await this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${target.payerId} FOR UPDATE`;
            await this.assertCardAttempts(target.payerId, target.orderId, tx);
            return tx.payment.create({ data });
          })
        : await this.prisma.payment.create({ data });

    const body = {
      code: payment.id,
      customer: {
        name: user.name,
        email: user.email,
        type: 'individual',
        document: user.cpf,
        document_type: 'CPF',
        phones: { mobile_phone: { country_code: '55', area_code: user.phone.slice(0, 2), number: user.phone.slice(2) } },
      },
      items: [
        { amount: price.baseCents, description: target.itemDescription.slice(0, 250), quantity: 1, code: target.itemCode },
        // Taxa do cartão, paga pelo cliente
        ...(price.feeCents > 0 ? [{ amount: price.feeCents, description: 'Taxa do cartão', quantity: 1, code: 'TAXA' }] : []),
      ],
      metadata: {
        ...target.metadata,
        source: pagarmeConfig.sourceTag,
        payment_id: payment.id,
      },
      payments: [paymentFor(split)],
    };

    let remote: PagarmeOrder;
    try {
      remote = await this.client.createOrder(body);
    } catch (error) {
      const message = error instanceof PagarmeError ? error.message : 'Falha ao falar com o Pagar.me.';
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureReason: message.slice(0, 255) } });
      throw new BadRequestException(method === 'PIX' ? 'Não foi possível gerar o Pix agora. Tente de novo.' : `Pagamento não aprovado: ${message}`);
    }

    const charge = remote.charges?.[0];
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        externalOrderId: remote.id,
        providerTransactionId: charge?.id ?? null,
        pixQrCode: charge?.last_transaction?.qr_code ?? null,
        expiresAt: charge?.last_transaction?.expires_at ? new Date(charge.last_transaction.expires_at) : null,
      },
    });
    const updated = (await this.applyOrder(remote)) ?? payment;
    return this.view(updated);
  }

  private mapCharge(charge: PagarmeCharge, payment: Payment): { status: PaymentStatus; refundedCents: number; failureReason: string | null } {
    const refunded = Math.min(charge.canceled_amount ?? 0, payment.amountCents);
    const wasSettled = SETTLED.includes(payment.status) || (charge.paid_amount ?? 0) > 0;
    const refundState = (): PaymentStatus => (refunded >= payment.amountCents ? 'REFUNDED' : refunded > 0 ? 'PARTIALLY_REFUNDED' : 'PAID');
    const tx = charge.last_transaction;
    const reason = tx?.acquirer_message || tx?.gateway_response?.errors?.map((e) => e.message).filter(Boolean).join('; ') || null;

    switch (charge.status) {
      case 'paid':
      case 'overpaid':
      case 'underpaid':
        return { status: refundState(), refundedCents: refunded, failureReason: null };
      case 'chargedback':
        return { status: 'DISPUTED', refundedCents: refunded, failureReason: 'Chargeback (contestação do cliente)' };
      case 'failed':
        return { status: 'FAILED', refundedCents: 0, failureReason: reason || 'Pagamento não aprovado.' };
      case 'canceled':
        if (wasSettled) return { status: refunded > 0 ? refundState() : 'REFUNDED', refundedCents: refunded || payment.amountCents, failureReason: null };
        return { status: payment.method === 'PIX' ? 'EXPIRED' : 'FAILED', refundedCents: 0, failureReason: payment.method === 'PIX' ? 'Pix expirado' : reason };
      default:
        // Aviso atrasado (ex.: "processing" depois do "paid"): o que já foi pago não volta a ficar pendente
        if (SETTLED.includes(payment.status)) return { status: payment.status, refundedCents: Math.max(refunded, payment.refundedCents), failureReason: payment.failureReason };
        return { status: 'PENDING', refundedCents: refunded, failureReason: null };
    }
  }

  private range(from?: string, to?: string) {
    const today = toZonedDateString(new Date(), TIME_ZONE);
    const start = from || `${today.slice(0, 8)}01`;
    const end = to || today;
    return { from: start, to: end, start: zonedTimeToUtc(start, '00:00', TIME_ZONE), end: zonedTimeToUtc(addDays(end, 1), '00:00', TIME_ZONE) };
  }
}

function formatBRL(cents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
}
