import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Beer,
  Wine,
  CupSoda,
  Zap,
  Snowflake,
  Popcorn,
  IceCream,
  Gift,
  Car,
  ShoppingBasket,
  Package,
  Flame,
  Cookie,
  Coffee,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { StoreDayHours, StoreFulfillment, StoreOrderStatus, StoreOpenState, StorePaymentMethod } from '@autowash/shared';
import { api } from './api';
import { track } from './analytics';

// ---------------------------------------------------------------- tipos

export interface StoreInfo {
  storeName: string;
  tagline: string | null;
  state: StoreOpenState;
  /** Desligado: a vitrine fica aberta, mas o pedido ainda não pode ser finalizado */
  ordersEnabled: boolean;
  hours: StoreDayHours[];
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  minOrderCents: number;
  freeDeliveryAboveCents: number | null;
  preparationMinutes: number;
  delivery: {
    minFeeCents: number;
    maxFeeCents: number;
    etaMinMinutes: number;
    etaMaxMinutes: number;
    bands: { upToKm: number; feeCents: number }[];
    beyondFeeCents: number;
    maxKm: number | null;
  } | null;
  payments: { cash: boolean; cardOnDelivery: boolean; pixOnline: boolean; cardOnline: boolean };
  legalName: string | null;
  document: string | null;
}

export interface StoreProduct {
  id: string;
  categoryId: string;
  categorySlug: string;
  icon: string;
  name: string;
  description: string | null;
  unitLabel: string | null;
  priceCents: number;
  listPriceCents: number | null;
  isCold: boolean;
  isAgeRestricted: boolean;
  isFeatured: boolean;
  tint: string | null;
  imageUrl: string | null;
  soldOut: boolean;
  lowStock: boolean;
  maxQuantity: number;
}

export interface StoreCategory {
  id: string;
  name: string;
  slug: string;
  icon: string;
  products: StoreProduct[];
}

export interface StoreCatalog {
  categories: StoreCategory[];
  bestSellerIds: string[];
  // Alguma foto na vitrine veio do Open Food Facts (a licença pede o crédito)
  openFoodFactsPhotos?: boolean;
}

export interface QuoteLine {
  productId: string;
  name: string;
  unitLabel: string | null;
  imageUrl: string | null;
  icon: string;
  tint: string | null;
  unitPriceCents: number;
  listPriceCents: number | null;
  requested: number;
  quantity: number;
  totalCents: number;
  isAgeRestricted: boolean;
  isCold: boolean;
  issue: 'UNAVAILABLE' | 'SOLD_OUT' | 'REDUCED' | null;
}

export interface StoreQuote {
  lines: QuoteLine[];
  subtotalCents: number;
  discountCents: number;
  deliveryFeeCents: number;
  zoneFeeCents: number;
  totalCents: number;
  freeDeliveryAboveCents: number | null;
  missingForFreeDeliveryCents: number | null;
  coupon: { code: string; valid: boolean; message: string } | null;
  zone: { name: string; etaMinMinutes: number; etaMaxMinutes: number } | null;
  fulfillment: StoreFulfillment;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  hasAgeRestricted: boolean;
  needsBirthDate: boolean;
  needsCpf: boolean;
  needsPhone: boolean;
  paymentMethods: StorePaymentMethod[];
  issues: { code: string; message: string }[];
  canOrder: boolean;
}

export interface StoreAddress {
  label: string;
  street: string;
  number: string;
  complement: string | null;
  neighborhood: string;
  city: string;
  state: string;
  postalCode: string;
  referencePoint: string | null;
}

export interface OnlinePayment {
  id: string;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED' | 'PARTIALLY_REFUNDED' | 'DISPUTED';
  method: 'PIX' | 'CREDIT_CARD';
  amountCents: number;
  customerFeeCents: number;
  failureReason: string | null;
  card: { brand: string | null; last4: string } | null;
  pix: { qrCode: string; qrCodeImage: string; expiresAt: string } | null;
}

export interface StoreOrder {
  id: string;
  code: string;
  status: StoreOrderStatus;
  statusLabel: string;
  fulfillment: StoreFulfillment;
  paymentMethod: StorePaymentMethod;
  paid: boolean;
  changeForCents: number | null;
  address: StoreAddress | null;
  items: { productId: string | null; name: string; unitLabel: string | null; unitPriceCents: number; quantity: number; totalCents: number }[];
  subtotalCents: number;
  discountCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  couponCode: string | null;
  notes: string | null;
  hasAgeRestricted: boolean;
  deliveryCode: string | null;
  eta: { minMinutes: number; maxMinutes: number; from: string; to: string };
  timeline: {
    placedAt: string | null;
    acceptedAt: string | null;
    readyAt: string | null;
    dispatchedAt: string | null;
    arrivedAt: string | null;
    deliveredAt: string | null;
    cancelledAt: string | null;
  };
  events: { status: StoreOrderStatus | null; message: string; at: string }[];
  courier: { name: string; vehicle: string | null; phone: string | null } | null;
  courierLocation: { lat: number; lng: number; at: string } | null;
  storeLocation: { lat: number; lng: number } | null;
  cancelReason: string | null;
  canCancel: boolean;
  rating: number | null;
  ratingComment: string | null;
  payment: OnlinePayment | null;
  createdAt: string;
}

// ---------------------------------------------------------------- consultas

export function useStoreInfo() {
  return useQuery({ queryKey: ['store', 'info'], queryFn: () => api<StoreInfo>('/store/info'), refetchInterval: 60_000 });
}

