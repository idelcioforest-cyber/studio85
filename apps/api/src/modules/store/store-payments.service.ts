import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CardPaymentInput } from '@autowash/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSensitiveData } from '../../common/utils/crypto.util';
import { PagarmePaymentsService, OnlineChargeTarget } from '../pagarme/pagarme-payments.service';
import { PagarmeRecipientService } from '../pagarme/pagarme-recipient.service';

const SYNC_MIN_INTERVAL_MS = 5000;

/**
 * Pagamento pelo app (Pix e cartão) dos pedidos da conveniência, pelo mesmo Pagar.me dos agendamentos.
 * O status sempre vem do Pagar.me (resposta, consulta ou webhook), nunca do navegador.
 */
@Injectable()
export class StorePaymentsService {
  private readonly logger = new Logger(StorePaymentsService.name);

  constructor(
    private prisma: PrismaService,
    private payments: PagarmePaymentsService,
    private recipients: PagarmeRecipientService,
  ) {}

  /** Pix e cartão pelo app só com o Pagar.me pronto (e o pagamento no app ligado em Configurações) */
  async onlineAvailable(): Promise<boolean> {
    return this.recipients.isActive();
  }

  /** Dados do cliente que o Pagar.me exige (e-mail, CPF e celular) */
  async payerOf(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, cpfEncrypted: true, phone: true } });
    const phone = (user?.phone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    if (!user?.email || !user.cpfEncrypted || phone.length < 10) return null;
    return { name: user.name, email: user.email, cpf: decryptSensitiveData(user.cpfEncrypted), phone };
  }

  private async target(userId: string, storeOrderId: string): Promise<{ target: OnlineChargeTarget; baseCents: number; method: string }> {
    if (!(await this.onlineAvailable())) {
      throw new ServiceUnavailableException('O pagamento pelo app está indisponível agora. Troque para pagar na entrega.');
    }
    const order = await this.prisma.storeOrder.findFirst({
      where: { id: storeOrderId, userId },
      include: { items: true, paymentOrder: { include: { payments: true } } },
    });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    if (order.status !== 'AWAITING_PAYMENT') throw new BadRequestException('Este pedido não está esperando pagamento.');
    if (order.paymentOrder?.payments.some((p) => ['PAID', 'PARTIALLY_REFUNDED'].includes(p.status))) {
      throw new ConflictException('Este pedido já está pago.');
    }
    const user = await this.payerOf(userId);
    if (!user) throw new BadRequestException('Complete seu cadastro (CPF e celular) para pagar pelo app.');

    const paymentOrder =
      order.paymentOrder ??
      (await this.prisma.order
        .create({
          data: {
            storeOrderId: order.id,
            userId,
            subtotalCents: order.subtotalCents - order.discountCents,
            discountCents: 0,
            totalCents: order.totalCents,
          },
        })
        .catch(async (error) => {
          // Dois envios ao mesmo tempo no primeiro pagamento: o outro já criou o pedido, usa o mesmo
          if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
          return this.prisma.order.findUniqueOrThrow({ where: { storeOrderId: order.id } });
        }));
    const units = order.items.reduce((sum, i) => sum + i.quantity, 0);
    return {
      method: order.paymentMethod,
      baseCents: order.totalCents,
      target: {
        orderId: paymentOrder.id,
        payerId: userId,
        user,
        itemCode: order.code,
        itemDescription: `Conveniência ${order.code} · ${units} ${units === 1 ? 'item' : 'itens'}${order.deliveryFeeCents ? ' + entrega' : ''}`,
        metadata: { store_order_id: order.id, store_order_code: order.code },
        store: true,
      },
    };
  }

  async pix(userId: string, storeOrderId: string) {
    const { target, baseCents, method } = await this.target(userId, storeOrderId);
    if (method !== 'PIX_ONLINE') throw new BadRequestException('Este pedido não é para pagar com Pix.');
    return this.payments.pixFor(target, baseCents);
  }

  async card(userId: string, storeOrderId: string, input: CardPaymentInput) {
    const { target, baseCents, method } = await this.target(userId, storeOrderId);
    if (method !== 'CARD_ONLINE') throw new BadRequestException('Este pedido não é para pagar com cartão.');
    return this.payments.cardFor(target, baseCents, input);
  }

  /** Consulta do cliente (o Pix é conferido no Pagar.me no máximo a cada 5 s enquanto pendente) */
  async status(userId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({ where: { id: paymentId, provider: 'PAGARME', order: { storeOrder: { userId } } } });
    if (!payment) throw new NotFoundException('Pagamento não encontrado.');
    if (
      payment.status === 'PENDING' &&
      payment.externalOrderId &&
      (!payment.lastSyncedAt || Date.now() - payment.lastSyncedAt.getTime() > SYNC_MIN_INTERVAL_MS)
    ) {
      try {
        const updated = await this.payments.applyOrder(await this.payments.fetchRemoteOrder(payment.externalOrderId));
        if (updated) return this.payments.view(updated);
      } catch (error) {
        this.logger.warn(`Consulta do pagamento ${payment.id} falhou: ${(error as Error).message}`);
      }
    }
    return this.payments.view(payment);
  }

  /** Último pagamento online do pedido (a tela do pedido mostra o Pix pendente ou a recusa do cartão) */
  async latestFor(storeOrderId: string) {
    const payment = await this.prisma.payment.findFirst({ where: { provider: 'PAGARME', order: { storeOrderId } }, orderBy: { createdAt: 'desc' } });
    return payment ? this.payments.view(payment) : null;
  }

  /** Estorno total do que foi pago pelo app (cancelamento do pedido) */
  async refundOrder(storeOrderId: string, reason: string, adminUserId: string | null): Promise<string | null> {
    // Todos os pagamentos pagos do pedido (ex.: Pix e cartão pagos os dois)
    const paid = await this.prisma.payment.findMany({
      where: { provider: 'PAGARME', status: { in: ['PAID', 'PARTIALLY_REFUNDED'] }, order: { storeOrderId } },
    });
    if (!paid.length) return null;
    const failed: string[] = [];
    for (const p of paid) {
      try {
        await this.payments.refund(p.id, { reason }, adminUserId);
      } catch (error) {
        failed.push(p.id);
        this.logger.error(`Estorno do pedido ${storeOrderId} (pagamento ${p.id}) falhou: ${(error as Error).message}`);
      }
    }
    if (failed.length) return 'Não foi possível estornar automaticamente: faça o estorno em Financeiro > Pagamentos online.';
    return paid.length > 1 ? 'Os valores pagos pelo app foram estornados.' : 'O valor pago pelo app foi estornado.';
  }

}
