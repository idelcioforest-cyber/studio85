import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Coupon, Payment, Prisma, StoreOrderStatus } from '@prisma/client';
import * as crypto from 'crypto';
import {
  CreateStoreOrderInput,
  CourierLocationInput,
  StoreChangePaymentInput,
  StoreDeliverInput,
  StoreDeliveryFeeInput,
  StoreQuoteInput,
  StoreRatingInput,
  ageOn,
  effectiveStorePrice,
  formatKm,
  isOnlineStorePayment,
  storeStatusLabel,
  STORE_TIMEZONE,
} from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { PagarmePaymentsService } from '../pagarme/pagarme-payments.service';
import { zonedTimeToUtc, toZonedDateString } from '../../common/utils/timezone.util';
import { encryptSensitiveData, generateLookupHash } from '../../common/utils/crypto.util';
import { StoreConfigService } from './store-config.service';
import { StoreCatalogService } from './store-catalog.service';
import { StorePaymentsService } from './store-payments.service';
import { StoreNotifyService } from './store-notify.service';
import { StoreRegisterService } from './store-register.service';
import { generateStoreOrderCode } from './store-code.util';

type Actor = 'CUSTOMER' | 'STORE' | 'COURIER' | 'SYSTEM';

// Pedidos pagos pelo app que não foram pagos a tempo (Pix de 30 min + folga) são cancelados
const UNPAID_TIMEOUT_MS = 40 * 60_000;
// Posição do entregador mais velha que isso não aparece no mapa
const LOCATION_FRESH_MS = 3 * 60_000;
const OPEN_STATUSES: StoreOrderStatus[] = ['PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'];
const CUSTOMER_CANCELLABLE: StoreOrderStatus[] = ['AWAITING_PAYMENT', 'PLACED', 'ACCEPTED'];
const TRIVIAL_CODES = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '9876']);

