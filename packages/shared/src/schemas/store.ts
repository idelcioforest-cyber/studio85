import { z } from 'zod';
import { RegisterSchema } from './auth';
import { STORE_COUNTER_PAYMENTS, STORE_FULFILLMENTS, STORE_PAYMENT_METHODS } from '../utils/store';

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const cents = (label: string) =>
  z.number({ error: `Informe ${label}` }).int(`${label} inválido`).min(0, `${label} não pode ser negativo`).max(100_000_000, `${label} muito alto`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use no máximo ${max} caracteres`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

// ---------------------------------------------------------------- cliente

export const StoreCartItemSchema = z.object({
  productId: z.string().uuid('Produto inválido'),
  quantity: z.number().int().min(1, 'Quantidade mínima de 1').max(99, 'Quantidade máxima de 99'),
});

/** Prévia do pedido: o servidor recalcula preços, taxa, desconto e o que impede a compra */
export const StoreQuoteSchema = z.object({
  items: z.array(StoreCartItemSchema).max(60, 'Sacola com itens demais'),
  fulfillment: z.enum(STORE_FULFILLMENTS, { error: 'Escolha entrega ou retirada' }),
  addressId: z.string().uuid('Endereço inválido').optional().nullable(),
  couponCode: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => (v ? v.toUpperCase() : null)),
});
export type StoreQuoteInput = z.infer<typeof StoreQuoteSchema>;

export const CreateStoreOrderSchema = StoreQuoteSchema.extend({
  items: z.array(StoreCartItemSchema).min(1, 'Sua sacola está vazia').max(60, 'Sacola com itens demais'),
  paymentMethod: z.enum(STORE_PAYMENT_METHODS, { error: 'Escolha a forma de pagamento' }),
  // Dinheiro: "troco para quanto?" (vazio = não precisa de troco)
  changeForCents: z.number().int().min(0).max(100_000_00).optional().nullable(),
  notes: optionalText(300),
  // Bebida alcoólica: declaração de maioridade e data de nascimento (se ainda não estiver no cadastro)
  ageConfirmed: z.boolean().optional(),
  birthDate: z.string().regex(DATE_REGEX, 'Data de nascimento inválida').optional().nullable(),
  // Pagamento pelo app: CPF e celular que ainda faltam no cadastro, pedidos na própria sacola
  cpf: RegisterSchema.shape.cpf.optional().nullable(),
  phone: RegisterSchema.shape.phone.optional().nullable(),
});
export type CreateStoreOrderInput = z.infer<typeof CreateStoreOrderSchema>;

export const StoreCancelSchema = z.object({
  reason: z.string().trim().min(3, 'Informe o motivo').max(160, 'Motivo com no máximo 160 caracteres'),
});
export type StoreCancelInput = z.infer<typeof StoreCancelSchema>;

export const StoreRatingSchema = z.object({
  rating: z.number().int().min(1, 'Dê de 1 a 5 estrelas').max(5, 'Dê de 1 a 5 estrelas'),
  comment: optionalText(300),
});
export type StoreRatingInput = z.infer<typeof StoreRatingSchema>;

// Trocar a forma de pagamento enquanto o pedido espera o pagamento pelo app (ex.: cartão recusado)
export const StoreChangePaymentSchema = z.object({
  paymentMethod: z.enum(STORE_PAYMENT_METHODS, { error: 'Escolha a forma de pagamento' }),
  changeForCents: z.number().int().min(0).max(100_000_00).optional().nullable(),
});
export type StoreChangePaymentInput = z.infer<typeof StoreChangePaymentSchema>;

// ---------------------------------------------------------------- dono

/** Com esta quantidade ou menos, o painel avisa para repor (igual para todos os produtos: o dono não configura) */
export const STORE_LOW_STOCK_UNITS = 2;

export const StoreProductSchema = z
  .object({
    categoryId: z.string().uuid('Escolha a categoria'),
    name: z.string().trim().min(2, 'Informe o nome do produto').max(100, 'Nome com no máximo 100 caracteres'),
    description: optionalText(500),
    unitLabel: optionalText(40),
    priceCents: cents('o preço').min(1, 'Informe o preço'),
    promoPriceCents: cents('o preço promocional').optional().nullable(),
    costCents: cents('o custo').optional().nullable(),
    barcode: z
      .string()
      .trim()
      .regex(/^\d{0,20}$/, 'Código de barras só com números')
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    maxPerOrder: z.number().int().min(1).max(99).optional().nullable(),
    trackStock: z.boolean().default(true),
    isCold: z.boolean().default(false),
    isAgeRestricted: z.boolean().default(false),
    isFeatured: z.boolean().default(false),
    isActive: z.boolean().default(true),
    tint: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida')
      .optional()
      .nullable(),
    // Só no cadastro: quantidade que já está na prateleira (vira uma entrada de estoque)
    initialStock: z.number().int().min(0).max(100_000).optional(),
    // Só na edição: quantidade contada agora, quando o dono muda o número (vira uma contagem no histórico do Estoque)
    stockCount: z.number().int().min(0).max(100_000).optional().nullable(),
  })
  .refine((p) => p.promoPriceCents == null || p.promoPriceCents < p.priceCents, {
    message: 'O preço promocional precisa ser menor que o preço normal',
    path: ['promoPriceCents'],
  });
export type StoreProductInput = z.infer<typeof StoreProductSchema>;

// Código lido na embalagem (EAN-8, UPC, EAN-13 ou GTIN-14)
export const StoreBarcodeSchema = z.string().trim().regex(/^\d{8,14}$/, 'O código de barras tem de 8 a 14 números');

export const StoreCategorySchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da categoria').max(60),
  icon: z.string().trim().max(30).default('package'),
  isActive: z.boolean().default(true),
});
export type StoreCategoryInput = z.infer<typeof StoreCategorySchema>;

export const StoreReorderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });
export type StoreReorderInput = z.infer<typeof StoreReorderSchema>;

/**
 * Estoque: entrada de mercadoria (soma), perda (tira) ou contagem (a quantidade informada vira o estoque).
 * Todo lançamento leva motivo e fica no histórico com quem fez.
 */
export const StoreStockMovementSchema = z
  .object({
    productId: z.string().uuid('Escolha o produto'),
    type: z.enum(['PURCHASE', 'LOSS', 'ADJUSTMENT'], { error: 'Escolha o tipo de lançamento' }),
    quantity: z.number({ error: 'Informe a quantidade' }).int('Quantidade inteira').min(0).max(100_000),
    unitCostCents: cents('o custo').optional().nullable(),
    reason: optionalText(160),
  })
  .refine((m) => m.type === 'ADJUSTMENT' || m.quantity > 0, { message: 'Informe uma quantidade maior que zero', path: ['quantity'] })
  .refine((m) => m.type !== 'LOSS' || Boolean(m.reason), { message: 'Diga o motivo da perda', path: ['reason'] });
export type StoreStockMovementInput = z.infer<typeof StoreStockMovementSchema>;

const km = (label: string) => z.number({ error: `Informe ${label}` }).min(0.5, `${label}: mínimo de 0,5 km`).max(50, `${label}: máximo de 50 km`);

/** Tele por distância de rua: faixas (até X km = R$), valor acima da última faixa e distância máxima opcional */
export const StoreDeliveryPricingSchema = z
  .object({
    bands: z
      .array(z.object({ upToKm: km('a distância da faixa'), feeCents: cents('o valor da faixa') }))
      .min(1, 'Informe pelo menos uma faixa')
      .max(5, 'No máximo 5 faixas'),
    beyondFeeCents: cents('o valor acima da última faixa'),
    maxKm: km('a distância máxima').optional().nullable(),
  })
  .refine((p) => p.bands.every((b, i) => i === 0 || b.upToKm > p.bands[i - 1].upToKm), {
    message: 'Coloque as faixas em ordem, da menor para a maior distância',
    path: ['bands'],
  })
  .refine((p) => p.maxKm == null || p.maxKm > p.bands[p.bands.length - 1].upToKm, {
    message: 'A distância máxima precisa ser maior que a última faixa',
    path: ['maxKm'],
  });
export type StoreDeliveryPricingInput = z.infer<typeof StoreDeliveryPricingSchema>;

export const StoreCourierSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do entregador').max(80),
  phone: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/\D/g, '') || null : null)),
  vehicle: optionalText(60),
  isActive: z.boolean().default(true),
});
export type StoreCourierInput = z.infer<typeof StoreCourierSchema>;

const StoreDayHoursSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    isOpen: z.boolean(),
    open: z.string().regex(TIME_REGEX, 'Horário inválido'),
    close: z.string().regex(TIME_REGEX, 'Horário inválido'),
  })
  .refine((d) => !d.isOpen || d.open !== d.close, { message: 'Abertura e fechamento iguais', path: ['close'] });

export const StoreSettingsSchema = z.object({
  storeName: z.string().trim().min(2).max(80),
  tagline: optionalText(160),
  isOpen: z.boolean(),
  // Desligado: a vitrine fica aberta (o cliente vê e monta a sacola), mas ninguém finaliza pedido ainda
  ordersEnabled: z.boolean().optional(),
  hours: z.array(StoreDayHoursSchema).length(7, 'Informe os 7 dias da semana'),
  deliveryEnabled: z.boolean(),
  pickupEnabled: z.boolean(),
  minOrderCents: cents('o pedido mínimo'),
  freeDeliveryAboveCents: cents('o valor para entrega grátis').optional().nullable(),
  preparationMinutes: z.number().int().min(0).max(120),
  acceptCash: z.boolean(),
  acceptCardOnDelivery: z.boolean(),
  acceptPixOnline: z.boolean(),
  acceptCardOnline: z.boolean(),
  legalName: optionalText(150),
  document: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/\D/g, '') || null : null)),
  // Posição da loja no mapa do acompanhamento (o dono pode usar a localização do celular na loja)
  storeLat: z.number().min(-90).max(90).optional().nullable(),
  storeLng: z.number().min(-180).max(180).optional().nullable(),
});
export type StoreSettingsInput = z.infer<typeof StoreSettingsSchema>;

/** Pausa: por alguns minutos ou até o fim do dia (minutes = null) */
export const StorePauseSchema = z.object({
  minutes: z.number().int().min(5).max(24 * 60).nullable(),
  reason: optionalText(120),
});
export type StorePauseInput = z.infer<typeof StorePauseSchema>;

export const StoreCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,40}$/, 'Use de 3 a 40 letras, números, - ou _ (sem espaço)'),
    description: optionalText(255),
    discountType: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
    discountValue: z.number().int().min(0).max(100_000_00),
    freeDelivery: z.boolean().default(false),
    minOrderCents: cents('o pedido mínimo').default(0),
    maxDiscountCents: cents('o desconto máximo').optional().nullable(),
    maxRedemptionsGlobal: z.number().int().min(1).max(1_000_000).optional().nullable(),
    maxRedemptionsPerUser: z.number().int().min(1).max(1000).default(1),
    firstOrderOnly: z.boolean().default(false),
    startsAt: z.string().regex(DATE_REGEX).optional().nullable(),
    endsAt: z.string().regex(DATE_REGEX).optional().nullable(),
    isActive: z.boolean().default(true),
  })
  .refine((c) => c.discountValue > 0 || c.freeDelivery, { message: 'Dê um desconto ou marque entrega grátis', path: ['discountValue'] })
  .refine((c) => c.discountType !== 'PERCENTAGE' || c.discountValue <= 100, { message: 'Percentual de no máximo 100%', path: ['discountValue'] })
  .refine((c) => !c.startsAt || !c.endsAt || c.startsAt <= c.endsAt, { message: 'O fim precisa ser depois do início', path: ['endsAt'] });
export type StoreCouponInput = z.infer<typeof StoreCouponSchema>;

export const StoreDispatchSchema = z.object({ courierId: z.string().uuid('Escolha o entregador').nullable() });
export type StoreDispatchInput = z.infer<typeof StoreDispatchSchema>;

/** Concluir: o código do cliente (o dono pode concluir sem ele) e a conferência do documento (+18) */
export const StoreDeliverSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'O código tem 4 números')
    .optional()
    .nullable(),
  documentChecked: z.boolean().optional(),
  skipCode: z.boolean().optional(),
});
export type StoreDeliverInput = z.infer<typeof StoreDeliverSchema>;

/** Dono ou gerente muda a taxa de entrega de um pedido em aberto (até zerar) */
export const StoreDeliveryFeeSchema = z.object({
  deliveryFeeCents: z
    .number({ error: 'Informe a taxa de entrega' })
    .int('Taxa de entrega inválida')
    .min(0, 'A taxa de entrega não pode ser negativa')
    .max(50_000, 'Taxa de entrega: no máximo R$ 500,00'),
  reason: optionalText(120),
});
export type StoreDeliveryFeeInput = z.infer<typeof StoreDeliveryFeeSchema>;

export const CourierProblemSchema = z.object({ reason: z.string().trim().min(3, 'Diga o que aconteceu').max(160) });
export type CourierProblemInput = z.infer<typeof CourierProblemSchema>;

export const CourierLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional(),
});
export type CourierLocationInput = z.infer<typeof CourierLocationSchema>;

export const StoreDashboardQuerySchema = z.object({
  period: z.enum(['today', '7d', '30d', 'month']).default('7d'),
});
export type StoreDashboardQueryInput = z.infer<typeof StoreDashboardQuerySchema>;

export const StoreOrdersQuerySchema = z.object({
  date: z.string().regex(DATE_REGEX).optional(),
});
export type StoreOrdersQueryInput = z.infer<typeof StoreOrdersQuerySchema>;

// ---------------------------------------------------------------- caixa (balcão)

/** Teto de um valor digitado no caixa: pega o zero a mais antes de virar diferença no fechamento */
const registerCents = (label: string) => z.number({ error: `Informe ${label}` }).int(`${label} inválido`).max(5_000_000, `${label} muito alto: confira os zeros`);

export const StoreRegisterOpenSchema = z.object({ openingCents: registerCents('o fundo de troco').min(0, 'O fundo de troco não pode ser negativo') });
export type StoreRegisterOpenInput = z.infer<typeof StoreRegisterOpenSchema>;

/** Reforço de troco (entra) ou retirada de dinheiro (sai); a retirada pede o motivo */
export const StoreRegisterMovementSchema = z
  .object({
    type: z.enum(['SUPPLY', 'WITHDRAWAL'], { error: 'Escolha reforço ou retirada' }),
    amountCents: registerCents('o valor').min(1, 'Informe o valor'),
    reason: optionalText(160),
  })
  .refine((m) => m.type !== 'WITHDRAWAL' || (m.reason ?? '').length >= 3, { message: 'Diga para que foi a retirada', path: ['reason'] });
export type StoreRegisterMovementInput = z.infer<typeof StoreRegisterMovementSchema>;

export const StoreRegisterCloseSchema = z.object({
  countedCents: registerCents('o dinheiro contado').min(0, 'O dinheiro contado não pode ser negativo'),
  note: optionalText(300),
});
export type StoreRegisterCloseInput = z.infer<typeof StoreRegisterCloseSchema>;

export const StoreCounterSaleSchema = z.object({
  // Gerado na tela: repetir o envio (clique duplo, internet caindo) não registra a venda duas vezes
  saleId: z.string().uuid('Venda inválida'),
  items: z.array(StoreCartItemSchema).min(1, 'Coloque um produto na venda').max(100, 'Venda com itens demais'),
  paymentMethod: z.enum(STORE_COUNTER_PAYMENTS, { error: 'Escolha a forma de pagamento' }),
  // Total mostrado ao cliente: se o preço mudou no meio da venda, o servidor avisa em vez de cobrar diferente
  expectedTotalCents: z.number().int().min(0),
  discountCents: cents('o desconto').default(0),
  // Dinheiro: quanto o cliente entregou (para o troco)
  receivedCents: registerCents('o valor recebido').min(0).optional().nullable(),
  ageConfirmed: z.boolean().optional(),
});
export type StoreCounterSaleInput = z.infer<typeof StoreCounterSaleSchema>;
