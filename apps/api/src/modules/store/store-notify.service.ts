import { Injectable, Logger } from '@nestjs/common';
import { StoreOrder, StoreCourier } from '@prisma/client';
import { STORE_TIMEZONE } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { WhatsAppBridgeService } from '../whatsapp/whatsapp-bridge.service';

export type StoreNotice = 'PLACED' | 'ACCEPTED' | 'READY_PICKUP' | 'OUT_FOR_DELIVERY' | 'ARRIVED' | 'DELIVERED' | 'CANCELLED';

const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
const clock = (date: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: STORE_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);

/**
 * Avisos do pedido da conveniência no WhatsApp do cliente. Nunca derruba o pedido:
 * sem WhatsApp conectado o aviso fica registrado como não enviado e o cliente acompanha pelo app.
 */
@Injectable()
export class StoreNotifyService {
  private readonly logger = new Logger(StoreNotifyService.name);

  constructor(
    private prisma: PrismaService,
    private bridge: WhatsAppBridgeService,
  ) {}

  private link(order: StoreOrder) {
    return `${(process.env.FRONTEND_URL || 'https://studio85poa.com.br').replace(/\/+$/, '')}/loja/pedidos/${order.id}`;
  }

  message(kind: StoreNotice, order: StoreOrder & { courier?: StoreCourier | null }, extra?: string): string {
    const first = order.customerName.split(' ')[0];
    const base = order.acceptedAt ?? order.placedAt ?? order.createdAt;
    const eta = `${clock(new Date(base.getTime() + order.etaMinMinutes * 60_000))} e ${clock(new Date(base.getTime() + order.etaMaxMinutes * 60_000))}`;
    switch (kind) {
      case 'PLACED':
        return [
          `Oi, ${first}! Recebemos seu pedido ${order.code} na Conveniência Studio 85 (${money(order.totalCents)}).`,
          order.fulfillment === 'DELIVERY' ? `Assim que a loja aceitar, a gente avisa por aqui.` : `Avisamos quando estiver pronto para retirar.`,
          `Acompanhe: ${this.link(order)}`,
        ].join('\n');
      case 'ACCEPTED':
        return order.fulfillment === 'DELIVERY'
          ? `Seu pedido ${order.code} foi aceito e está sendo separado. Previsão de chegada entre ${eta}.`
          : `Seu pedido ${order.code} foi aceito e está sendo separado. Avisamos quando estiver pronto para retirar.`;
      case 'READY_PICKUP':
        return `Seu pedido ${order.code} está pronto! Retire no balcão do Studio 85.${order.hasAgeRestricted ? ' Leve um documento com foto (bebida alcoólica).' : ''}`;
      case 'OUT_FOR_DELIVERY':
        return [
          `Seu pedido ${order.code} saiu para entrega${order.courier ? ` com ${order.courier.name.split(' ')[0]}` : ''}!`,
          `Código de entrega: *${order.deliveryCode}*. Passe o código só pessoalmente, na hora de receber.`,
          order.hasAgeRestricted ? 'Tenha um documento com foto em mãos: o pedido tem bebida alcoólica.' : null,
          `Acompanhe no mapa: ${this.link(order)}`,
        ]
          .filter(Boolean)
          .join('\n');
      case 'ARRIVED':
        return `O entregador chegou com o pedido ${order.code}. Lembre do código de entrega: *${order.deliveryCode}*.`;
      case 'DELIVERED':
        return `Pedido ${order.code} entregue. Obrigado, ${first}! Conta pra gente como foi: ${this.link(order)}`;
      case 'CANCELLED':
        return `Seu pedido ${order.code} foi cancelado${order.cancelReason ? `: ${order.cancelReason}` : '.'}${extra ? `\n${extra}` : ''}`;
    }
  }

  /** Envia em segundo plano (a resposta da tela não espera o WhatsApp) */
  notify(kind: StoreNotice, orderId: string, extra?: string) {
    this.send(kind, orderId, extra).catch((error) => this.logger.warn(`Aviso ${kind} do pedido ${orderId} falhou: ${(error as Error).message}`));
  }

  private async send(kind: StoreNotice, orderId: string, extra?: string) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id: orderId }, include: { courier: true } });
    if (!order) return;
    const body = this.message(kind, order, extra);
    const phone = this.bridge.normalizePhone(order.customerPhone);
    const base = { templateKey: `STORE_${kind}`.slice(0, 40), body, phone: phone || order.customerPhone || '-' };
    if (!phone) return this.log({ ...base, status: 'SKIPPED', error: 'Cliente sem celular válido.' });
    if (!this.bridge.enabled || !this.bridge.configured) return this.log({ ...base, status: 'SKIPPED', error: 'WhatsApp desligado no servidor.' });
    try {
      const sent = await this.bridge.sendText(phone, body);
      await this.log({ ...base, status: 'SENT', externalId: sent.id });
    } catch (error) {
      await this.log({ ...base, status: 'FAILED', error: (error as Error).message });
    }
  }

  private async log(data: { templateKey: string; body: string; phone: string; status: 'SENT' | 'FAILED' | 'SKIPPED'; externalId?: string | null; error?: string }) {
    await this.prisma.whatsAppMessage.create({
      data: { templateKey: data.templateKey, body: data.body, phone: data.phone, status: data.status, externalId: data.externalId ?? null, error: data.error?.slice(0, 500) ?? null },
    });
  }
}
