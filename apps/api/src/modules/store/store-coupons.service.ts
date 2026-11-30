import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Coupon } from '@prisma/client';
import { StoreCouponInput, STORE_TIMEZONE } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, toZonedDateString, zonedTimeToUtc } from '../../common/utils/timezone.util';

/** Cupons da conveniência: valor ou percentual, entrega grátis, pedido mínimo, validade e limites */
@Injectable()
export class StoreCouponsService {
  constructor(private prisma: PrismaService) {}

  async list() {
    const coupons = await this.prisma.coupon.findMany({ orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] });
    const usage = await this.prisma.storeOrder.groupBy({
      by: ['couponId'],
      where: { couponId: { not: null }, status: { not: 'CANCELLED' } },
      _count: { _all: true },
      _sum: { discountCents: true },
    });
    return coupons.map((c) => {
      const u = usage.find((x) => x.couponId === c.id);
      return { ...this.dto(c), used: u?._count._all ?? 0, discountGivenCents: u?._sum.discountCents ?? 0 };
    });
  }

  private dto(c: Coupon) {
    const now = new Date();
    return {
      id: c.id,
      code: c.code,
      description: c.description,
      discountType: c.discountType,
      discountValue: c.discountValue,
      freeDelivery: c.freeDelivery,
      minOrderCents: c.minOrderCents,
      maxDiscountCents: c.maxDiscountCents,
      maxRedemptionsGlobal: c.maxRedemptionsGlobal,
      maxRedemptionsPerUser: c.maxRedemptionsPerUser,
      firstOrderOnly: c.firstOrderOnly,
      startsAt: c.startsAt ? toZonedDateString(c.startsAt, STORE_TIMEZONE) : null,
      endsAt: c.endsAt ? toZonedDateString(new Date(c.endsAt.getTime() - 1), STORE_TIMEZONE) : null,
      isActive: c.isActive,
      // Situação para a lista: ativo, agendado, expirado ou desligado
      state: !c.isActive ? 'OFF' : c.startsAt && c.startsAt > now ? 'SCHEDULED' : c.endsAt && c.endsAt < now ? 'EXPIRED' : 'ACTIVE',
    };
  }

  private data(input: StoreCouponInput) {
    return {
      code: input.code,
      description: input.description,
      discountType: input.discountType,
      discountValue: input.discountValue,
      freeDelivery: input.freeDelivery,
      minOrderCents: input.minOrderCents,
      maxDiscountCents: input.discountType === 'PERCENTAGE' ? input.maxDiscountCents ?? null : null,
      maxRedemptionsGlobal: input.maxRedemptionsGlobal ?? null,
      maxRedemptionsPerUser: input.maxRedemptionsPerUser,
      firstOrderOnly: input.firstOrderOnly,
      // Datas valem o dia inteiro no horário da loja
      startsAt: input.startsAt ? zonedTimeToUtc(input.startsAt, '00:00', STORE_TIMEZONE) : null,
      endsAt: input.endsAt ? zonedTimeToUtc(addDays(input.endsAt, 1), '00:00', STORE_TIMEZONE) : null,
      isActive: input.isActive,
    };
  }

  async create(input: StoreCouponInput) {
    if (await this.prisma.coupon.findUnique({ where: { code: input.code } })) throw new ConflictException('Já existe um cupom com esse código.');
    const coupon = await this.prisma.coupon.create({ data: this.data(input) });
    return { success: true, message: 'Cupom criado.', coupon: this.dto(coupon) };
  }

  async update(id: string, input: StoreCouponInput) {
    const exists = await this.prisma.coupon.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Cupom não encontrado.');
    const clash = await this.prisma.coupon.findFirst({ where: { code: input.code, id: { not: id } } });
    if (clash) throw new ConflictException('Já existe um cupom com esse código.');
    const coupon = await this.prisma.coupon.update({ where: { id }, data: this.data(input) });
    return { success: true, message: 'Cupom salvo.', coupon: this.dto(coupon) };
  }

  /** Cupom já usado não some (os pedidos apontam para ele): fica desligado */
  async remove(id: string) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id }, include: { _count: { select: { storeOrders: true, redemptions: true } } } });
    if (!coupon) throw new NotFoundException('Cupom não encontrado.');
    if (coupon._count.storeOrders > 0 || coupon._count.redemptions > 0) {
      await this.prisma.coupon.update({ where: { id }, data: { isActive: false } });
      return { success: true, message: 'Este cupom já foi usado, então ficou desligado.' };
    }
    await this.prisma.coupon.delete({ where: { id } });
    return { success: true, message: 'Cupom excluído.' };
  }
}
