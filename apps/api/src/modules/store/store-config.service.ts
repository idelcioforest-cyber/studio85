import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Address, StoreSettings } from '@prisma/client';
import * as crypto from 'crypto';
import {
  DEFAULT_DELIVERY_PRICING,
  DEFAULT_STORE_HOURS,
  DEFAULT_STORE_LOCATION,
  DeliveryBand,
  DeliveryPricing,
  StoreCourierInput,
  StoreDayHours,
  StoreDeliveryPricingInput,
  StorePauseInput,
  StoreSettingsInput,
  deliveryFeeForDistance,
  storeOpenState,
  STORE_TIMEZONE,
} from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { zonedTimeToUtc, toZonedDateString, addDays } from '../../common/utils/timezone.util';
import { GeoPoint, StoreGeoService, addressGeoKey } from './store-geo.service';

export interface CepInfo {
  postalCode: string;
  street: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  lat: number | null;
  lng: number | null;
}

const CEP_CACHE_MAX = 500;

/** Tele calculada para um ponto: distância de rua, valor e tempo de trajeto (sem a separação) */
export interface DeliveryQuote {
  distanceM: number;
  distanceKm: number;
  served: boolean;
  feeCents: number | null;
  travelMinMinutes: number;
  travelMaxMinutes: number;
  maxKm: number | null;
  estimated: boolean;
}

export const hashCourierToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * Configuração da conveniência: horário, pausa, tele por distância, entregadores e CEP.
 */
@Injectable()
export class StoreConfigService {
  private readonly logger = new Logger(StoreConfigService.name);
  private readonly cepCache = new Map<string, CepInfo | null>();

  constructor(
    private prisma: PrismaService,
    private geo: StoreGeoService,
  ) {}

  /** Configuração da loja (criada com o padrão na primeira vez) */
  async settings(): Promise<StoreSettings> {
    const current = await this.prisma.storeSettings.findFirst();
    if (current) return current;
    return this.prisma.storeSettings.create({
      data: { hoursJson: JSON.stringify(DEFAULT_STORE_HOURS), tagline: 'Bebida gelada, gelo e petiscos na sua porta' },
    });
  }

  hoursOf(settings: StoreSettings): StoreDayHours[] {
    try {
      const parsed = JSON.parse(settings.hoursJson) as StoreDayHours[];
      return Array.isArray(parsed) && parsed.length === 7 ? parsed : DEFAULT_STORE_HOURS;
    } catch {
      return DEFAULT_STORE_HOURS;
    }
  }

  openState(settings: StoreSettings, now = new Date()) {
    return storeOpenState({ isOpen: settings.isOpen, pausedUntil: settings.pausedUntil, hours: this.hoursOf(settings) }, now);
  }

  /** Dados que o dono edita (o painel mostra a situação calculada junto) */
  async adminSettings() {
    const s = await this.settings();
    return { ...this.settingsDto(s), state: this.openState(s), pauseReason: s.pauseReason };
  }

  settingsDto(s: StoreSettings) {
    return {
      storeName: s.storeName,
      tagline: s.tagline,
      isOpen: s.isOpen,
      ordersEnabled: s.ordersEnabled,
      pausedUntil: s.pausedUntil,
      hours: this.hoursOf(s),
      deliveryEnabled: s.deliveryEnabled,
      pickupEnabled: s.pickupEnabled,
      minOrderCents: s.minOrderCents,
      freeDeliveryAboveCents: s.freeDeliveryAboveCents,
      preparationMinutes: s.preparationMinutes,
      acceptCash: s.acceptCash,
      acceptCardOnDelivery: s.acceptCardOnDelivery,
      acceptPixOnline: s.acceptPixOnline,
      acceptCardOnline: s.acceptCardOnline,
      legalName: s.legalName,
      document: s.document,
      storeLat: s.storeLat,
      storeLng: s.storeLng,
    };
  }