export function useStoreCatalog() {
  return useQuery({ queryKey: ['store', 'catalog'], queryFn: () => api<StoreCatalog>('/store/catalog'), staleTime: 30_000 });
}

// ---------------------------------------------------------------- ícones das categorias

const ICONS: Record<string, LucideIcon> = {
  beer: Beer,
  wine: Wine,
  'cup-soda': CupSoda,
  zap: Zap,
  snowflake: Snowflake,
  popcorn: Popcorn,
  'ice-cream': IceCream,
  gift: Gift,
  car: Car,
  'shopping-basket': ShoppingBasket,
  flame: Flame,
  cookie: Cookie,
  coffee: Coffee,
  sparkles: Sparkles,
  package: Package,
};
export const CATEGORY_ICON_KEYS = Object.keys(ICONS);
export const categoryIcon = (key: string | null | undefined): LucideIcon => ICONS[key ?? ''] ?? Package;

// ---------------------------------------------------------------- sacola (no aparelho)

const CART_KEY = 'studio85_store_cart';
export interface CartItem {
  productId: string;
  quantity: number;
}

let cart: CartItem[] = readCart();
const listeners = new Set<() => void>();

function readCart(): CartItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((i) => typeof i?.productId === 'string' && Number.isInteger(i?.quantity) && i.quantity > 0) : [];
  } catch {
    return [];
  }
}

function writeCart(next: CartItem[]) {
  cart = next;
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(next));
  } catch {
    // armazenamento indisponível: a sacola continua só nesta aba
  }
  listeners.forEach((l) => l());
}

// Outra aba mexeu na sacola: acompanha
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === CART_KEY) {
      cart = readCart();
      listeners.forEach((l) => l());
    }
  });
}

export const cartActions = {
  set(productId: string, quantity: number) {
    const q = Math.max(0, Math.min(99, Math.floor(quantity)));
    // Mantém a ordem em que os itens entraram na sacola
    const exists = cart.some((i) => i.productId === productId);
    if (q === 0) writeCart(cart.filter((i) => i.productId !== productId));
    else writeCart(exists ? cart.map((i) => (i.productId === productId ? { ...i, quantity: q } : i)) : [...cart, { productId, quantity: q }]);
  },
  add(productId: string, by = 1, max = 99) {
    const current = cart.find((i) => i.productId === productId)?.quantity ?? 0;
    this.set(productId, Math.min(max, current + by));
    // Medição anônima: pôs produto na sacola (a sacola é só do cliente; a equipe vende pelo caixa)
    track('store_add');
  },
  clear() {
    writeCart([]);
  },
  replace(items: CartItem[]) {
    writeCart(items.filter((i) => i.quantity > 0));
  },
};

export function useCart(): CartItem[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => cart,
    () => cart,
  );
}

export const cartCount = (items: CartItem[]) => items.reduce((sum, i) => sum + i.quantity, 0);

// ---------------------------------------------------------------- maioridade (+18)

const AGE_KEY = 'studio85_age_ok';
export function ageConfirmedHere(): boolean {
  try {
    return localStorage.getItem(AGE_KEY) === '1';
  } catch {
    return false;
  }
}
export function confirmAgeHere() {
  try {
    localStorage.setItem(AGE_KEY, '1');
  } catch {
    // ignora
  }
}

// ---------------------------------------------------------------- formatos

export const minutesRange = (min: number, max: number) => `${min}–${max} min`;

/** Horário da loja em palavras: 00:00 vira "meia-noite" (a conveniência fecha à meia-noite) */
export const hourLabel = (time: string) => (time === '00:00' || time === '24:00' ? 'meia-noite' : time);

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/**
 * Horário da semana numa linha, juntando dias seguidos iguais (semana começando na segunda):
 * "Seg a Sáb 09:00 à meia-noite · Dom 10:00 à meia-noite"
 */
export function storeHoursSummary(hours: StoreDayHours[]): string {
  const order = [1, 2, 3, 4, 5, 6, 0];
  const text = (h: StoreDayHours | undefined) =>
    h?.isOpen ? `${h.open} ${hourLabel(h.close) === 'meia-noite' ? 'à meia-noite' : `às ${h.close}`}` : 'fechado';
  const rows: { first: number; last: number; text: string }[] = [];
  for (const dow of order) {
    const t = text(hours.find((h) => h.dayOfWeek === dow));
    const prev = rows[rows.length - 1];
    if (prev && prev.text === t) prev.last = dow;
    else rows.push({ first: dow, last: dow, text: t });
  }
  return rows
    .map((r) => `${r.first === r.last ? WEEKDAY_SHORT[r.first] : `${WEEKDAY_SHORT[r.first]} a ${WEEKDAY_SHORT[r.last]}`} ${r.text}`)
    .join(' · ');
}

/** Todos os dias abertos fecham à meia-noite? (vira o selo "aberta até a meia-noite") */
export const closesAtMidnight = (hours: StoreDayHours[]) => hours.some((h) => h.isOpen) && hours.filter((h) => h.isOpen).every((h) => hourLabel(h.close) === 'meia-noite');

export function clockTime(iso: string | Date): string {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
}

export function addressLine(a: StoreAddress | null): string {
  if (!a) return '';
  return `${a.street}, ${a.number}${a.complement ? ` · ${a.complement}` : ''} · ${a.neighborhood}`;
}

/** Texto para busca: sem acento e em minúsculas */
export const foldText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
