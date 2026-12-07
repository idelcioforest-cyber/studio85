/**
 * Conveniência: regras usadas no site e no servidor (horário da loja, preço efetivo, etapas do pedido).
 */

export const STORE_TIMEZONE = 'America/Sao_Paulo';

export const STORE_ORDER_STATUSES = [
  'AWAITING_PAYMENT',
  'PLACED',
  'ACCEPTED',
  'READY',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type StoreOrderStatus = (typeof STORE_ORDER_STATUSES)[number];

export const STORE_PAYMENT_METHODS = ['PIX_ONLINE', 'CARD_ONLINE', 'CASH', 'CARD_ON_DELIVERY'] as const;
export type StorePaymentMethod = (typeof STORE_PAYMENT_METHODS)[number];

/** Formas de pagamento no balcão, pelo caixa (a maquininha e o Pix são os da loja, fora do app) */
export const STORE_COUNTER_PAYMENTS = ['CASH', 'PIX_COUNTER', 'DEBIT_COUNTER', 'CREDIT_COUNTER'] as const;
export type StoreCounterPayment = (typeof STORE_COUNTER_PAYMENTS)[number];
export type StoreSalePayment = StorePaymentMethod | StoreCounterPayment;

export const STORE_FULFILLMENTS = ['DELIVERY', 'PICKUP'] as const;
export type StoreFulfillment = (typeof STORE_FULFILLMENTS)[number];

/** Por onde a venda saiu: os dois jeitos do app e o balcão */
export type StoreSaleChannel = StoreFulfillment | 'COUNTER';
export const storeChannelLabels: Record<StoreSaleChannel, string> = { DELIVERY: 'Entrega', PICKUP: 'Retirada', COUNTER: 'Balcão' };

export const storePaymentLabels: Record<StoreSalePayment, string> = {
  PIX_ONLINE: 'Pix pelo app',
  CARD_ONLINE: 'Cartão pelo app',
  CASH: 'Dinheiro',
  CARD_ON_DELIVERY: 'Cartão na maquininha',
  PIX_COUNTER: 'Pix no balcão',
  DEBIT_COUNTER: 'Débito no balcão',
  CREDIT_COUNTER: 'Crédito no balcão',
};

/** Pago pelo app: o pedido só vai para a loja depois que o pagamento é confirmado */
export const isOnlineStorePayment = (method: StoreSalePayment) => method === 'PIX_ONLINE' || method === 'CARD_ONLINE';

/** Etapa do pedido em palavras do cliente (na retirada algumas etapas mudam) */
export function storeStatusLabel(status: StoreOrderStatus, fulfillment: StoreSaleChannel = 'DELIVERY'): string {
  switch (status) {
    case 'AWAITING_PAYMENT':
      return 'Aguardando pagamento';
    case 'PLACED':
      return 'Pedido recebido';
    case 'ACCEPTED':
      return 'Separando seu pedido';
    case 'READY':
      return fulfillment === 'PICKUP' ? 'Pronto para retirada' : 'Pronto, aguardando o entregador';
    case 'OUT_FOR_DELIVERY':
      return 'Saiu para entrega';
    case 'DELIVERED':
      return fulfillment === 'COUNTER' ? 'Vendido no balcão' : fulfillment === 'PICKUP' ? 'Retirado' : 'Entregue';
    case 'CANCELLED':
      return 'Cancelado';
  }
}

/** Motivos de cancelamento pela loja (a pesquisa mostrou que o motivo deve ser obrigatório) */
export const STORE_CANCEL_REASONS = [
  'Item em falta',
  'Sem entregador disponível',
  'Endereço fora da área ou não encontrado',
  'Cliente menor de idade ou sem documento',
  'Cliente pediu para cancelar',
  'Loja fechando',
] as const;

/** Problemas que o entregador informa quando não consegue concluir */
export const COURIER_PROBLEM_REASONS = [
  'Cliente ausente',
  'Endereço não encontrado',
  'Cliente sem documento (bebida alcoólica)',
  'Cliente recusou o pedido',
] as const;

/** Preço cobrado: o promocional quando existe e é menor que o normal */
export function effectiveStorePrice(product: { priceCents: number; promoPriceCents?: number | null }): number {
  return product.promoPriceCents != null && product.promoPriceCents > 0 && product.promoPriceCents < product.priceCents
    ? product.promoPriceCents
    : product.priceCents;
}

// ---------------------------------------------------------------- tele por distância

/** Posição do Studio 85 (Rua Amapá, 16 · Cavalhada), usada enquanto o dono não marca a posição exata em Ajustes */
export const DEFAULT_STORE_LOCATION = { lat: -30.10705, lng: -51.22195 } as const;

/** Faixa da tele: até tantos km (de rua) custa tanto */
export interface DeliveryBand {
  upToKm: number;
  feeCents: number;
}

/** Valores da tele: faixas, valor acima da última faixa e distância máxima (null = sem limite) */
export interface DeliveryPricing {
  bands: DeliveryBand[];
  beyondFeeCents: number;
  maxKm: number | null;
}

export const DEFAULT_DELIVERY_PRICING: DeliveryPricing = { bands: [{ upToKm: 3, feeCents: 500 }], beyondFeeCents: 900, maxKm: null };

/** Valor da tele para a distância de rua em km; null quando passa da distância máxima */
export function deliveryFeeForDistance(distanceKm: number, pricing: DeliveryPricing): number | null {
  if (pricing.maxKm != null && distanceKm > pricing.maxKm) return null;
  const band = [...pricing.bands].sort((a, b) => a.upToKm - b.upToKm).find((b) => distanceKm <= b.upToKm);
  return band ? band.feeCents : pricing.beyondFeeCents;
}

/** "800 m", "3 km", "3,4 km" */
export function formatKm(km: number): string {
  if (km < 1) return `${Math.max(100, Math.round((km * 1000) / 100) * 100)} m`;
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(Math.round(km * 10) / 10)} km`;
}

/** Nome de bairro para comparação: sem acento, minúsculo e sem espaços sobrando */
export function normalizeNeighborhood(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface StoreDayHours {
  dayOfWeek: number; // 0 = domingo
  isOpen: boolean;
  open: string; // HH:MM
  close: string; // HH:MM (antes do "open" = fecha depois da meia-noite)
}

export const DEFAULT_STORE_HOURS: StoreDayHours[] = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
  dayOfWeek,
  isOpen: true,
  open: dayOfWeek === 0 ? '10:00' : '09:00',
  close: dayOfWeek === 0 ? '20:00' : '23:00',
}));

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Dia da semana e minutos do dia no fuso da loja */
export function shopClock(now: Date = new Date(), timeZone = STORE_TIMEZONE): { dayOfWeek: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  const dayOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { dayOfWeek, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

export interface StoreOpenState {
  open: boolean;
  // OPEN | CLOSED_HOURS (fora do horário) | PAUSED (pausa do dono) | CLOSED_OWNER (loja desligada)
  reason: 'OPEN' | 'CLOSED_HOURS' | 'PAUSED' | 'CLOSED_OWNER';
  closesAt: string | null;
  // Próxima abertura em palavras: "hoje às 18:00", "amanhã às 09:00", "sábado às 10:00"
  opensLabel: string | null;
  pausedUntil: string | null;
}

/**
 * A loja está aberta agora? Considera a chave geral do dono, a pausa e o horário do dia
 * (inclusive horário que passa da meia-noite, como 18:00–02:00).
 */
export function storeOpenState(
  input: { isOpen: boolean; pausedUntil?: Date | string | null; hours: StoreDayHours[] },
  now: Date = new Date(),
  timeZone = STORE_TIMEZONE,
): StoreOpenState {
  const { dayOfWeek, minutes } = shopClock(now, timeZone);
  const day = (d: number) => input.hours.find((h) => h.dayOfWeek === ((d % 7) + 7) % 7);

  // Aberto pelo horário de hoje ou pelo final (depois da meia-noite) do horário de ontem
  let closesAt: string | null = null;
  const today = day(dayOfWeek);
  const yesterday = day(dayOfWeek - 1);
  if (today?.isOpen) {
    const o = toMin(today.open);
    const c = toMin(today.close);
    if (c > o ? minutes >= o && minutes < c : minutes >= o) closesAt = today.close;
  }
  if (!closesAt && yesterday?.isOpen) {
    const o = toMin(yesterday.open);
    const c = toMin(yesterday.close);
    if (c <= o && minutes < c) closesAt = yesterday.close;
  }

  const opensLabel = (): string | null => {
    for (let offset = 0; offset < 8; offset++) {
      const d = day(dayOfWeek + offset);
      if (!d?.isOpen) continue;
      if (offset === 0 && toMin(d.open) <= minutes) continue;
      const when = offset === 0 ? 'hoje' : offset === 1 ? 'amanhã' : WEEKDAYS[(dayOfWeek + offset) % 7];
      return `${when} às ${d.open}`;
    }
    return null;
  };

  const pausedUntil = input.pausedUntil ? new Date(input.pausedUntil) : null;
  if (!input.isOpen) return { open: false, reason: 'CLOSED_OWNER', closesAt: null, opensLabel: null, pausedUntil: null };
  if (pausedUntil && pausedUntil.getTime() > now.getTime()) {
    const time = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(pausedUntil);
    return { open: false, reason: 'PAUSED', closesAt: null, opensLabel: closesAt ? `hoje às ${time}` : opensLabel(), pausedUntil: pausedUntil.toISOString() };
  }
  if (!closesAt) return { open: false, reason: 'CLOSED_HOURS', closesAt: null, opensLabel: opensLabel(), pausedUntil: null };
  return { open: true, reason: 'OPEN', closesAt, opensLabel: null, pausedUntil: null };
}

/** Idade completa em anos numa data (AAAA-MM-DD) */
export function ageOn(birthDate: string, today: Date = new Date(), timeZone = STORE_TIMEZONE): number {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const local = new Intl.DateTimeFormat('en-CA', { timeZone }).format(today);
  const [ty, tm, td] = local.split('-').map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

/** Código de barras sem os zeros da frente: o leitor pode mandar o mesmo código com ou sem eles (UPC e EAN-13) */
export const barcodeKey = (code: string) => code.trim().replace(/^0+/, '');

/** As formas em que o mesmo código pode estar gravado */
export const barcodeVariants = (code: string) => {
  const key = barcodeKey(code);
  return [...new Set([code.trim(), key, key.padStart(8, '0'), key.padStart(12, '0'), key.padStart(13, '0'), key.padStart(14, '0')])];
};