const ORDER_INCLUDE = {
  items: true,
  courier: true,
  events: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.StoreOrderInclude;
type FullOrder = Prisma.StoreOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

export interface QuoteLine {
  productId: string;
  name: string;
  unitLabel: string | null;
  imageUrl: string | null;
  icon: string;
  tint: string | null;
  unitPriceCents: number;
  listPriceCents: number | null;
  costCents: number | null;
  requested: number;
  quantity: number;
  totalCents: number;
  isAgeRestricted: boolean;
  isCold: boolean;
  // UNAVAILABLE = saiu da loja; SOLD_OUT = esgotado; REDUCED = só tinha menos do que o pedido
  issue: 'UNAVAILABLE' | 'SOLD_OUT' | 'REDUCED' | null;
}

// Mesma regra do pagamento pelo app (StorePaymentsService.payerOf): DDD + número, com ou sem 55
const hasValidPhone = (phone?: string | null) => (phone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').length >= 10;
const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

/**
 * Pedidos da conveniência: prévia da sacola, criação com baixa de estoque, etapas (loja e entregador),
 * cancelamento com estorno e a reação ao pagamento pelo app.
 */
@Injectable()
export class StoreOrdersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoreOrdersService.name);
  private sweeper: NodeJS.Timeout | null = null;

  constructor(
    private prisma: PrismaService,
    private config: StoreConfigService,
    private catalog: StoreCatalogService,
    private payments: StorePaymentsService,
    private pagarme: PagarmePaymentsService,
    private notifier: StoreNotifyService,
    private register: StoreRegisterService,
  ) {}

  // Estornos de pagamento repetido em andamento (o servidor roda um processo só)
  private readonly refunding = new Set<string>();

  onModuleInit() {
    this.pagarme.onPaymentChange((payment, storeOrderId) => (storeOrderId ? this.onPayment(storeOrderId, payment) : Promise.resolve()));
    this.sweeper = setInterval(() => this.expireUnpaid().catch(() => undefined), 60_000);
    this.sweeper.unref();
  }

  onModuleDestroy() {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  // ---------------------------------------------------------------- prévia (sacola)

  async quote(userId: string, input: StoreQuoteInput) {
    const settings = await this.config.settings();
    const state = this.config.openState(settings);
    const issues: { code: string; message: string }[] = [];

    const merged = new Map<string, number>();
    for (const i of input.items) merged.set(i.productId, (merged.get(i.productId) ?? 0) + i.quantity);
    input = { ...input, items: [...merged].map(([productId, quantity]) => ({ productId, quantity })) };
    const ids = [...merged.keys()];
    const products = ids.length
      ? await this.prisma.storeProduct.findMany({ where: { id: { in: ids } }, include: { category: true } })
      : [];
    const lines: QuoteLine[] = [];
    for (const item of input.items) {
      const p = products.find((x) => x.id === item.productId);
      if (!p) continue;
      // Fora da vitrine, categoria desligada ou ainda sem preço: não vende
      const offSale = !p.isActive || !p.category.isActive || p.priceCents < 1;
      const available = offSale ? 0 : p.trackStock ? Math.max(0, p.stockQty) : 99;
      const max = Math.min(available, p.maxPerOrder ?? 99);
      const quantity = Math.min(item.quantity, max);
      const unit = effectiveStorePrice(p);
      lines.push({
        productId: p.id,
        name: p.name,
        unitLabel: p.unitLabel,
        imageUrl: p.imageStorageKey ? `/api/v1/store/products/${p.id}/image?v=${p.imageUpdatedAt?.getTime() ?? 0}` : null,
        icon: p.category.icon,
        tint: p.tint,
        unitPriceCents: unit,
        listPriceCents: unit < p.priceCents ? p.priceCents : null,
        costCents: p.costCents,
        requested: item.quantity,
        quantity,
        totalCents: unit * quantity,
        isAgeRestricted: p.isAgeRestricted,
        isCold: p.isCold,
        issue: offSale ? 'UNAVAILABLE' : quantity === 0 ? 'SOLD_OUT' : quantity < item.quantity ? 'REDUCED' : null,
      });
    }
    const valid = lines.filter((l) => l.quantity > 0);
    const subtotalCents = valid.reduce((sum, l) => sum + l.totalCents, 0);
    if (lines.some((l) => l.issue)) issues.push({ code: 'ITEMS_CHANGED', message: 'Alguns itens acabaram ou mudaram de quantidade. Confira a sacola.' });
    if (valid.length === 0) issues.push({ code: 'EMPTY', message: 'Sua sacola está vazia.' });

    // Entrega ou retirada
    let deliveryFeeCents = 0;
    let zone: { name: string; etaMinMinutes: number; etaMaxMinutes: number } | null = null;
    let distanceM: number | null = null;
    let address: Prisma.AddressGetPayload<object> | null = null;
    if (input.fulfillment === 'DELIVERY') {
      if (!settings.deliveryEnabled) issues.push({ code: 'NO_DELIVERY', message: 'A entrega está desligada agora. Escolha retirar na loja.' });
      if (input.addressId) address = await this.prisma.address.findFirst({ where: { id: input.addressId, userId } });
      if (!address) issues.push({ code: 'ADDRESS_REQUIRED', message: 'Escolha o endereço de entrega.' });
      else {
        // Tele pela distância de rua da loja até o endereço
        const point = await this.config.locateAddress(address);
        if (!point) {
          issues.push({ code: 'ADDRESS_NOT_FOUND', message: 'Não encontramos esse endereço no mapa. Confira a rua, o número e o CEP, ou retire na loja.' });
        } else {
          const tele = await this.config.deliveryQuoteFor(point, settings);
          distanceM = tele.distanceM;
          if (!tele.served || tele.feeCents == null) {
            issues.push({
              code: 'OUT_OF_AREA',
              message: `Seu endereço fica a ${formatKm(tele.distanceKm)} da loja e a tele vai até ${formatKm(tele.maxKm ?? 0)}. Você pode retirar na loja.`,
            });
          } else {
            zone = { name: formatKm(tele.distanceKm), etaMinMinutes: tele.travelMinMinutes, etaMaxMinutes: tele.travelMaxMinutes };
            deliveryFeeCents = tele.feeCents;
          }
        }
      }
    } else if (!settings.pickupEnabled) {
      issues.push({ code: 'NO_PICKUP', message: 'A retirada na loja está desligada agora. Escolha a entrega.' });
    }
    const freeDeliveryAboveCents = input.fulfillment === 'DELIVERY' ? settings.freeDeliveryAboveCents : null;
    const freeByValue = freeDeliveryAboveCents != null && subtotalCents >= freeDeliveryAboveCents;
    const zoneFee = deliveryFeeCents;
    if (freeByValue) deliveryFeeCents = 0;

    // Cupom
    let discountCents = 0;
    let coupon: { code: string; valid: boolean; message: string; couponId: string | null } | null = null;
    if (input.couponCode) {
      const result = await this.evaluateCoupon(input.couponCode, userId, subtotalCents);
      coupon = { code: input.couponCode, valid: result.valid, message: result.message, couponId: result.coupon?.id ?? null };
      if (result.valid) {
        discountCents = result.discountCents;
        if (result.freeDelivery) deliveryFeeCents = 0;
      }
    }

    if (subtotalCents > 0 && subtotalCents < settings.minOrderCents) {
      issues.push({ code: 'MIN_ORDER', message: `O pedido mínimo é de ${money(settings.minOrderCents)}. Faltam ${money(settings.minOrderCents - subtotalCents)}.` });
    }
    if (!settings.ordersEnabled) {
      issues.push({ code: 'ORDERS_DISABLED', message: 'A conveniência ainda não está recebendo pedidos pelo app. Já dá para montar a sacola: logo liberamos!' });
    }
    if (!state.open) {
      const when = state.opensLabel ? ` Abrimos ${state.opensLabel}.` : '';
      issues.push({
        code: 'STORE_CLOSED',
        message: state.reason === 'PAUSED' ? `A loja pausou os pedidos por alguns minutos.${when}` : `A loja está fechada agora.${when}`,
      });
    }

    const etaMinMinutes = settings.preparationMinutes + (zone?.etaMinMinutes ?? 0);
    const etaMaxMinutes = settings.preparationMinutes + (zone?.etaMaxMinutes ?? 5);
    const online = await this.payments.onlineAvailable();
    const paymentMethods = [
      ...(settings.acceptPixOnline && online ? ['PIX_ONLINE'] : []),
      ...(settings.acceptCardOnline && online ? ['CARD_ONLINE'] : []),
      ...(settings.acceptCash ? ['CASH'] : []),
      ...(settings.acceptCardOnDelivery ? ['CARD_ON_DELIVERY'] : []),
    ];

    const hasAgeRestricted = valid.some((l) => l.isAgeRestricted);
    const profile = await this.prisma.user.findUnique({ where: { id: userId }, select: { birthDate: true, cpfEncrypted: true, phone: true } });
    const needsBirthDate = hasAgeRestricted && !profile?.birthDate;
    return {
      lines,
      subtotalCents,
      discountCents,
      deliveryFeeCents,
      zoneFeeCents: zoneFee,
      totalCents: Math.max(0, subtotalCents - discountCents) + deliveryFeeCents,
      freeDeliveryAboveCents,
      missingForFreeDeliveryCents: freeDeliveryAboveCents != null && !freeByValue && zoneFee > 0 ? freeDeliveryAboveCents - subtotalCents : null,
      coupon,
      zone,
      distanceM,
      distanceKm: distanceM != null ? Math.round(distanceM / 100) / 10 : null,
      fulfillment: input.fulfillment,
      etaMinMinutes,
      etaMaxMinutes,
      hasAgeRestricted,
      // Bebida alcoólica sem data de nascimento no cadastro: a sacola pede a data
      needsBirthDate,
      // Pix e cartão pelo app exigem CPF e celular: a sacola pede só o que falta no cadastro
      needsCpf: !profile?.cpfEncrypted,
      needsPhone: !hasValidPhone(profile?.phone),
      paymentMethods,
      issues,
      canOrder: issues.filter((i) => i.code !== 'ITEMS_CHANGED').length === 0 && valid.length > 0,
      _address: address,
    };
  }

  private async evaluateCoupon(code: string, userId: string, subtotalCents: number) {
    const fail = (message: string, coupon: Coupon | null = null) => ({ valid: false, message, coupon, discountCents: 0, freeDelivery: false });
    const coupon = await this.prisma.coupon.findUnique({ where: { code: code.toUpperCase() } });
    if (!coupon || !coupon.isActive) return fail('Cupom não encontrado.');
    const now = new Date();
    if (coupon.startsAt && coupon.startsAt > now) return fail('Este cupom ainda não começou a valer.', coupon);
    if (coupon.endsAt && coupon.endsAt < now) return fail('Este cupom expirou.', coupon);
    if (subtotalCents < coupon.minOrderCents) return fail(`Cupom válido para pedidos a partir de ${money(coupon.minOrderCents)}.`, coupon);
    const used = { status: { not: 'CANCELLED' as const }, couponId: coupon.id };
    if (coupon.maxRedemptionsGlobal != null && (await this.prisma.storeOrder.count({ where: used })) >= coupon.maxRedemptionsGlobal) {
      return fail('Este cupom já esgotou.', coupon);
    }
    if ((await this.prisma.storeOrder.count({ where: { ...used, userId } })) >= coupon.maxRedemptionsPerUser) {
      return fail('Você já usou este cupom.', coupon);
    }
    if (coupon.firstOrderOnly && (await this.prisma.storeOrder.count({ where: { userId, status: { not: 'CANCELLED' }, placedAt: { not: null } } })) > 0) {
      return fail('Este cupom vale só no primeiro pedido.', coupon);
    }
    const discountCents =
      coupon.discountType === 'PERCENTAGE'
        ? Math.min(Math.round((subtotalCents * coupon.discountValue) / 100), coupon.maxDiscountCents ?? Number.MAX_SAFE_INTEGER)
        : Math.min(coupon.discountValue, subtotalCents);
    const parts = [discountCents > 0 ? `${money(discountCents)} de desconto` : null, coupon.freeDelivery ? 'entrega grátis' : null].filter(Boolean);
    return { valid: true, message: `Cupom aplicado: ${parts.join(' e ')}.`, coupon, discountCents, freeDelivery: coupon.freeDelivery };
  }

  // ---------------------------------------------------------------- criação

  async create(userId: string, input: CreateStoreOrderInput) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, phone: true, birthDate: true, cpfEncrypted: true } });
    if (!user) throw new NotFoundException('Conta não encontrada.');
    const quote = await this.quote(userId, input);
    const blocking = quote.issues.find((i) => i.code !== 'ITEMS_CHANGED');
    if (blocking) throw new BadRequestException(blocking.message);
    if (quote.lines.some((l) => l.issue)) throw new ConflictException('Alguns itens acabaram ou mudaram de quantidade. Confira a sacola antes de confirmar.');
    if (input.couponCode && !quote.coupon?.valid) throw new BadRequestException(quote.coupon?.message ?? 'Cupom inválido.');
    if (!quote.paymentMethods.includes(input.paymentMethod)) throw new BadRequestException('Essa forma de pagamento não está disponível agora.');
    // Pagamento pelo app: completa só o que falta. CPF já cadastrado nunca é trocado por aqui.
    const missing: { cpfEncrypted?: string; cpfLookupHash?: string; phone?: string } = {};
    if (isOnlineStorePayment(input.paymentMethod)) {
      if (!user.email) throw new BadRequestException('Para pagar pelo app, sua conta precisa ter um e-mail.');
      if (!user.cpfEncrypted) {
        if (!input.cpf) throw new BadRequestException('Informe seu CPF para pagar pelo app.');
        const cpfLookupHash = generateLookupHash(input.cpf);
        if (await this.prisma.user.findFirst({ where: { cpfLookupHash, NOT: { id: userId } }, select: { id: true } })) {
          throw new ConflictException('Este CPF já está cadastrado em outra conta. Entre nela ou fale com o Studio 85.');
        }
        missing.cpfEncrypted = encryptSensitiveData(input.cpf);
        missing.cpfLookupHash = cpfLookupHash;
      }
      if (!hasValidPhone(user.phone)) {
        if (!input.phone) throw new BadRequestException('Informe seu celular com DDD para pagar pelo app.');
        missing.phone = input.phone;
      }
    }
    if (input.paymentMethod === 'CASH' && input.changeForCents != null && input.changeForCents > 0 && input.changeForCents < quote.totalCents) {
      throw new BadRequestException(`O troco precisa ser para um valor acima de ${money(quote.totalCents)}.`);
    }

    // Bebida alcoólica: maioridade declarada e data de nascimento (ECA art. 243 e Lei RS 13.969/2012)
    let birthDate = user.birthDate;
    if (quote.hasAgeRestricted) {
      if (!input.ageConfirmed) throw new BadRequestException('Confirme que você tem 18 anos ou mais para comprar bebida alcoólica.');
      birthDate = birthDate ?? input.birthDate ?? null;
      if (!birthDate) throw new BadRequestException('Informe sua data de nascimento para comprar bebida alcoólica.');
      const age = ageOn(birthDate);
      if (age < 18 || age > 120) throw new ForbiddenException('Venda de bebida alcoólica proibida para menores de 18 anos.');
    }

    const address = quote._address;
    const online = isOnlineStorePayment(input.paymentMethod);
    const now = new Date();
    const order = await this.prisma.$transaction(
      async (tx) => {
        // Trava as linhas dos produtos: dois pedidos ao mesmo tempo não vendem o mesmo item duas vezes
        const ids = quote.lines.map((l) => l.productId);
        const locked = await tx.$queryRaw<{ id: string; name: string; stock_qty: number; track_stock: number; is_active: number }[]>`
          SELECT id, name, stock_qty, track_stock, is_active FROM store_products WHERE id IN (${Prisma.join(ids)}) FOR UPDATE`;
        for (const line of quote.lines) {
          const p = locked.find((x) => x.id === line.productId);
          if (!p || !p.is_active) throw new ConflictException(`${line.name} saiu da loja agora há pouco. Tire da sacola para continuar.`);
          if (p.track_stock && Number(p.stock_qty) < line.quantity) {
            throw new ConflictException(`${line.name} acabou de esgotar (restam ${Math.max(0, Number(p.stock_qty))}). Ajuste a sacola.`);
          }
        }

        const created = await tx.storeOrder.create({
          data: {
            code: await generateStoreOrderCode(tx),
            userId,
            status: online ? 'AWAITING_PAYMENT' : 'PLACED',
            fulfillment: input.fulfillment,
            paymentMethod: input.paymentMethod,
            changeForCents: input.paymentMethod === 'CASH' && input.changeForCents ? input.changeForCents : null,
            customerName: user.name,
            customerPhone: missing.phone ?? user.phone,
            addressJson: address
              ? JSON.stringify({
                  label: address.label,
                  street: address.street,
                  number: address.number,
                  complement: address.complement,
                  neighborhood: address.neighborhood,
                  city: address.city,
                  state: address.state,
                  postalCode: address.postalCode,
                  referencePoint: address.referencePoint,
                })
              : null,
            neighborhood: address?.neighborhood ?? null,
            zoneName: quote.zone?.name ?? null,
            subtotalCents: quote.subtotalCents,
            discountCents: quote.discountCents,
            deliveryFeeCents: quote.deliveryFeeCents,
            deliveryDistanceM: quote.fulfillment === 'DELIVERY' ? quote.distanceM : null,
            totalCents: quote.totalCents,
            costCents: quote.lines.reduce((sum, l) => sum + (l.costCents ?? 0) * l.quantity, 0),
            couponId: quote.coupon?.valid ? quote.coupon.couponId : null,
            couponCode: quote.coupon?.valid ? quote.coupon.code : null,
            notes: input.notes,
            hasAgeRestricted: quote.hasAgeRestricted,
            ageConfirmedAt: quote.hasAgeRestricted ? now : null,
            deliveryCode: this.deliveryCode(),
            etaMinMinutes: quote.etaMinMinutes,
            etaMaxMinutes: quote.etaMaxMinutes,
            placedAt: online ? null : now,
            items: {
              create: quote.lines.map((l) => ({
                productId: l.productId,
                name: l.name,
                unitLabel: l.unitLabel,
                unitPriceCents: l.unitPriceCents,
                unitCostCents: l.costCents,
                quantity: l.quantity,
                totalCents: l.totalCents,
                isAgeRestricted: l.isAgeRestricted,
              })),
            },
            events: {
              create: online
                ? { status: 'AWAITING_PAYMENT', message: 'Pedido criado: aguardando o pagamento pelo app', actor: 'CUSTOMER' }
                : { status: 'PLACED', message: 'Pedido recebido', actor: 'CUSTOMER' },
            },
          },
        });

        // Baixa do estoque já na criação (volta se o pedido for cancelado)
        for (const line of quote.lines) {
          const p = locked.find((x) => x.id === line.productId)!;
          if (!p.track_stock) continue;
          await this.catalog.move(tx, line.productId, { type: 'SALE', delta: -line.quantity, orderId: created.id, reason: `Pedido ${created.code}` });
        }
        if (Object.keys(missing).length > 0) await tx.user.update({ where: { id: userId }, data: missing });
        if (quote.hasAgeRestricted && !user.birthDate && birthDate) {
          await tx.user.update({ where: { id: userId }, data: { birthDate } });
        }
        return tx.storeOrder.findUniqueOrThrow({ where: { id: created.id }, include: ORDER_INCLUDE });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15000 },
    );

    if (!online) this.notifier.notify('PLACED', order.id);
    return { success: true, message: online ? 'Pedido criado. Falta pagar.' : 'Pedido enviado para a loja!', order: await this.customerView(order) };
  }

  // ---------------------------------------------------------------- cliente

  async mine(userId: string) {
    const orders = await this.prisma.storeOrder.findMany({ where: { userId }, include: ORDER_INCLUDE, orderBy: { createdAt: 'desc' }, take: 50 });
    return Promise.all(orders.map((o) => this.customerView(o, false)));
  }

  async getMine(userId: string, id: string) {
    const order = await this.prisma.storeOrder.findFirst({ where: { id, userId }, include: ORDER_INCLUDE });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    return this.customerView(order);
  }

  async cancelMine(userId: string, id: string, reason?: string) {
    const order = await this.prisma.storeOrder.findFirst({ where: { id, userId } });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    if (!CUSTOMER_CANCELLABLE.includes(order.status)) {
      throw new BadRequestException(
        order.status === 'CANCELLED' ? 'Este pedido já foi cancelado.' : 'O pedido já está pronto ou a caminho. Fale com a loja pelo WhatsApp.',
      );
    }
    return this.cancel(id, reason?.trim() || 'Cancelado pelo cliente', 'CUSTOMER', null, CUSTOMER_CANCELLABLE);
  }

  async rate(userId: string, id: string, input: StoreRatingInput) {
    const order = await this.prisma.storeOrder.findFirst({ where: { id, userId } });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    if (order.status !== 'DELIVERED') throw new BadRequestException('Você avalia o pedido depois de receber.');
    await this.prisma.storeOrder.update({ where: { id }, data: { rating: input.rating, ratingComment: input.comment, ratedAt: new Date() } });
    return { success: true, message: 'Obrigado pela avaliação!' };
  }

  /** Cartão recusado ou Pix que não deu certo: troca para pagar na entrega (ou outra forma pelo app) */
  async changePayment(userId: string, id: string, input: StoreChangePaymentInput) {
    const order = await this.prisma.storeOrder.findFirst({ where: { id, userId } });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    if (order.status !== 'AWAITING_PAYMENT') throw new BadRequestException('Este pedido não está esperando pagamento.');
    const settings = await this.config.settings();
    const online = await this.payments.onlineAvailable();
    const allowed =
      (input.paymentMethod === 'CASH' && settings.acceptCash) ||
      (input.paymentMethod === 'CARD_ON_DELIVERY' && settings.acceptCardOnDelivery) ||
      (input.paymentMethod === 'PIX_ONLINE' && settings.acceptPixOnline && online) ||
      (input.paymentMethod === 'CARD_ONLINE' && settings.acceptCardOnline && online);
    if (!allowed) throw new BadRequestException('Essa forma de pagamento não está disponível agora.');
    if (input.paymentMethod === 'CASH' && input.changeForCents && input.changeForCents < order.totalCents) {
      throw new BadRequestException(`O troco precisa ser para um valor acima de ${money(order.totalCents)}.`);
    }
    const goesToStore = !isOnlineStorePayment(input.paymentMethod);
    const now = new Date();
    const moved = await this.prisma.storeOrder.updateMany({
      where: { id, status: 'AWAITING_PAYMENT' },
      data: {
        paymentMethod: input.paymentMethod,
        changeForCents: input.paymentMethod === 'CASH' && input.changeForCents ? input.changeForCents : null,
        ...(goesToStore ? { status: 'PLACED', placedAt: now } : {}),
      },
    });
    if (!moved.count) throw new ConflictException('O pedido mudou de situação. Atualize a tela.');
    if (goesToStore) {
      await this.event(id, 'PLACED', `Pagamento trocado para ${input.paymentMethod === 'CASH' ? 'dinheiro' : 'maquininha'} na entrega · pedido recebido`, 'CUSTOMER');
      this.notifier.notify('PLACED', id);
    }
    return this.getMine(userId, id);
  }

  // ---------------------------------------------------------------- loja (painel)

  /** Quadro de pedidos: os em aberto e os concluídos/cancelados do dia */
  async board(date?: string) {
    const day = date || toZonedDateString(new Date(), STORE_TIMEZONE);
    const start = zonedTimeToUtc(day, '00:00', STORE_TIMEZONE);
    const end = new Date(start.getTime() + 86_400_000);
    const orders = await this.prisma.storeOrder.findMany({
      where: {
        // A venda de balcão não passa pelo quadro: fica no Caixa
        fulfillment: { not: 'COUNTER' },
        OR: [
          { status: { in: OPEN_STATUSES } },
          { status: 'AWAITING_PAYMENT', createdAt: { gte: new Date(Date.now() - UNPAID_TIMEOUT_MS) } },
          { status: { in: ['DELIVERED', 'CANCELLED'] }, updatedAt: { gte: start, lt: end } },
        ],
      },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    const couriers = await this.prisma.storeCourier.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    const settings = await this.config.settings();
    return {
      date: day,
      state: this.config.openState(settings),
      orders: orders.map((o) => this.adminView(o)),
      couriers: couriers.map((c) => ({ id: c.id, name: c.name, vehicle: c.vehicle, phone: c.phone })),
    };
  }

  async adminGet(id: string) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    return { ...this.adminView(order), payment: await this.payments.latestFor(id) };
  }

  async accept(id: string) {
    await this.transition(id, ['PLACED'], 'ACCEPTED', { acceptedAt: new Date() }, 'Pedido aceito: separando os itens', 'STORE');
    this.notifier.notify('ACCEPTED', id);
    return this.adminGet(id);
  }

  async ready(id: string) {
    const order = await this.transition(id, ['ACCEPTED'], 'READY', { readyAt: new Date() }, 'Pedido separado e pronto', 'STORE');
    if (order.fulfillment === 'PICKUP') this.notifier.notify('READY_PICKUP', id);
    return this.adminGet(id);
  }

  async dispatch(id: string, courierId: string | null) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    if (order.fulfillment !== 'DELIVERY') throw new BadRequestException('Pedido para retirada não sai para entrega.');
    const courier = courierId ? await this.prisma.storeCourier.findFirst({ where: { id: courierId, isActive: true } }) : null;
    if (courierId && !courier) throw new BadRequestException('Entregador não encontrado ou desativado.');
    const now = new Date();
    await this.transition(
      id,
      ['ACCEPTED', 'READY'],
      'OUT_FOR_DELIVERY',
      { dispatchedAt: now, readyAt: order.readyAt ?? now, courierId: courier?.id ?? null, arrivedAt: null },
      courier ? `Saiu para entrega com ${courier.name}` : 'Saiu para entrega',
      'STORE',
    );
    this.notifier.notify('OUT_FOR_DELIVERY', id);
    return this.adminGet(id);
  }

  async markArrived(id: string, actor: Actor) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    if (order.status !== 'OUT_FOR_DELIVERY') throw new BadRequestException('O pedido não está a caminho.');
    if (!order.arrivedAt) {
      await this.prisma.storeOrder.update({ where: { id }, data: { arrivedAt: new Date() } });
      await this.event(id, null, 'O entregador chegou ao endereço', actor);
      this.notifier.notify('ARRIVED', id);
    }
    return { success: true };
  }

  /**
   * Concluir: na entrega, o código de 4 dígitos do cliente (o dono pode concluir sem ele);
   * com bebida alcoólica, documento conferido. Pagamento na entrega fica registrado como recebido.
   */
  async deliver(id: string, input: StoreDeliverInput, actor: Actor, opts: { courierId?: string; userId?: string; canSkipCode?: boolean } = {}) {
    const { courierId, userId } = opts;
    const order = await this.prisma.storeOrder.findUnique({ where: { id } });
    if (!order || (courierId && order.courierId !== courierId)) throw new NotFoundException('Pedido não encontrado.');
    const from: StoreOrderStatus[] = order.fulfillment === 'PICKUP' ? ['READY', 'ACCEPTED'] : ['OUT_FOR_DELIVERY'];
    if (!from.includes(order.status)) {
      throw new BadRequestException(order.fulfillment === 'PICKUP' ? 'Separe o pedido antes de entregar no balcão.' : 'O pedido ainda não saiu para entrega.');
    }
    const skipCode = actor === 'STORE' && input.skipCode && Boolean(opts?.canSkipCode);
    if (order.fulfillment === 'DELIVERY' && !skipCode && input.code !== order.deliveryCode) {
      throw new BadRequestException('Código de entrega não confere. Peça ao cliente o código de 4 números que aparece no app dele.');
    }
    if (order.hasAgeRestricted && !input.documentChecked) {
      throw new BadRequestException('Confira um documento com foto do cliente (bebida alcoólica) e marque a conferência.');
    }
    const now = new Date();
    await this.transition(
      id,
      from,
      'DELIVERED',
      {
        deliveredAt: now,
        documentCheckedAt: order.hasAgeRestricted ? now : null,
        paidAt: order.paidAt ?? now,
        // A posição do entregador não fica guardada depois da entrega
        courierLat: null,
        courierLng: null,
        courierLocationAt: null,
      },
      order.fulfillment === 'PICKUP' ? 'Retirado no balcão' : skipCode ? 'Entregue (concluído pela loja)' : 'Entregue com o código do cliente',
      actor,
    );
    this.notifier.notify('DELIVERED', id);
    // Recebido agora (dinheiro ou maquininha): entra na conferência do caixa
    if (!order.paidAt) {
      const reason = `${order.fulfillment === 'PICKUP' ? 'Retirada' : 'Entrega'} ${order.code}${actor === 'COURIER' ? ' · recebido pelo entregador' : ''}`;
      const recorded = await this.register.recordAppOrder(order, reason, userId ?? null).catch((error) => {
        this.logger.error(`O pedido ${order.code} foi entregue, mas não entrou no caixa: ${(error as Error).message}`);
        return false;
      });
      if (!recorded && actor === 'STORE') return { success: true, message: `Pedido concluído, mas ${money(order.totalCents)} ficaram fora do caixa. Confira se ele está aberto.` };
    }
    return { success: true, message: 'Pedido concluído.' };
  }

  /**
   * Dono ou gerente muda a taxa de entrega de um pedido em aberto, para mais ou para menos (até zerar).
   * - A pagar na entrega: muda livre; o caixa recebe o total novo na entrega.
   * - Já pago pelo app: só baixa, e a diferença volta ao cliente pelo Pagar.me (aumentar exigiria cobrar de novo).
   * A troca só vale se a taxa ainda for a que a tela mostrou: dois cliques juntos não devolvem a diferença duas vezes.
   */
  async changeDeliveryFee(id: string, input: StoreDeliveryFeeInput, userId: string) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    if (order.fulfillment !== 'DELIVERY') throw new BadRequestException('Só pedido de entrega tem taxa de entrega.');
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') throw new BadRequestException('Pedido encerrado: a taxa de entrega não muda mais.');
    if (order.status === 'AWAITING_PAYMENT') {
      throw new BadRequestException('O cliente está pagando pelo app agora. Espere o pagamento confirmar para mudar a taxa.');
    }
    const fee = input.deliveryFeeCents;
    const before = order.deliveryFeeCents;
    if (fee === before) return { success: true, message: `A taxa de entrega já é ${money(fee)}.` };
    const paidOnline = Boolean(order.paidAt);
    if (paidOnline && fee > before) {
      throw new BadRequestException('O cliente já pagou pelo app: dá para baixar a taxa (a diferença volta para ele), mas não para aumentar.');
    }
    const totalCents = order.totalCents - before + fee;
    const moved = await this.prisma.storeOrder.updateMany({
      where: { id, deliveryFeeCents: before, status: { notIn: ['DELIVERED', 'CANCELLED', 'AWAITING_PAYMENT'] } },
      data: { deliveryFeeCents: fee, totalCents },
    });
    if (!moved.count) throw new ConflictException('O pedido mudou enquanto você editava. Abra de novo e confira a taxa.');

    let refunded = 0;
    if (paidOnline) {
      const diff = before - fee;
      const payment = await this.prisma.payment.findFirst({
        where: { provider: 'PAGARME', status: { in: ['PAID', 'PARTIALLY_REFUNDED'] }, order: { storeOrderId: id } },
        orderBy: { paidAt: 'asc' },
      });
      try {
        if (!payment || payment.amountCents - payment.refundedCents < diff) throw new BadRequestException('Não achei o pagamento pelo app deste pedido para devolver a diferença.');
        await this.pagarme.refund(payment.id, { amountCents: diff, reason: `Conveniência ${order.code}: taxa de entrega reduzida` }, userId);
        refunded = diff;
      } catch (error) {
        // Sem a devolução, a taxa volta a ser a de antes
        await this.prisma.storeOrder.updateMany({ where: { id, deliveryFeeCents: fee }, data: { deliveryFeeCents: before, totalCents: order.totalCents } });
        throw error;
      }
    }
    const why = input.reason ? ` (${input.reason})` : '';
    await this.event(
      id,
      null,
      `Taxa de entrega alterada pela loja: ${money(before)} → ${money(fee)}${why}${refunded ? ` · ${money(refunded)} devolvidos ao cliente pelo app` : ''}`,
      'STORE',
    );
    const shortChange = !paidOnline && order.changeForCents != null && order.changeForCents < totalCents;
    return {
      success: true,
      message:
        `Taxa de entrega: ${money(fee)}. Total do pedido: ${money(totalCents)}.` +
        (refunded ? ` ${money(refunded)} voltam ao cliente pelo app.` : '') +
        (shortChange ? ` Atenção: o cliente pediu troco para ${money(order.changeForCents!)}.` : ''),
    };
  }

  async storeCancel(id: string, reason: string, adminUserId: string) {
    return this.cancel(id, reason, 'STORE', adminUserId, ['AWAITING_PAYMENT', ...OPEN_STATUSES]);
  }

  /** Cancela, devolve o estoque e estorna o que foi pago pelo app */
  private async cancel(id: string, reason: string, actor: Actor, adminUserId: string | null, from: StoreOrderStatus[]) {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.storeOrder.updateMany({
        where: { id, status: { in: from } },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason.slice(0, 160), cancelledBy: actor, courierLat: null, courierLng: null, courierLocationAt: null },
      });
      if (!moved.count) throw new ConflictException('O pedido mudou de etapa. Atualize a tela.');
      const order = await tx.storeOrder.findUniqueOrThrow({ where: { id } });
      await this.catalog.returnToStock(tx, id, `Pedido ${order.code} cancelado`);
      await tx.storeOrderEvent.create({ data: { orderId: id, status: 'CANCELLED', message: `Cancelado: ${reason}`.slice(0, 200), actor } });
      return order;
    });
    const refund = await this.payments.refundOrder(id, `Conveniência ${cancelled.code} cancelado: ${reason}`.slice(0, 255), adminUserId);
    if (refund) await this.event(id, null, refund, 'SYSTEM');
    // Pedido que nem chegou a ser pago não gera aviso
    if (cancelled.placedAt) this.notifier.notify('CANCELLED', id, refund ?? undefined);
    return { success: true, message: `Pedido cancelado e itens devolvidos ao estoque.${refund ? ` ${refund}` : ''}` };
  }

  // ---------------------------------------------------------------- entregador (link próprio)

  async courierHome(token: string) {
    const courier = await this.config.courierByToken(token);
    const today = zonedTimeToUtc(toZonedDateString(new Date(), STORE_TIMEZONE), '00:00', STORE_TIMEZONE);
    const [active, delivered] = await Promise.all([
      this.prisma.storeOrder.findMany({ where: { courierId: courier.id, status: 'OUT_FOR_DELIVERY' }, include: ORDER_INCLUDE, orderBy: { dispatchedAt: 'asc' } }),
      this.prisma.storeOrder.findMany({
        where: { courierId: courier.id, status: 'DELIVERED', deliveredAt: { gte: today } },
        select: { code: true, deliveryFeeCents: true, deliveredAt: true, neighborhood: true, paymentMethod: true, totalCents: true },
        orderBy: { deliveredAt: 'desc' },
      }),
    ]);
    return {
      courier: { name: courier.name, vehicle: courier.vehicle },
      deliveries: active.map((o) => ({
        id: o.id,
        code: o.code,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        address: this.parseAddress(o.addressJson),
        items: o.items.map((i) => ({ name: i.name, unitLabel: i.unitLabel, quantity: i.quantity })),
        notes: o.notes,
        totalCents: o.totalCents,
        paymentMethod: o.paymentMethod,
        paid: Boolean(o.paidAt),
        changeForCents: o.changeForCents,
        hasAgeRestricted: o.hasAgeRestricted,
        arrivedAt: o.arrivedAt,
        dispatchedAt: o.dispatchedAt,
      })),
      today: {
        count: delivered.length,
        feesCents: delivered.reduce((sum, d) => sum + d.deliveryFeeCents, 0),
        // Dinheiro recebido nas entregas de hoje (para o acerto com a loja)
        cashCents: delivered.filter((d) => d.paymentMethod === 'CASH').reduce((sum, d) => sum + d.totalCents, 0),
        list: delivered,
      },
    };
  }

  async courierArrived(token: string, id: string) {
    const courier = await this.config.courierByToken(token);
    await this.assertCourierOrder(courier.id, id);
    return this.markArrived(id, 'COURIER');
  }

  async courierDeliver(token: string, id: string, input: StoreDeliverInput) {
    const courier = await this.config.courierByToken(token);
    return this.deliver(id, { code: input.code, documentChecked: input.documentChecked }, 'COURIER', { courierId: courier.id });
  }

  /** Não deu para entregar: o pedido volta para a loja decidir (tentar de novo ou cancelar) */
  async courierProblem(token: string, id: string, reason: string) {
    const courier = await this.config.courierByToken(token);
    await this.assertCourierOrder(courier.id, id);
    await this.transition(
      id,
      ['OUT_FOR_DELIVERY'],
      'READY',
      { courierId: null, dispatchedAt: null, arrivedAt: null, courierLat: null, courierLng: null, courierLocationAt: null },
      `Entrega não concluída (${courier.name}): ${reason}`,
      'COURIER',
    );
    return { success: true, message: 'Avisamos a loja. Volte com o pedido.' };
  }

  async courierLocation(token: string, input: CourierLocationInput) {
    const courier = await this.config.courierByToken(token);
    // Só pedidos a caminho guardam a posição (e só a última)
    await this.prisma.storeOrder.updateMany({
      where: { courierId: courier.id, status: 'OUT_FOR_DELIVERY' },
      data: { courierLat: input.lat, courierLng: input.lng, courierLocationAt: new Date() },
    });
    return { success: true };
  }

  private async assertCourierOrder(courierId: string, id: string) {
    const order = await this.prisma.storeOrder.findFirst({ where: { id, courierId } });
    if (!order) throw new NotFoundException('Entrega não encontrada.');
  }

  // ---------------------------------------------------------------- pagamento pelo app

  /** Pagamento confirmado: o pedido vai para a loja. Pix expirado: o pedido é cancelado e o estoque volta. */
  private async onPayment(storeOrderId: string, payment: Payment) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id: storeOrderId } });
    if (!order) return;
    if (payment.status === 'PAID' && order.status === 'AWAITING_PAYMENT') {
      const now = new Date();
      const moved = await this.prisma.storeOrder.updateMany({ where: { id: storeOrderId, status: 'AWAITING_PAYMENT' }, data: { status: 'PLACED', placedAt: now, paidAt: now } });
      if (moved.count) {
        await this.event(storeOrderId, 'PLACED', `Pagamento confirmado (${payment.method === 'PIX' ? 'Pix' : 'cartão'}) · pedido recebido`, 'SYSTEM');
        this.notifier.notify('PLACED', storeOrderId);
        return;
      }
      // Outro pagamento chegou junto e já confirmou o pedido: este cai na regra de pagamento repetido abaixo
      return this.onLatePayment(storeOrderId, payment);
    }
    if (payment.status === 'PAID' && order.status !== 'CANCELLED') return this.onLatePayment(storeOrderId, payment);
    // Pago depois de cancelado (Pix pago no último segundo): devolve o dinheiro
    if (['PAID', 'PARTIALLY_REFUNDED'].includes(payment.status) && order.status === 'CANCELLED') {
      const message = await this.payments.refundOrder(storeOrderId, `Conveniência ${order.code}: pago depois do cancelamento`, null);
      if (message) await this.event(storeOrderId, null, message, 'SYSTEM');
      return;
    }
    if (payment.status === 'EXPIRED' && order.status === 'AWAITING_PAYMENT') {
      await this.cancel(storeOrderId, 'Pix não pago no prazo', 'SYSTEM', null, ['AWAITING_PAYMENT']).catch(() => undefined);
      return;
    }
    if (payment.status === 'FAILED' && order.status === 'AWAITING_PAYMENT') {
      await this.event(storeOrderId, null, `Pagamento não aprovado${payment.failureReason ? `: ${payment.failureReason}` : ''}`, 'SYSTEM');
    }
    if (payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED') {
      await this.event(storeOrderId, null, `Estorno de ${money(payment.refundedCents)} confirmado pelo Pagar.me`, 'SYSTEM');
    }
  }

  /**
   * Pagamento online confirmado com o pedido já em andamento: o cliente pode ter pago duas vezes.
   * - Mais de um pagamento online confirmado: fica um só e os outros voltam ao cliente. Fica o que confirmou o
   *   pedido (mesmo meio do pedido) ou, sem isso, o primeiro pago. A escolha não depende da ordem em que os
   *   avisos chegam, então dois avisos ao mesmo tempo chegam à mesma conta e não devolvem os dois.
   * - Pedido já entregue e cobrado na entrega: devolve este.
   * - Trocou para pagar na entrega mas pagou o Pix antigo: o pedido passa a constar como pago, e o entregador não cobra.
   */
  private async onLatePayment(storeOrderId: string, payment: Payment) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id: storeOrderId } });
    if (!order || order.status === 'CANCELLED') return;
    if (order.status === 'DELIVERED' && !isOnlineStorePayment(order.paymentMethod)) {
      await this.refundRepeated(order, payment);
      return;
    }
    const paid = await this.prisma.payment.findMany({
      where: { provider: 'PAGARME', status: { in: ['PAID', 'PARTIALLY_REFUNDED'] }, order: { storeOrderId } },
      select: { id: true, method: true, paidAt: true },
    });
    const sorted = paid.sort((x, y) => (x.paidAt?.getTime() ?? 0) - (y.paidAt?.getTime() ?? 0) || x.id.localeCompare(y.id));
    const confirmedWith = order.paidAt && isOnlineStorePayment(order.paymentMethod) ? (order.paymentMethod === 'PIX_ONLINE' ? 'PIX' : 'CREDIT_CARD') : null;
    const keeper = sorted.find((p) => p.method === confirmedWith) ?? sorted[0];
    if (!keeper) return;
    for (const extra of sorted) if (extra.id !== keeper.id) await this.refundRepeated(order, extra);
    if (order.paidAt) return;
    const method = keeper.method === 'PIX' ? 'PIX_ONLINE' : 'CARD_ONLINE';
    const moved = await this.prisma.storeOrder.updateMany({
      where: { id: storeOrderId, paidAt: null, status: { notIn: ['DELIVERED', 'CANCELLED'] } },
      data: { paidAt: keeper.paidAt ?? new Date(), paymentMethod: method, changeForCents: null },
    });
    if (moved.count) {
      await this.event(storeOrderId, null, `${keeper.method === 'PIX' ? 'Pix' : 'Cartão'} pago pelo app depois da troca: o pedido já está pago, não cobre na entrega`, 'SYSTEM');
    }
  }

  /** Devolve um pagamento repetido (um de cada vez: dois avisos juntos não pedem o mesmo estorno duas vezes) */
  private async refundRepeated(order: { id: string; code: string }, payment: { id: string; method: string }) {
    if (this.refunding.has(payment.id)) return;
    this.refunding.add(payment.id);
    try {
      await this.pagarme.refund(payment.id, { reason: `Conveniência ${order.code}: pagamento repetido` }, null);
      await this.event(order.id, null, `Pagamento repetido (${payment.method === 'PIX' ? 'Pix' : 'cartão'}) devolvido ao cliente`, 'SYSTEM');
    } catch (error) {
      this.logger.error(`Pedido ${order.code}: pagamento repetido ${payment.id} não foi estornado: ${(error as Error).message}`);
      await this.event(order.id, null, 'Cliente pagou duas vezes: faça o estorno em Financeiro > Pagamentos online', 'SYSTEM');
    } finally {
      this.refunding.delete(payment.id);
    }
  }

  /** Rede de segurança: pedidos pelo app sem pagamento dentro do prazo são cancelados */
  private async expireUnpaid() {
    const stale = await this.prisma.storeOrder.findMany({
      where: { status: 'AWAITING_PAYMENT', createdAt: { lt: new Date(Date.now() - UNPAID_TIMEOUT_MS) } },
      select: { id: true },
      take: 20,
    });
    for (const { id } of stale) {
      await this.cancel(id, 'Pagamento não confirmado no prazo', 'SYSTEM', null, ['AWAITING_PAYMENT']).catch((error) =>
        this.logger.warn(`Não cancelou o pedido ${id} sem pagamento: ${(error as Error).message}`),
      );
    }
  }

  // ---------------------------------------------------------------- formatos

  private async customerView(o: FullOrder, detailed = true) {
    const base = o.acceptedAt ?? o.placedAt ?? o.createdAt;
    const location =
      o.status === 'OUT_FOR_DELIVERY' && o.courierLat != null && o.courierLng != null && o.courierLocationAt && Date.now() - o.courierLocationAt.getTime() < LOCATION_FRESH_MS
        ? { lat: o.courierLat, lng: o.courierLng, at: o.courierLocationAt }
        : null;
    return {
      id: o.id,
      code: o.code,
      status: o.status,
      statusLabel: storeStatusLabel(o.status, o.fulfillment),
      fulfillment: o.fulfillment,
      paymentMethod: o.paymentMethod,
      paid: Boolean(o.paidAt),
      changeForCents: o.changeForCents,
      address: this.parseAddress(o.addressJson),
      items: o.items.map((i) => ({ productId: i.productId, name: i.name, unitLabel: i.unitLabel, unitPriceCents: i.unitPriceCents, quantity: i.quantity, totalCents: i.totalCents })),
      subtotalCents: o.subtotalCents,
      discountCents: o.discountCents,
      deliveryFeeCents: o.deliveryFeeCents,
      deliveryDistanceKm: o.deliveryDistanceM != null ? Math.round(o.deliveryDistanceM / 100) / 10 : null,
      totalCents: o.totalCents,
      couponCode: o.couponCode,
      notes: o.notes,
      hasAgeRestricted: o.hasAgeRestricted,
      // O código só aparece para o dono do pedido, até a entrega
      deliveryCode: o.fulfillment === 'DELIVERY' && !['DELIVERED', 'CANCELLED'].includes(o.status) ? o.deliveryCode : null,
      eta: { minMinutes: o.etaMinMinutes, maxMinutes: o.etaMaxMinutes, from: new Date(base.getTime() + o.etaMinMinutes * 60_000), to: new Date(base.getTime() + o.etaMaxMinutes * 60_000) },
      timeline: {
        placedAt: o.placedAt,
        acceptedAt: o.acceptedAt,
        readyAt: o.readyAt,
        dispatchedAt: o.dispatchedAt,
        arrivedAt: o.arrivedAt,
        deliveredAt: o.deliveredAt,
        cancelledAt: o.cancelledAt,
      },
      events: o.events.map((e) => ({ status: e.status, message: e.message, at: e.createdAt })),
      courier: o.courier ? { name: o.courier.name.split(' ')[0], vehicle: o.courier.vehicle, phone: o.status === 'OUT_FOR_DELIVERY' ? o.courier.phone : null } : null,
      courierLocation: location,
      storeLocation: detailed && o.status === 'OUT_FOR_DELIVERY' ? await this.config.storeLocation() : null,
      cancelReason: o.cancelReason,
      canCancel: CUSTOMER_CANCELLABLE.includes(o.status),
      rating: o.rating,
      ratingComment: o.ratingComment,
      payment: detailed && isOnlineStorePayment(o.paymentMethod) ? await this.payments.latestFor(o.id) : null,
      createdAt: o.createdAt,
    };
  }

  private adminView(o: FullOrder) {
    return {
      id: o.id,
      code: o.code,
      status: o.status,
      statusLabel: storeStatusLabel(o.status, o.fulfillment),
      fulfillment: o.fulfillment,
      paymentMethod: o.paymentMethod,
      paid: Boolean(o.paidAt),
      changeForCents: o.changeForCents,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      address: this.parseAddress(o.addressJson),
      neighborhood: o.neighborhood,
      zoneName: o.zoneName,
      items: o.items.map((i) => ({ name: i.name, unitLabel: i.unitLabel, unitPriceCents: i.unitPriceCents, quantity: i.quantity, totalCents: i.totalCents, isAgeRestricted: i.isAgeRestricted })),
      subtotalCents: o.subtotalCents,
      discountCents: o.discountCents,
      deliveryFeeCents: o.deliveryFeeCents,
      deliveryDistanceKm: o.deliveryDistanceM != null ? Math.round(o.deliveryDistanceM / 100) / 10 : null,
      totalCents: o.totalCents,
      costCents: o.costCents,
      couponCode: o.couponCode,
      notes: o.notes,
      hasAgeRestricted: o.hasAgeRestricted,
      // O código de entrega fica só com o cliente: a equipe pede na hora (gerente ou dono pode concluir sem ele)
      etaMinMinutes: o.etaMinMinutes,
      etaMaxMinutes: o.etaMaxMinutes,
      courier: o.courier ? { id: o.courier.id, name: o.courier.name, phone: o.courier.phone } : null,
      courierLocationAt: o.courierLocationAt,
      createdAt: o.createdAt,
      placedAt: o.placedAt,
      acceptedAt: o.acceptedAt,
      readyAt: o.readyAt,
      dispatchedAt: o.dispatchedAt,
      arrivedAt: o.arrivedAt,
      deliveredAt: o.deliveredAt,
      cancelledAt: o.cancelledAt,
      cancelReason: o.cancelReason,
      cancelledBy: o.cancelledBy,
      rating: o.rating,
      ratingComment: o.ratingComment,
      events: o.events.map((e) => ({ status: e.status, message: e.message, actor: e.actor, at: e.createdAt })),
    };
  }

  private parseAddress(json: string | null) {
    if (!json) return null;
    try {
      return JSON.parse(json) as {
        label: string;
        street: string;
        number: string;
        complement: string | null;
        neighborhood: string;
        city: string;
        state: string;
        postalCode: string;
        referencePoint: string | null;
      };
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- apoio

  private async transition(id: string, from: StoreOrderStatus[], to: StoreOrderStatus, data: Prisma.StoreOrderUpdateManyMutationInput & { courierId?: string | null }, message: string, actor: Actor) {
    const { courierId, ...rest } = data;
    const moved = await this.prisma.storeOrder.updateMany({
      where: { id, status: { in: from } },
      data: { ...rest, status: to, ...(courierId !== undefined ? { courierId } : {}) },
    });
    if (!moved.count) {
      const exists = await this.prisma.storeOrder.findUnique({ where: { id }, select: { status: true } });
      if (!exists) throw new NotFoundException('Pedido não encontrado.');
      throw new ConflictException(`O pedido já está em "${storeStatusLabel(exists.status)}". Atualize a tela.`);
    }
    await this.event(id, to, message, actor);
    return this.prisma.storeOrder.findUniqueOrThrow({ where: { id } });
  }

  private event(orderId: string, status: StoreOrderStatus | null, message: string, actor: Actor) {
    return this.prisma.storeOrderEvent.create({ data: { orderId, status, message: message.slice(0, 200), actor } });
  }

  private deliveryCode(): string {
    for (;;) {
      const code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
      if (!TRIVIAL_CODES.has(code)) return code;
    }
  }
}
