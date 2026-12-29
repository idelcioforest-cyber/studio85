import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SiteEventInput } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, toZonedDateString, zonedTimeToUtc } from '../../common/utils/timezone.util';
import { pagarmeConfig } from '../pagarme/pagarme.config';
import { paymentShares } from '../pagarme/split-builder';

// Os dias contam no fuso da loja (o mesmo do registro de acesso no login)
const TIMEZONE = 'America/Sao_Paulo';

// Só clientes: a equipe do lava-jato e o dono da plataforma não entram nos números
const CLIENTS: Prisma.UserWhereInput = {
  roles: { some: { role: { name: 'CLIENT' } } },
  NOT: { roles: { some: { role: { name: { in: ['ADMIN', 'MANAGER', 'ATTENDANT', 'WASHER', 'SUPER_ADMIN'] } } } } },
};

// Robôs de busca e prévias de link não contam como visita
const BOT_AGENT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|whatsapp|curl|python|axios/i;

/**
 * Indicadores do dono da plataforma: quem entra, o que mais chama atenção (conveniência ou estética automotiva),
 * vendas da conveniência, cadastros, agendamentos e onde as pessoas desistem.
 */
@Injectable()
export class PlatformService {
  constructor(private prisma: PrismaService) {}

  /** Registra uma etapa da medição anônima (uma vez por código de aba, por etapa, por dia) */
  async recordEvent(input: SiteEventInput, userAgent: string | undefined) {
    if (!userAgent || BOT_AGENT.test(userAgent)) return;
    const day = toZonedDateString(new Date(), TIMEZONE);
    await this.prisma.siteEvent.createMany({ data: [{ type: input.type, sessionId: input.sessionId, day }], skipDuplicates: true });
  }