  async updateSettings(input: StoreSettingsInput) {
    const s = await this.settings();
    const hours = [...input.hours].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
    if (new Set(hours.map((h) => h.dayOfWeek)).size !== 7) throw new BadRequestException('Informe cada dia da semana uma vez.');
    if (!input.deliveryEnabled && !input.pickupEnabled) throw new BadRequestException('Deixe ligada a entrega, a retirada ou as duas.');
    if (!input.acceptCash && !input.acceptCardOnDelivery && !input.acceptPixOnline && !input.acceptCardOnline) {
      throw new BadRequestException('Deixe pelo menos uma forma de pagamento ligada.');
    }
    const updated = await this.prisma.storeSettings.update({
      where: { id: s.id },
      data: {
        storeName: input.storeName,
        tagline: input.tagline,
        isOpen: input.isOpen,
        ...(input.ordersEnabled != null ? { ordersEnabled: input.ordersEnabled } : {}),
        hoursJson: JSON.stringify(hours),
        deliveryEnabled: input.deliveryEnabled,
        pickupEnabled: input.pickupEnabled,
        minOrderCents: input.minOrderCents,
        freeDeliveryAboveCents: input.freeDeliveryAboveCents || null,
        preparationMinutes: input.preparationMinutes,
        acceptCash: input.acceptCash,
        acceptCardOnDelivery: input.acceptCardOnDelivery,
        acceptPixOnline: input.acceptPixOnline,
        acceptCardOnline: input.acceptCardOnline,
        legalName: input.legalName,
        document: input.document,
        ...(input.storeLat != null && input.storeLng != null ? { storeLat: input.storeLat, storeLng: input.storeLng } : {}),
        // Ligar a loja pela chave geral tira a pausa
        ...(input.isOpen && !s.isOpen ? { pausedUntil: null, pauseReason: null } : {}),
      },
    });
    return { success: true, message: 'Configurações da loja salvas.', settings: { ...this.settingsDto(updated), state: this.openState(updated) } };
  }

  /** Pausa: alguns minutos ou até o fim do dia */
  async pause(input: StorePauseInput) {
    const s = await this.settings();
    const until =
      input.minutes != null
        ? new Date(Date.now() + input.minutes * 60_000)
        : zonedTimeToUtc(addDays(toZonedDateString(new Date(), STORE_TIMEZONE), 1), '00:00', STORE_TIMEZONE);
    const updated = await this.prisma.storeSettings.update({ where: { id: s.id }, data: { pausedUntil: until, pauseReason: input.reason } });
    return { success: true, message: 'Loja pausada: novos pedidos não entram até lá.', state: this.openState(updated) };
  }

  async resume() {
    const s = await this.settings();
    const updated = await this.prisma.storeSettings.update({ where: { id: s.id }, data: { pausedUntil: null, pauseReason: null, isOpen: true } });
    return { success: true, message: 'Loja aberta para pedidos.', state: this.openState(updated) };
  }

  /**
   * Posição da loja no mapa (definida pelo dono em Ajustes). O CEP não serve: para muitos CEPs o
   * serviço devolve o centro da cidade, o que colocaria a loja no lugar errado.
   */
  async storeLocation(): Promise<GeoPoint> {
    return this.storePoint(await this.settings());
  }

  /** Posição marcada pelo dono, ou a da Rua Amapá, 16 enquanto ele não marca */
  storePoint(s: StoreSettings): GeoPoint {
    return s.storeLat != null && s.storeLng != null ? { lat: s.storeLat, lng: s.storeLng } : { ...DEFAULT_STORE_LOCATION };
  }

  // ---------------------------------------------------------------- tele por distância

  /** Valores da tele (faixas, acima da última e distância máxima) */
  deliveryPricing(s: StoreSettings): DeliveryPricing {
    let bands: DeliveryBand[] = [];
    try {
      const parsed = JSON.parse(s.deliveryBandsJson) as DeliveryBand[];
      bands = Array.isArray(parsed) ? parsed.filter((b) => Number.isFinite(b?.upToKm) && Number.isInteger(b?.feeCents)) : [];
    } catch {
      bands = [];
    }
    if (!bands.length) bands = DEFAULT_DELIVERY_PRICING.bands;
    return { bands: bands.sort((a, b) => a.upToKm - b.upToKm), beyondFeeCents: s.deliveryBeyondFeeCents, maxKm: s.deliveryMaxKm };
  }

