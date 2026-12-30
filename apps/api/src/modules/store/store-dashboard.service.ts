import { Injectable } from '@nestjs/common';
import { STORE_LOW_STOCK_UNITS, StoreDashboardQueryInput, STORE_TIMEZONE, shopClock } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, toZonedDateString, zonedTimeToUtc } from '../../common/utils/timezone.util';
import { StoreCatalogService } from './store-catalog.service';
import { CLIENTS_ONLY } from '../../common/utils/client-filter';

const TZ = STORE_TIMEZONE;
const OPEN = ['PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'] as const;

interface Range {
  from: string; // AAAA-MM-DD
  to: string; // AAAA-MM-DD (inclusive)
  start: Date;
  end: Date;
  days: number;
}

function rangeFor(period: StoreDashboardQueryInput['period']): { current: Range; previous: Range } {
  const today = toZonedDateString(new Date(), TZ);
  let from: string;
  let days: number;
  if (period === 'today') {
    from = today;
    days = 1;
  } else if (period === 'month') {
    from = `${today.slice(0, 8)}01`;
    days = Math.round((zonedTimeToUtc(today, '12:00', TZ).getTime() - zonedTimeToUtc(from, '12:00', TZ).getTime()) / 86_400_000) + 1;
  } else {
    days = period === '7d' ? 7 : 30;
    from = addDays(today, -(days - 1));
  }
  const make = (f: string, n: number): Range => ({
    from: f,
    to: addDays(f, n - 1),
    start: zonedTimeToUtc(f, '00:00', TZ),
    end: zonedTimeToUtc(addDays(f, n), '00:00', TZ),
    days: n,
  });
  return { current: make(from, days), previous: make(addDays(from, -days), days) };
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

/**
 * Painel de vendas da conveniência: indicadores do período com comparação ao período anterior,
 * vendas por dia, horários de pico, mais vendidos, bairros, formas de pagamento, clientes e estoque.
 * Pedido válido = recebido pela loja (não conta o que só esperou pagamento) e não cancelado.
 */
@Injectable()
export class StoreDashboardService {
  constructor(
    private prisma: PrismaService,
    private catalog: StoreCatalogService,
  ) {}

  async summary(query: StoreDashboardQueryInput) {
    const { current, previous } = rangeFor(query.period);
    const [now, before, visitsNow, visitsBefore, peopleNow, peopleBefore, accounts] = await Promise.all([
      this.kpis(current),
      this.kpis(previous),
      this.visits(current),
      this.visits(previous),
      this.people(current),
      this.people(previous),
      this.accounts(),
    ]);

    const orders = await this.prisma.storeOrder.findMany({
      where: { placedAt: { gte: current.start, lt: current.end } },
      select: {
        id: true,
        userId: true,
        status: true,
        placedAt: true,
        totalCents: true,
        paymentMethod: true,
        neighborhood: true,
        fulfillment: true,
        cancelReason: true,
        couponCode: true,
        discountCents: true,
        customerName: true,
      },
    });
    const valid = orders.filter((o) => o.status !== 'CANCELLED');

    // Vendas por dia
    const byDay = new Map<string, { revenue: number; orders: number }>();
    for (let i = 0; i < current.days; i++) byDay.set(addDays(current.from, i), { revenue: 0, orders: 0 });
    for (const o of valid) {
      const day = toZonedDateString(o.placedAt!, TZ);
      const row = byDay.get(day);
      if (row) {
        row.revenue += o.totalCents;
        row.orders += 1;
      }
    }
    // Hoje: por hora (com um dia só, por dia não diz nada)
    const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, revenue: 0, orders: 0 }));
    for (const o of valid) {
      const { minutes } = shopClock(o.placedAt!, TZ);
      const row = byHour[Math.floor(minutes / 60)];
      row.revenue += o.totalCents;
      row.orders += 1;
    }

    // Mapa de calor dia da semana × hora: últimas 4 semanas (independe do período, precisa de volume)
    const heatStart = zonedTimeToUtc(addDays(toZonedDateString(new Date(), TZ), -27), '00:00', TZ);
    const heatOrders = await this.prisma.storeOrder.findMany({
      where: { placedAt: { gte: heatStart }, status: { not: 'CANCELLED' } },
      select: { placedAt: true },
    });
    const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    for (const o of heatOrders) {
      const { dayOfWeek, minutes } = shopClock(o.placedAt!, TZ);
      heat[dayOfWeek][Math.floor(minutes / 60)] += 1;
    }

    // Mais vendidos e lucro por produto
    const items = await this.prisma.storeOrderItem.findMany({
      where: { order: { placedAt: { gte: current.start, lt: current.end }, status: { not: 'CANCELLED' } } },
      select: { productId: true, name: true, quantity: true, totalCents: true, unitCostCents: true },
    });
    const products = new Map<string, { name: string; quantity: number; revenue: number; profit: number | null }>();
    for (const i of items) {
      const key = i.productId ?? i.name;
      const row = products.get(key) ?? { name: i.name, quantity: 0, revenue: 0, profit: 0 };
      row.quantity += i.quantity;
      row.revenue += i.totalCents;
      row.profit = row.profit == null || i.unitCostCents == null ? null : row.profit + i.totalCents - i.unitCostCents * i.quantity;
      products.set(key, row);
    }
    const topProducts = [...products.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue).slice(0, 10);

    const group = <K extends string>(rows: typeof valid, key: (o: (typeof valid)[number]) => K | null) => {
      const map = new Map<K, { count: number; revenue: number }>();
      for (const o of rows) {
        const k = key(o);
        if (!k) continue;
        const row = map.get(k) ?? { count: 0, revenue: 0 };
        row.count += 1;
        row.revenue += o.totalCents;
        map.set(k, row);
      }
      return [...map.entries()].map(([label, v]) => ({ label, ...v })).sort((a, b) => b.revenue - a.revenue);
    };

    // Clientes novos (primeiro pedido válido no período) x que voltaram
    // (a venda de balcão não tem cliente identificado e fica fora desta conta)
    const userIds = [...new Set(valid.map((o) => o.userId).filter((id): id is string => Boolean(id)))];
    const earlier = userIds.length
      ? await this.prisma.storeOrder.findMany({
          where: { userId: { in: userIds }, status: { not: 'CANCELLED' }, placedAt: { lt: current.start } },
          select: { userId: true },
          distinct: ['userId'],
        })
      : [];
    const returning = new Set(earlier.map((e) => e.userId));
    const spent = new Map<string, { name: string; count: number; revenue: number }>();
    for (const o of valid) {
      if (!o.userId) continue;
      const row = spent.get(o.userId) ?? { name: o.customerName, count: 0, revenue: 0 };
      row.count += 1;
      row.revenue += o.totalCents;
      spent.set(o.userId, row);
    }

    const cancelled = orders.filter((o) => o.status === 'CANCELLED');
    // Aviso de repor: 2 unidades ou menos
    const lowStock = await this.prisma.storeProduct.findMany({
      where: { isActive: true, trackStock: true, stockQty: { lte: STORE_LOW_STOCK_UNITS } },
      select: { id: true, name: true, unitLabel: true, stockQty: true },
      orderBy: { stockQty: 'asc' },
      take: 12,
    });
    const live = await this.prisma.storeOrder.groupBy({ by: ['status'], where: { status: { in: [...OPEN] } }, _count: { _all: true } });

    return {
      period: query.period,
      from: current.from,
      to: current.to,
      previousFrom: previous.from,
      previousTo: previous.to,
      kpis: now,
      previous: before,
      visits: { current: visitsNow, previous: visitsBefore },
      people: { current: peopleNow, previous: peopleBefore, ...accounts },
      series: [...byDay.entries()].map(([day, v]) => ({ day, ...v })),
      byHour,
      heat,
      topProducts,
      payments: group(valid, (o) => o.paymentMethod),
      neighborhoods: group(
        valid.filter((o) => o.fulfillment === 'DELIVERY'),
        (o) => o.neighborhood,
      ).slice(0, 8),
      fulfillment: group(valid, (o) => o.fulfillment),
      customers: {
        total: userIds.length,
        returning: userIds.filter((id) => returning.has(id)).length,
        new: userIds.filter((id) => !returning.has(id)).length,
        top: [...spent.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5),
      },
      coupons: group(
        valid.filter((o) => o.couponCode),
        (o) => o.couponCode,
      ).map((c) => ({ ...c, discountCents: valid.filter((o) => o.couponCode === c.label).reduce((s, o) => s + o.discountCents, 0) })),
      cancellations: group(cancelled, (o) => o.cancelReason ?? 'Sem motivo').map((c) => ({ label: c.label, count: c.count })),
      lowStock,
      stock: await this.catalog.stockSummary(),
      live: Object.fromEntries(OPEN.map((s) => [s, live.find((l) => l.status === s)?._count._all ?? 0])),
    };
  }

  /**
   * Visitas do período (anônimas, uma por pessoa por dia em cada tipo): quem entrou no app,
   * quem viu cada área e quantos seguiram até a sacola, o pedido ou o agendamento.
   */
  private async visits(range: Range) {
    const rows = await this.prisma.siteEvent.groupBy({
      by: ['type'],
      where: { day: { gte: range.from, lte: range.to } },
      _count: { _all: true },
    });
    const count = (type: string) => rows.find((r) => r.type === type)?._count._all ?? 0;
    return {
      visits: count('visit'),
      storeViews: count('store_view'),
      storeAdds: count('store_add'),
      storeOrders: count('store_order'),
      washViews: count('wash_view'),
      bookingOpen: count('booking_open'),
      bookingDone: count('booking_done'),
    };
  }

  /** Cadastros novos e clientes que entraram logados no período (a equipe não conta) */
  private async people(range: Range) {
    const [signups, active] = await Promise.all([
      this.prisma.user.count({ where: { AND: [CLIENTS_ONLY, { createdAt: { gte: range.start, lt: range.end } }] } }),
      this.prisma.userActivityDay.findMany({
        where: { day: { gte: range.from, lte: range.to }, user: CLIENTS_ONLY },
        select: { userId: true },
        distinct: ['userId'],
      }),
    ]);
    return { signups, active: active.length };
  }

  /** Clientes com conta e quem parou no meio do cadastro (até hoje, não depende do período) */
  private async accounts() {
    const [clients, pendingVerification, incompleteProfile] = await Promise.all([
      this.prisma.user.count({ where: { AND: [CLIENTS_ONLY, { status: { in: ['ACTIVE', 'PENDING_VERIFICATION'] } }] } }),
      this.prisma.user.count({ where: { AND: [CLIENTS_ONLY, { status: 'PENDING_VERIFICATION' }] } }),
      this.prisma.user.count({ where: { AND: [CLIENTS_ONLY, { status: 'ACTIVE', OR: [{ profileIncomplete: true }, { mustChangePassword: true }] }] } }),
    ]);
    return { clients, pendingVerification, incompleteProfile };
  }

  /** Indicadores de um período */
  private async kpis(range: Range) {
    const orders = await this.prisma.storeOrder.findMany({
      where: { placedAt: { gte: range.start, lt: range.end } },
      select: {
        status: true,
        totalCents: true,
        subtotalCents: true,
        discountCents: true,
        deliveryFeeCents: true,
        costCents: true,
        placedAt: true,
        acceptedAt: true,
        deliveredAt: true,
        fulfillment: true,
        rating: true,
      },
    });
    const valid = orders.filter((o) => o.status !== 'CANCELLED');
    const revenue = valid.reduce((s, o) => s + o.totalCents, 0);
    const delivered = valid.filter((o) => o.status === 'DELIVERED' && o.fulfillment === 'DELIVERY' && o.deliveredAt && o.placedAt);
    const accepted = valid.filter((o) => o.acceptedAt && o.placedAt);
    const rated = valid.filter((o) => o.rating != null);
    const avg = (values: number[]) => (values.length ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : null);
    return {
      revenueCents: revenue,
      orders: valid.length,
      averageTicketCents: valid.length ? Math.round(revenue / valid.length) : 0,
      // Lucro bruto: o que os itens renderam (com desconto) menos o custo deles; a taxa de entrega fica de fora
      grossProfitCents: valid.reduce((s, o) => s + (o.subtotalCents - o.discountCents - o.costCents), 0),
      deliveryFeesCents: valid.reduce((s, o) => s + o.deliveryFeeCents, 0),
      discountCents: valid.reduce((s, o) => s + o.discountCents, 0),
      cancelled: orders.length - valid.length,
      cancellationRate: pct(orders.length - valid.length, orders.length),
      avgDeliveryMinutes: avg(delivered.map((o) => (o.deliveredAt!.getTime() - o.placedAt!.getTime()) / 60_000)),
      avgAcceptMinutes: avg(accepted.map((o) => (o.acceptedAt!.getTime() - o.placedAt!.getTime()) / 60_000)),
      averageRating: rated.length ? Math.round((rated.reduce((s, o) => s + o.rating!, 0) / rated.length) * 10) / 10 : null,
      ratings: rated.length,
    };
  }
}
