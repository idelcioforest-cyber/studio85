import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, StoreCashSession, StoreOrder, StorePaymentMethod } from '@prisma/client';
import {
  StoreCounterSaleInput,
  StoreRegisterCloseInput,
  StoreRegisterMovementInput,
  StoreRegisterOpenInput,
  STORE_TIMEZONE,
  canManage,
  effectiveStorePrice,
  storePaymentLabels,
} from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, toZonedDateString, zonedTimeToUtc } from '../../common/utils/timezone.util';
import { StoreCatalogService } from './store-catalog.service';
import { generateStoreOrderCode } from './store-code.util';

type Tx = Prisma.TransactionClient;
type Staff = { id: string; roles: string[] };

const OPEN_KEY = 'OPEN';
// Mesma configuração do pedido pelo app: lê o que já foi confirmado e espera a vez das outras vendas
const TX = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15_000 } as const;

const MOVEMENT_INCLUDE = { order: { include: { items: true } } } satisfies Prisma.StoreCashMovementInclude;
type Movement = Prisma.StoreCashMovementGetPayload<{ include: typeof MOVEMENT_INCLUDE }>;

const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
const isDuplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export const AUTO_CLOSE_NOTE = 'Fechado sozinho à meia-noite: ninguém fechou o caixa nem contou o dinheiro.';
const COUNTED_AFTER_NOTE = 'Fechado sozinho à meia-noite; o dinheiro foi contado logo depois.';

/** Meia-noite (no horário da loja) do fim do dia em que o caixa abriu: o caixa não passa disso */
export const registerMidnight = (openedAt: Date) =>
  zonedTimeToUtc(addDays(toZonedDateString(openedAt, STORE_TIMEZONE), 1), '00:00', STORE_TIMEZONE);

/**
 * Caixa da conveniência. A venda de balcão é um pedido já pago e entregue (entra no painel de vendas e
 * baixa o estoque como qualquer outro); o livro do caixa guarda o dinheiro que entrou e saiu até o fechamento.
 */