  async adminDeliveryPricing() {
    const s = await this.settings();
    return { ...this.deliveryPricing(s), storeLocation: this.storePoint(s), storeLocationIsDefault: s.storeLat == null || s.storeLng == null };
  }

  async updateDeliveryPricing(input: StoreDeliveryPricingInput) {
    const s = await this.settings();
    await this.prisma.storeSettings.update({
      where: { id: s.id },
      data: { deliveryBandsJson: JSON.stringify(input.bands), deliveryBeyondFeeCents: input.beyondFeeCents, deliveryMaxKm: input.maxKm ?? null },
    });
    return { success: true, message: 'Valores da tele salvos.', pricing: await this.adminDeliveryPricing() };
  }

  /** Tele até um ponto: distância de rua a partir da loja, valor pela faixa e tempo de trajeto */
  async deliveryQuoteFor(point: GeoPoint, settings?: StoreSettings): Promise<DeliveryQuote> {
    const s = settings ?? (await this.settings());
    const pricing = this.deliveryPricing(s);
    const route = await this.geo.route(this.storePoint(s), point);
    const distanceKm = Math.round(route.distanceM / 100) / 10;
    const feeCents = deliveryFeeForDistance(route.distanceM / 1000, pricing);
    const travelMinMinutes = Math.max(5, Math.ceil(route.durationS / 60));
    return {
      distanceM: route.distanceM,
      distanceKm,
      served: feeCents != null,
      feeCents,
      travelMinMinutes,
      travelMaxMinutes: travelMinMinutes + 15,
      maxKm: pricing.maxKm,
      estimated: route.estimated,
    };
  }

  /** Resumo para a vitrine: faixa de valores e um tempo geral (o tempo certo sai pelo endereço) */
  deliverySummary(s: StoreSettings) {
    const pricing = this.deliveryPricing(s);
    const fees = [...pricing.bands.map((b) => b.feeCents), pricing.beyondFeeCents];
    return {
      minFeeCents: Math.min(...fees),
      maxFeeCents: Math.max(...fees),
      etaMinMinutes: s.preparationMinutes + 5,
      etaMaxMinutes: s.preparationMinutes + 30,
      bands: pricing.bands,
      beyondFeeCents: pricing.beyondFeeCents,
      maxKm: pricing.maxKm,
    };
  }

  /** Posição do endereço de entrega, guardada no próprio endereço até ele mudar */
  async locateAddress(address: Address): Promise<GeoPoint | null> {
    const key = addressGeoKey(address);
    if (address.geoKey === key && address.lat != null && address.lng != null) return { lat: address.lat, lng: address.lng };
    const found = await this.geo.locateAddress(address);
    if (!found) return null;
    await this.prisma.address.update({ where: { id: address.id }, data: { lat: found.lat, lng: found.lng, geoKey: key } }).catch(() => undefined);
    return { lat: found.lat, lng: found.lng };
  }

  /** Posição do CEP (para o "entregamos no seu CEP?" da vitrine) */
  async locateCep(cep: string, known?: { lat: number | null; lng: number | null }): Promise<GeoPoint | null> {
    return (await this.geo.locateCep(cep)) ?? (known?.lat != null && known?.lng != null ? { lat: known.lat, lng: known.lng } : null);
  }

  // ---------------------------------------------------------------- entregadores