  async overview(days: number) {
    const today = toZonedDateString(new Date(), TIMEZONE);
    const from = addDays(today, -(days - 1));
    const period = { gte: zonedTimeToUtc(from, '00:00', TIMEZONE), lt: zonedTimeToUtc(addDays(today, 1), '00:00', TIMEZONE) };
    const dayRange = { gte: from, lte: today };
    const dayOf = (instant: Date) => toZonedDateString(instant, TIMEZONE);

    const [
      clients,
      signups,
      pendingVerification,
      incompleteProfile,
      neverBooked,
      activity,
      events,
      appointments,
      services,
      categories,
      subscriptionsActive,
      online,
      whatsappSent,
      topServices,
      unfinished,
      storeOrders,
      topProducts,
    ] = await Promise.all([
      this.prisma.user.count({ where: { ...CLIENTS, status: { in: ['ACTIVE', 'PENDING_VERIFICATION'] } } }),
      this.prisma.user.findMany({ where: { ...CLIENTS, createdAt: period }, select: { createdAt: true } }),
      this.prisma.user.count({ where: { ...CLIENTS, status: 'PENDING_VERIFICATION' } }),
      this.prisma.user.count({ where: { ...CLIENTS, status: 'ACTIVE', OR: [{ profileIncomplete: true }, { mustChangePassword: true }] } }),
      this.prisma.user.count({ where: { ...CLIENTS, status: 'ACTIVE', appointments: { none: {} } } }),
      this.prisma.userActivityDay.findMany({ where: { day: dayRange, user: CLIENTS }, select: { userId: true, day: true } }),
      this.prisma.siteEvent.groupBy({ by: ['type', 'day'], where: { day: dayRange }, _count: { _all: true } }),
      this.prisma.appointment.findMany({ where: { createdAt: period }, select: { createdAt: true, source: true, status: true } }),
      this.prisma.service.groupBy({ by: ['isActive'], _count: { _all: true } }),
      this.prisma.serviceCategory.count({ where: { isActive: true } }),
      this.prisma.customerSubscription.count({ where: { status: 'ACTIVE' } }),
      this.prisma.payment.findMany({
        where: { provider: 'PAGARME', status: { in: ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, paidAt: period },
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
      this.prisma.whatsAppMessage.count({ where: { status: 'SENT', createdAt: period } }),
      this.prisma.appointmentService.groupBy({
        by: ['serviceNameSnapshot'],
        where: { appointment: { createdAt: period, status: { notIn: ['CANCELLED'] } } },
        _count: { _all: true },
        orderBy: { _count: { serviceNameSnapshot: 'desc' } },
        take: 8,
      }),
      this.prisma.user.findMany({
        where: { ...CLIENTS, OR: [{ status: 'PENDING_VERIFICATION' }, { status: 'ACTIVE', profileIncomplete: true }] },
        select: { name: true, email: true, phone: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      // Conveniência: pedidos do app (entrega ou retirada) e vendas no balcão. Pix ou cartão ainda sem confirmar não conta.
      this.prisma.storeOrder.findMany({
        where: { createdAt: period, status: { not: 'AWAITING_PAYMENT' } },
        select: { createdAt: true, status: true, fulfillment: true, totalCents: true, userId: true },
      }),
      this.prisma.storeOrderItem.groupBy({
        by: ['name'],
        where: { order: { createdAt: period, status: { notIn: ['AWAITING_PAYMENT', 'CANCELLED'] } } },
        _sum: { quantity: true },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 8,
      }),
    ]);

    // Série por dia: visitas, clientes que entraram, cadastros e agendamentos (app e equipe)
    const series = new Map(
      Array.from({ length: days }, (_, i) => addDays(from, i)).map((day) => [
        day,
        { day, visits: 0, activeUsers: 0, signups: 0, bookingsApp: 0, bookingsStaff: 0, storeViews: 0, washViews: 0, storeSales: 0 },
      ]),
    );
    const funnel: Record<string, number> = {
      visit: 0,
      booking_open: 0,
      booking_slot: 0,
      booking_done: 0,
      store_view: 0,
      store_add: 0,
      store_order: 0,
      wash_view: 0,
    };
    for (const e of events) {
      if (e.type in funnel) funnel[e.type] += e._count._all;
      const point = series.get(e.day);
      if (!point) continue;
      if (e.type === 'visit') point.visits += e._count._all;
      if (e.type === 'store_view') point.storeViews += e._count._all;
      if (e.type === 'wash_view') point.washViews += e._count._all;
    }
    for (const a of activity) {
      const point = series.get(a.day);
      if (point) point.activeUsers++;
    }
    for (const s of signups) {
      const point = series.get(dayOf(s.createdAt));
      if (point) point.signups++;
    }
    const bookings = { total: appointments.length, app: 0, staff: 0, cancelled: 0, noShow: 0, delivered: 0 };
    for (const a of appointments) {
      const point = series.get(dayOf(a.createdAt));
      if (a.source === 'APP') {
        bookings.app++;
        if (point) point.bookingsApp++;
      } else {
        bookings.staff++;
        if (point) point.bookingsStaff++;
      }
      if (a.status === 'CANCELLED') bookings.cancelled++;
      if (a.status === 'NO_SHOW') bookings.noShow++;
      if (a.status === 'DELIVERED') bookings.delivered++;
    }

    // Conveniência no período: o que valeu (sem os cancelados) e quantos clientes diferentes compraram pelo app
    const store = { appOrders: 0, counterSales: 0, revenueCents: 0, averageTicketCents: 0, buyers: 0, deliveries: 0, pickups: 0, cancelled: 0 };
    const buyers = new Set<string>();
    for (const o of storeOrders) {
      if (o.status === 'CANCELLED') {
        store.cancelled++;
        continue;
      }
      store.revenueCents += o.totalCents;
      const point = series.get(dayOf(o.createdAt));
      if (point) point.storeSales++;
      if (o.fulfillment === 'COUNTER') {
        store.counterSales++;
        continue;
      }
      store.appOrders++;
      if (o.fulfillment === 'DELIVERY') store.deliveries++;
      else store.pickups++;
      if (o.userId) buyers.add(o.userId);
    }
    store.buyers = buyers.size;
    const sales = store.appOrders + store.counterSales;
    store.averageTicketCents = sales ? Math.round(store.revenueCents / sales) : 0;

    const servicesActive = services.find((s) => s.isActive)?._count._all ?? 0;
    const servicesInactive = services.find((s) => !s.isActive)?._count._all ?? 0;
    // Comissão de verdade (5% na lavagem, nenhuma na conveniência): no modo temporário o pagamento cai inteiro na conta
    // da plataforma, mas só a comissão é dela
    const rates = pagarmeConfig.shareRates;
    const onlineShares = online.map((p) => ({ store: Boolean(p.order.storeOrderId), ...paymentShares({ ...p, store: Boolean(p.order.storeOrderId) }, rates) }));
    const onlineNet = onlineShares.reduce((sum, s) => sum + s.netCents, 0);
    const onlineCommission = onlineShares.reduce((sum, s) => sum + s.commissionCents, 0);
    const onlineArea = (store: boolean) => {
      const rows = onlineShares.filter((s) => s.store === store);
      return { count: rows.length, netCents: rows.reduce((sum, s) => sum + s.netCents, 0) };
    };

    return {
      period: { from, to: today, days },
      users: {
        clients,
        signups: signups.length,
        activeInPeriod: new Set(activity.map((a) => a.userId)).size,
        activeToday: series.get(today)?.activeUsers ?? 0,
        pendingVerification,
        incompleteProfile,
        neverBooked,
      },
      funnel: {
        visits: funnel.visit,
        bookingOpen: funnel.booking_open,
        bookingSlot: funnel.booking_slot,
        bookingDone: funnel.booking_done,
        // Abriram o agendamento e não confirmaram
        abandoned: Math.max(0, funnel.booking_open - funnel.booking_done),
      },
      // O que mais chamou atenção: quem viu, quem se interessou e quem fechou, em cada área
      attention: {
        store: { views: funnel.store_view, interested: funnel.store_add, done: funnel.store_order },
        wash: { views: funnel.wash_view, interested: funnel.booking_open, done: funnel.booking_done },
      },
      store,
      topProducts: topProducts.map((p) => ({ name: p.name, quantity: p._sum.quantity ?? 0 })),
      bookings,
      catalog: { servicesActive, servicesInactive, categories },
      subscriptionsActive,
      online: {
        count: online.length,
        netCents: onlineNet,
        platformFeeCents: onlineCommission,
        store: onlineArea(true),
        wash: onlineArea(false),
      },
      whatsappSent,
      topServices: topServices.map((s) => ({ name: s.serviceNameSnapshot, count: s._count._all })),
      unfinishedSignups: unfinished.map((u) => ({
        name: u.name,
        email: u.email,
        phone: u.phone,
        createdAt: u.createdAt,
        reason: u.status === 'PENDING_VERIFICATION' ? 'Não confirmou o e-mail' : 'Não completou o cadastro',
      })),
      series: [...series.values()],
    };
  }
}