@Injectable()
export class StoreRegisterService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoreRegisterService.name);
  private sweeper: NodeJS.Timeout | null = null;

  constructor(
    private prisma: PrismaService,
    private catalog: StoreCatalogService,
  ) {}

  // Confere a cada minuto: caixa esquecido aberto fecha sozinho à meia-noite
  onModuleInit() {
    this.sweeper = setInterval(() => {
      this.closeOverdue().catch((error) => this.logger.warn(`Fechamento da meia-noite falhou: ${(error as Error).message}`));
    }, 60_000);
    this.sweeper.unref?.();
  }

  onModuleDestroy() {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  /**
   * Caixa que passou da meia-noite aberto fecha sozinho com a hora da meia-noite, sem contagem (o dinheiro
   * esperado fica guardado). Roda também antes de cada ação no caixa, para nada do dia seguinte cair nele.
   */
  async closeOverdue(now = new Date()): Promise<boolean> {
    const open = await this.prisma.storeCashSession.findUnique({ where: { openKey: OPEN_KEY }, select: { openedAt: true } });
    if (!open || registerMidnight(open.openedAt) > now) return false;
    return this.prisma.$transaction(async (tx) => {
      const session = await this.findOpenLocked(tx);
      if (!session) return false;
      const midnight = registerMidnight(session.openedAt);
      if (midnight > now) return false;
      await tx.storeCashSession.update({
        where: { id: session.id },
        data: {
          openKey: null,
          closedAt: midnight,
          closedById: null,
          expectedCents: await this.cashInDrawer(tx, session),
          countedCents: null,
          closeNote: AUTO_CLOSE_NOTE,
        },
      });
      return true;
    }, TX);
  }

  /** Caixa aberto agora (ou nenhum), com o que passou por ele. Os totais só vão para o dono. */
  async current(user: Staff) {
    await this.closeOverdue();
    const session = await this.prisma.storeCashSession.findUnique({ where: { openKey: OPEN_KEY } });
    return { session: session ? await this.report(session, canManage(user.roles)) : null };
  }

  async open(input: StoreRegisterOpenInput, user: Staff) {
    await this.closeOverdue();
    try {
      await this.prisma.storeCashSession.create({ data: { openKey: OPEN_KEY, openingCents: input.openingCents, openedById: user.id } });
    } catch (error) {
      if (isDuplicate(error)) throw new ConflictException('O caixa já está aberto.');
      throw error;
    }
    return { success: true, message: `Caixa aberto com ${money(input.openingCents)} de troco.` };
  }

  /** Reforço de troco ou retirada de dinheiro */
  async move(input: StoreRegisterMovementInput, user: Staff) {
    await this.closeOverdue();
    await this.prisma.$transaction(async (tx) => {
      const session = await this.lockOpen(tx);
      if (input.type === 'WITHDRAWAL' && input.amountCents > (await this.cashInDrawer(tx, session))) {
        throw new BadRequestException('Não há esse valor em dinheiro no caixa. Confira o que foi digitado.');
      }
      await tx.storeCashMovement.create({
        data: {
          sessionId: session.id,
          type: input.type,
          method: 'CASH',
          amountCents: input.type === 'SUPPLY' ? input.amountCents : -input.amountCents,
          reason: input.reason,
          userId: user.id,
        },
      });
    }, TX);
    return { success: true, message: input.type === 'SUPPLY' ? `Reforço de ${money(input.amountCents)} lançado.` : `Retirada de ${money(input.amountCents)} lançada.` };
  }

  /** Fecha com o dinheiro contado. O funcionário conta às cegas; a diferença aparece só para o dono. */
  async close(input: StoreRegisterCloseInput, user: Staff) {
    const closed = await this.prisma.$transaction(async (tx) => {
      const session = await this.findOpenLocked(tx);
      if (!session) {
        // Fechou sozinho à meia-noite enquanto a pessoa contava: a contagem vale para esse caixa
        const auto = await tx.storeCashSession.findFirst({
          where: { closedById: null, countedCents: null, closeNote: AUTO_CLOSE_NOTE, closedAt: { gte: new Date(Date.now() - 6 * 3_600_000) } },
          orderBy: { closedAt: 'desc' },
        });
        if (!auto) throw new ConflictException('O caixa está fechado. Abra o caixa para continuar.');
        return tx.storeCashSession.update({
          where: { id: auto.id },
          data: { closedById: user.id, countedCents: input.countedCents, closeNote: input.note ?? COUNTED_AFTER_NOTE },
        });
      }
      return tx.storeCashSession.update({
        where: { id: session.id },
        data: {
          openKey: null,
          closedAt: new Date(),
          closedById: user.id,
          expectedCents: await this.cashInDrawer(tx, session),
          countedCents: input.countedCents,
          closeNote: input.note,
        },
      });
    }, TX);
    return { success: true, message: 'Caixa fechado.', session: await this.report(closed, canManage(user.roles)) };
  }

  /**
   * Venda no balcão: vale qualquer produto com preço, esteja ou não na vitrine, com a loja do app aberta ou não.
   * O produto está na mão do cliente, então estoque menor que o vendido não trava a venda (o saldo fica
   * negativo e aparece para contagem).
   */
  async sell(input: StoreCounterSaleInput, user: Staff) {
    const repeated = await this.prisma.storeOrder.findUnique({ where: { id: input.saleId } });
    if (repeated) return this.sameSale(repeated, input);
    await this.closeOverdue();
    if (input.discountCents > 0 && !canManage(user.roles)) throw new ForbiddenException('Só o dono ou o gerente dá desconto.');

    const quantities = new Map<string, number>();
    for (const item of input.items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    const ids = [...quantities.keys()].sort();

    try {
      const sale = await this.prisma.$transaction(async (tx) => {
        const session = await this.lockOpen(tx);
        await tx.$queryRaw`SELECT id FROM store_products WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
        const products = await tx.storeProduct.findMany({ where: { id: { in: ids } } });
        const lines = ids.map((id) => {
          const p = products.find((x) => x.id === id);
          if (!p) throw new ConflictException('Um produto desta venda foi apagado do cadastro. Tire da lista e tente de novo.');
          if (p.priceCents < 1) throw new BadRequestException(`${p.name} está sem preço. O dono coloca o preço em Produtos.`);
          const unitPriceCents = effectiveStorePrice(p);
          const quantity = quantities.get(id)!;
          return { product: p, quantity, unitPriceCents, totalCents: unitPriceCents * quantity };
        });

        const subtotalCents = lines.reduce((sum, l) => sum + l.totalCents, 0);
        if (input.discountCents >= subtotalCents) throw new BadRequestException('O desconto precisa ser menor que o valor da venda.');
        const totalCents = subtotalCents - input.discountCents;
        if (totalCents !== input.expectedTotalCents) {
          throw new ConflictException(`O preço mudou durante a venda: o total agora é ${money(totalCents)}. Confira com o cliente e receba de novo.`);
        }
        const hasAgeRestricted = lines.some((l) => l.product.isAgeRestricted);
        if (hasAgeRestricted && !input.ageConfirmed) {
          throw new BadRequestException('Tem produto para maiores de 18 anos: confirme a idade do cliente.');
        }
        const received = input.paymentMethod === 'CASH' ? input.receivedCents ?? null : null;
        if (received != null && received < totalCents) throw new BadRequestException(`Faltam ${money(totalCents - received)} para completar o valor.`);

        const now = new Date();
        const code = await generateStoreOrderCode(tx);
        const created = await tx.storeOrder.create({
          data: {
            id: input.saleId,
            code,
            soldById: user.id,
            status: 'DELIVERED',
            fulfillment: 'COUNTER',
            paymentMethod: input.paymentMethod,
            changeForCents: received,
            customerName: 'Balcão',
            subtotalCents,
            discountCents: input.discountCents,
            totalCents,
            costCents: lines.reduce((sum, l) => sum + (l.product.costCents ?? 0) * l.quantity, 0),
            hasAgeRestricted,
            ageConfirmedAt: hasAgeRestricted ? now : null,
            // Só existem no pedido pelo app
            deliveryCode: '',
            etaMinMinutes: 0,
            etaMaxMinutes: 0,
            placedAt: now,
            paidAt: now,
            deliveredAt: now,
            items: {
              create: lines.map((l) => ({
                productId: l.product.id,
                name: l.product.name,
                unitLabel: l.product.unitLabel,
                unitPriceCents: l.unitPriceCents,
                unitCostCents: l.product.costCents,
                quantity: l.quantity,
                totalCents: l.totalCents,
                isAgeRestricted: l.product.isAgeRestricted,
              })),
            },
            events: { create: { status: 'DELIVERED', message: `Venda no balcão · ${storePaymentLabels[input.paymentMethod]}`, actor: 'STORE' } },
          },
        });
        for (const l of lines) {
          if (!l.product.trackStock) continue;
          await this.catalog.move(tx, l.product.id, { type: 'SALE', delta: -l.quantity, orderId: created.id, userId: user.id, reason: `Venda ${code} no balcão` });
        }
        await tx.storeCashMovement.create({
          data: { sessionId: session.id, type: 'SALE', method: input.paymentMethod, amountCents: totalCents, orderId: created.id, userId: user.id },
        });
        return created;
      }, TX);
      return this.saleResult(sale);
    } catch (error) {
      // Dois envios da mesma venda ao mesmo tempo: o segundo devolve a que já entrou
      const first = isDuplicate(error) ? await this.prisma.storeOrder.findUnique({ where: { id: input.saleId } }) : null;
      if (first) return this.sameSale(first, input);
      throw error;
    }
  }

  /** Cancela uma venda do balcão (só o dono): devolve o estoque e tira o valor do caixa que está aberto */
  async cancelSale(id: string, reason: string, user: Staff) {
    await this.closeOverdue();
    const order = await this.prisma.$transaction(async (tx) => {
      const session = await this.lockOpen(tx, 'Abra o caixa para cancelar: o valor devolvido ao cliente sai do caixa aberto.');
      const moved = await tx.storeOrder.updateMany({
        where: { id, fulfillment: 'COUNTER', status: 'DELIVERED' },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason.slice(0, 160), cancelledBy: 'STORE' },
      });
      const sale = await tx.storeOrder.findUnique({ where: { id } });
      if (!sale || sale.fulfillment !== 'COUNTER') throw new NotFoundException('Venda não encontrada.');
      if (!moved.count) throw new ConflictException('Esta venda já foi cancelada.');

      await this.catalog.returnToStock(tx, id, `Venda ${sale.code} cancelada`, user.id);
      await tx.storeCashMovement.create({
        data: { sessionId: session.id, type: 'REFUND', method: sale.paymentMethod, amountCents: -sale.totalCents, orderId: id, userId: user.id, reason: reason.slice(0, 160) },
      });
      await tx.storeOrderEvent.create({ data: { orderId: id, status: 'CANCELLED', message: `Cancelada: ${reason}`.slice(0, 200), actor: 'STORE' } });
      return sale;
    }, TX);
    const back =
      order.paymentMethod === 'CASH'
        ? `Devolva ${money(order.totalCents)} em dinheiro ao cliente.`
        : `Estorne ${money(order.totalCents)} ${order.paymentMethod === 'PIX_COUNTER' ? 'pelo Pix da loja' : 'na maquininha'}: o sistema não faz isso sozinho.`;
    return { success: true, message: `Venda ${order.code} cancelada e itens de volta ao estoque. ${back}` };
  }

  /**
   * Pedido do app pago na entrega ou na retirada: o valor entra no caixa aberto.
   * Devolve false se o caixa está fechado (a entrega não espera por isso).
   */
  async recordAppOrder(order: StoreOrder, reason: string, userId: string | null): Promise<boolean> {
    await this.closeOverdue();
    return this.prisma.$transaction(async (tx) => {
      const session = await this.findOpenLocked(tx);
      if (!session) return false;
      await tx.storeCashMovement.create({
        data: { sessionId: session.id, type: 'APP_ORDER', method: order.paymentMethod, amountCents: order.totalCents, orderId: order.id, userId, reason: reason.slice(0, 160) },
      });
      return true;
    }, TX);
  }

  // ---------------------------------------------------------------- caixas anteriores (dono)

  async history() {
    const sessions = await this.prisma.storeCashSession.findMany({ where: { closedAt: { not: null } }, orderBy: { closedAt: 'desc' }, take: 90 });
    const sold = await this.prisma.storeCashMovement.groupBy({
      by: ['sessionId'],
      where: { sessionId: { in: sessions.map((s) => s.id) }, type: { in: ['SALE', 'APP_ORDER', 'REFUND'] } },
      _sum: { amountCents: true },
    });
    const soldBy = new Map(sold.map((s) => [s.sessionId, s._sum.amountCents ?? 0]));
    const nameOf = await this.names(sessions.flatMap((s) => [s.openedById, s.closedById]));
    return sessions.map((s) => ({
      id: s.id,
      openedAt: s.openedAt,
      openedBy: nameOf(s.openedById),
      closedAt: s.closedAt,
      closedBy: nameOf(s.closedById),
      soldCents: soldBy.get(s.id) ?? 0,
      expectedCents: s.expectedCents ?? 0,
      // Fechado sozinho à meia-noite: ninguém contou, então não há diferença para mostrar
      countedCents: s.countedCents,
      differenceCents: s.countedCents == null ? null : s.countedCents - (s.expectedCents ?? 0),
      closeNote: s.closeNote,
    }));
  }

  async session(id: string) {
    const session = await this.prisma.storeCashSession.findUnique({ where: { id } });
    if (!session) throw new NotFoundException('Caixa não encontrado.');
    return this.report(session, true);
  }

  // ---------------------------------------------------------------- apoio

  private async report(session: StoreCashSession, withTotals: boolean) {
    const movements = await this.prisma.storeCashMovement.findMany({ where: { sessionId: session.id }, include: MOVEMENT_INCLUDE, orderBy: { createdAt: 'desc' } });
    const nameOf = await this.names([session.openedById, session.closedById, ...movements.map((m) => m.userId)]);
    return {
      id: session.id,
      openedAt: session.openedAt,
      openedBy: nameOf(session.openedById),
      openingCents: session.openingCents,
      closedAt: session.closedAt,
      closedBy: nameOf(session.closedById),
      countedCents: session.countedCents,
      closeNote: session.closeNote,
      summary: withTotals ? this.summary(session, movements) : null,
      entries: movements.map((m) => ({
        id: m.id,
        type: m.type,
        method: m.method,
        amountCents: m.amountCents,
        reason: m.reason,
        at: m.createdAt,
        by: nameOf(m.userId),
        order: m.order
          ? {
              id: m.order.id,
              code: m.order.code,
              cancelled: m.order.status === 'CANCELLED',
              subtotalCents: m.order.subtotalCents,
              discountCents: m.order.discountCents,
              totalCents: m.order.totalCents,
              receivedCents: m.order.changeForCents,
              items: m.order.items.map((i) => ({ name: i.name, unitLabel: i.unitLabel, quantity: i.quantity, unitPriceCents: i.unitPriceCents, totalCents: i.totalCents })),
            }
          : null,
      })),
    };
  }

  private summary(session: StoreCashSession, movements: Movement[]) {
    const cash = (type: Movement['type']) => movements.filter((m) => m.type === type && m.method === 'CASH').reduce((sum, m) => sum + m.amountCents, 0);
    const methods = new Map<StorePaymentMethod, number>();
    let soldCents = 0;
    for (const m of movements) {
      if (m.type === 'SUPPLY' || m.type === 'WITHDRAWAL') continue;
      methods.set(m.method, (methods.get(m.method) ?? 0) + m.amountCents);
      soldCents += m.amountCents;
    }
    const expectedCents = session.expectedCents ?? session.openingCents + movements.filter((m) => m.method === 'CASH').reduce((sum, m) => sum + m.amountCents, 0);
    return {
      soldCents,
      salesCount: movements.filter((m) => m.type === 'SALE' || m.type === 'APP_ORDER').length - movements.filter((m) => m.type === 'REFUND').length,
      byMethod: [...methods.entries()].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents),
      cashSalesCents: cash('SALE'),
      cashAppCents: cash('APP_ORDER'),
      cashRefundsCents: -cash('REFUND'),
      suppliesCents: cash('SUPPLY'),
      withdrawalsCents: -cash('WITHDRAWAL'),
      expectedCents,
      differenceCents: session.countedCents == null ? null : session.countedCents - expectedCents,
    };
  }

  /** Trava o caixa aberto: venda, retirada e fechamento entram um de cada vez */
  private async findOpenLocked(tx: Tx): Promise<StoreCashSession | null> {
    await tx.$queryRaw`SELECT id FROM store_cash_sessions WHERE open_key = ${OPEN_KEY} FOR UPDATE`;
    return tx.storeCashSession.findUnique({ where: { openKey: OPEN_KEY } });
  }

  private async lockOpen(tx: Tx, message = 'O caixa está fechado. Abra o caixa para continuar.') {
    const session = await this.findOpenLocked(tx);
    if (!session) throw new ConflictException(message);
    return session;
  }

  private async cashInDrawer(tx: Tx, session: StoreCashSession) {
    const sum = await tx.storeCashMovement.aggregate({ where: { sessionId: session.id, method: 'CASH' }, _sum: { amountCents: true } });
    return session.openingCents + (sum._sum.amountCents ?? 0);
  }

  private sameSale(order: StoreOrder, input: StoreCounterSaleInput) {
    if (order.fulfillment !== 'COUNTER' || order.totalCents !== input.expectedTotalCents || order.paymentMethod !== input.paymentMethod) {
      throw new ConflictException(
        `Esta venda já entrou no caixa como ${order.code}: ${money(order.totalCents)}, ${storePaymentLabels[order.paymentMethod]}. Confira em Movimento e limpe a lista para começar outra.`,
      );
    }
    return this.saleResult(order);
  }

  private saleResult(order: StoreOrder) {
    return {
      success: true,
      message: 'Venda registrada.',
      sale: {
        id: order.id,
        code: order.code,
        totalCents: order.totalCents,
        paymentMethod: order.paymentMethod,
        changeCents: order.changeForCents != null ? order.changeForCents - order.totalCents : 0,
      },
    };
  }

  private async names(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
    const users = unique.length ? await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }) : [];
    const map = new Map(users.map((u) => [u.id, u.name]));
    return (id: string | null) => (id ? map.get(id) ?? 'Equipe' : null);
  }
}