  async couriers() {
    const couriers = await this.prisma.storeCourier.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
    const today = zonedTimeToUtc(toZonedDateString(new Date(), STORE_TIMEZONE), '00:00', STORE_TIMEZONE);
    const delivered = await this.prisma.storeOrder.groupBy({
      by: ['courierId'],
      where: { status: 'DELIVERED', deliveredAt: { gte: today }, courierId: { not: null } },
      _count: { _all: true },
      _sum: { deliveryFeeCents: true },
    });
    const active = await this.prisma.storeOrder.groupBy({
      by: ['courierId'],
      where: { status: 'OUT_FOR_DELIVERY', courierId: { not: null } },
      _count: { _all: true },
    });
    return couriers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      vehicle: c.vehicle,
      isActive: c.isActive,
      onRoute: active.find((a) => a.courierId === c.id)?._count._all ?? 0,
      deliveredToday: delivered.find((d) => d.courierId === c.id)?._count._all ?? 0,
      feesToday: delivered.find((d) => d.courierId === c.id)?._sum.deliveryFeeCents ?? 0,
    }));
  }

  /** Cadastro do entregador: devolve o link de acesso uma única vez (só o hash fica guardado) */
  async createCourier(input: StoreCourierInput) {
    const token = crypto.randomBytes(24).toString('base64url');
    const courier = await this.prisma.storeCourier.create({
      data: { name: input.name, phone: input.phone, vehicle: input.vehicle, isActive: input.isActive, tokenHash: hashCourierToken(token) },
    });
    return { success: true, courier: { id: courier.id, name: courier.name }, token };
  }

  async updateCourier(id: string, input: StoreCourierInput) {
    const exists = await this.prisma.storeCourier.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Entregador não encontrado.');
    await this.prisma.storeCourier.update({ where: { id }, data: { name: input.name, phone: input.phone, vehicle: input.vehicle, isActive: input.isActive } });
    return { success: true };
  }

  /** Novo link: o antigo para de funcionar na hora */
  async regenerateCourierLink(id: string) {
    const exists = await this.prisma.storeCourier.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Entregador não encontrado.');
    const token = crypto.randomBytes(24).toString('base64url');
    await this.prisma.storeCourier.update({ where: { id }, data: { tokenHash: hashCourierToken(token) } });
    return { success: true, token };
  }

  async courierByToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new NotFoundException('Link de entregador inválido.');
    const courier = await this.prisma.storeCourier.findUnique({ where: { tokenHash: hashCourierToken(token) } });
    if (!courier || !courier.isActive) throw new NotFoundException('Link de entregador inválido ou desativado.');
    return courier;
  }

  // ---------------------------------------------------------------- CEP

  /**
   * Endereço pelo CEP: BrasilAPI (traz coordenadas quando tem) e, se falhar, ViaCEP.
   * Guardado em memória para não repetir consultas.
   */
  async lookupCep(raw: string): Promise<CepInfo | null> {
    const cep = raw.replace(/\D/g, '');
    if (cep.length !== 8) throw new BadRequestException('CEP com 8 números.');
    if (this.cepCache.has(cep)) return this.cepCache.get(cep)!;

    let info: CepInfo | null = null;
    try {
      const data = await this.fetchJson<{
        street?: string;
        neighborhood?: string;
        city?: string;
        state?: string;
        location?: { coordinates?: { latitude?: string; longitude?: string } };
      }>(`https://brasilapi.com.br/api/cep/v2/${cep}`);
      if (data?.city) {
        const lat = Number(data.location?.coordinates?.latitude);
        const lng = Number(data.location?.coordinates?.longitude);
        info = {
          postalCode: cep,
          street: data.street || null,
          neighborhood: data.neighborhood || null,
          city: data.city || null,
          state: data.state || null,
          lat: Number.isFinite(lat) && lat !== 0 ? lat : null,
          lng: Number.isFinite(lng) && lng !== 0 ? lng : null,
        };
      }
    } catch (error) {
      this.logger.debug(`BrasilAPI sem resposta para o CEP ${cep}: ${(error as Error).message}`);
    }
    if (!info) {
      try {
        const data = await this.fetchJson<{ erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string }>(
          `https://viacep.com.br/ws/${cep}/json/`,
        );
        if (data && !data.erro && data.localidade) {
          info = { postalCode: cep, street: data.logradouro || null, neighborhood: data.bairro || null, city: data.localidade, state: data.uf || null, lat: null, lng: null };
        }
      } catch (error) {
        this.logger.debug(`ViaCEP sem resposta para o CEP ${cep}: ${(error as Error).message}`);
      }
    }
    if (this.cepCache.size >= CEP_CACHE_MAX) this.cepCache.delete(this.cepCache.keys().next().value as string);
    this.cepCache.set(cep, info);
    return info;
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'Studio85-Conveniencia/1.0' }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    return (await response.json()) as T;
  }
}
