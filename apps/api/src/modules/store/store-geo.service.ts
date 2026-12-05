import { Injectable, Logger } from '@nestjs/common';
import { normalizeNeighborhood } from '@autowash/shared';

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** De onde veio a posição: o número da casa, o trecho do CEP ou o meio da rua */
export type GeoSource = 'ADDRESS' | 'CEP' | 'STREET';

export interface RouteInfo {
  distanceM: number;
  durationS: number;
  /** true quando os serviços de rota não responderam e a distância foi estimada pela linha reta */
  estimated: boolean;
}

export interface AddressForGeo {
  street: string;
  number: string;
  city: string;
  state: string;
  postalCode: string;
}

const USER_AGENT = 'Studio85-Conveniencia/1.0 (+https://studio85poa.com.br)';
const CACHE_MAX = 1000;
const MISS_TTL_MS = 10 * 60_000;
// Caminho de rua costuma ser uns 35% maior que a linha reta; moto na cidade a uns 25 km/h
const DETOUR_FACTOR = 1.35;
const FALLBACK_SPEED_KMH = 25;
const ROUTERS = ['https://router.project-osrm.org/route/v1/driving', 'https://routing.openstreetmap.de/routed-car/route/v1/driving'];
// Cota grátis do AwesomeAPI estourada (hospedagem compartilhada divide o IP): descansa antes de tentar de novo
const AWESOME_REST_MS = 30 * 60_000;

/** Chave do endereço: muda quando rua, número, CEP ou cidade mudam (aí a posição é buscada de novo) */
export function addressGeoKey(a: AddressForGeo): string {
  return [a.street, a.number, a.postalCode.replace(/\D/g, ''), a.city, a.state].map((v) => normalizeNeighborhood(v ?? '')).join('|').slice(0, 255);
}

/** Distância em linha reta (metros) */
export function straightLineM(a: GeoPoint, b: GeoPoint): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Mapas gratuitos para calcular a tele da conveniência.
 * - Posição do endereço: OpenStreetMap (Nominatim) com o número da casa. Sem o número no mapa, usa o trecho do CEP
 *   (AwesomeAPI), que em Porto Alegre cobre um pedaço da rua; por último, o meio da rua no OpenStreetMap.
 *   As coordenadas do BrasilAPI não são usadas: em Porto Alegre chegam a errar 5 km (Teresópolis caía no Centro).
 * - Distância de rua: OSRM (rotas do OpenStreetMap), com um servidor reserva. Se os dois falharem, linha reta
 *   com 35% a mais.
 * Tudo fica guardado em memória, e o Nominatim recebe no máximo uma consulta por segundo (regra de uso dele).
 */
@Injectable()
export class StoreGeoService {
  private readonly logger = new Logger(StoreGeoService.name);
  private readonly places = new Map<string, { value: (GeoPoint & { source: GeoSource }) | null; at: number }>();
  private readonly ceps = new Map<string, { value: GeoPoint | null; at: number }>();
  private readonly routes = new Map<string, RouteInfo>();
  private nominatimQueue: Promise<unknown> = Promise.resolve();
  private lastNominatimAt = 0;
  private awesomeRestUntil = 0;

  /** Posição do endereço de entrega */
  async locateAddress(address: AddressForGeo): Promise<(GeoPoint & { source: GeoSource }) | null> {
    const key = addressGeoKey(address);
    const cached = this.fresh(this.places, key);
    if (cached !== undefined) return cached;

    const city = address.city || 'Porto Alegre';
    const state = address.state || 'RS';
    let found: (GeoPoint & { source: GeoSource }) | null = null;
    const withNumber = await this.nominatim(`${address.number} ${address.street}`, city, state);
    if (withNumber?.hasHouseNumber) found = { lat: withNumber.lat, lng: withNumber.lng, source: 'ADDRESS' };
    if (!found) {
      const cep = await this.locateCep(address.postalCode);
      if (cep) found = { ...cep, source: 'CEP' };
    }
    if (!found && withNumber) found = { lat: withNumber.lat, lng: withNumber.lng, source: 'STREET' };
    if (!found) {
      const street = await this.nominatim(address.street, city, state);
      if (street) found = { lat: street.lat, lng: street.lng, source: 'STREET' };
    }
    this.remember(this.places, key, found);
    return found;
  }

  /**
   * Posição do CEP: o trecho de rua do AwesomeAPI e, se ele não responder, a rua do CEP no OpenStreetMap
   * (street vem da consulta do CEP; sem ela, não dá para localizar)
   */
  async locateCep(raw: string, street?: { street: string | null; city: string | null; state: string | null }): Promise<GeoPoint | null> {
    const cep = raw.replace(/\D/g, '');
    if (cep.length !== 8) return null;
    const cached = this.fresh(this.ceps, cep);
    if (cached !== undefined) return cached;

    let found: GeoPoint | null = null;
    if (Date.now() >= this.awesomeRestUntil) {
      const awesome = await this.fetchJson<{ lat?: string; lng?: string }>(`https://cep.awesomeapi.com.br/json/${cep}`, (status) => {
        if (status === 429) {
          this.awesomeRestUntil = Date.now() + AWESOME_REST_MS;
          this.logger.warn('AwesomeAPI sem cota agora; o CEP é localizado pela rua no OpenStreetMap por 30 minutos.');
        }
      });
      found = this.point(awesome?.lat, awesome?.lng);
    }
    if (!found && street?.street) {
      const onMap = await this.nominatim(street.street, street.city || 'Porto Alegre', street.state || 'RS');
      if (onMap) found = { lat: onMap.lat, lng: onMap.lng };
    }
    this.remember(this.ceps, cep, found);
    return found;
  }

  /** Distância e tempo de rua entre dois pontos */
  async route(from: GeoPoint, to: GeoPoint): Promise<RouteInfo> {
    const key = [from.lat, from.lng, to.lat, to.lng].map((n) => n.toFixed(5)).join(',');
    const cached = this.routes.get(key);
    if (cached) return cached;

    for (const base of ROUTERS) {
      const data = await this.fetchJson<{ code?: string; routes?: { distance?: number; duration?: number }[] }>(
        `${base}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`,
      );
      const best = data?.code === 'Ok' ? data.routes?.[0] : undefined;
      if (best && Number.isFinite(best.distance) && Number.isFinite(best.duration)) {
        const info: RouteInfo = { distanceM: Math.round(best.distance!), durationS: Math.round(best.duration!), estimated: false };
        if (this.routes.size >= CACHE_MAX) this.routes.delete(this.routes.keys().next().value as string);
        this.routes.set(key, info);
        return info;
      }
    }
    // Sem rota agora: estimativa pela linha reta (não fica guardada, para tentar a rota de novo depois)
    const distanceM = Math.round(straightLineM(from, to) * DETOUR_FACTOR);
    this.logger.warn('Serviços de rota sem resposta; tele calculada pela linha reta com margem.');
    return { distanceM, durationS: Math.round((distanceM / 1000 / FALLBACK_SPEED_KMH) * 3600), estimated: true };
  }

  // ---------------------------------------------------------------- internos

  private async nominatim(street: string, city: string, state: string): Promise<(GeoPoint & { hasHouseNumber: boolean }) | null> {
    const run = async () => {
      const wait = this.lastNominatimAt + 1100 - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastNominatimAt = Date.now();
      const params = new URLSearchParams({ format: 'jsonv2', addressdetails: '1', limit: '1', countrycodes: 'br', street, city, state });
      const data = await this.fetchJson<{ lat?: string; lon?: string; address?: { house_number?: string } }[]>(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`,
      );
      const first = Array.isArray(data) ? data[0] : undefined;
      const point = this.point(first?.lat, first?.lon);
      return point ? { ...point, hasHouseNumber: Boolean(first?.address?.house_number) } : null;
    };
    const result = this.nominatimQueue.then(run, run);
    this.nominatimQueue = result.catch(() => undefined);
    return result;
  }

  private point(lat: string | number | undefined, lng: string | number | undefined): GeoPoint | null {
    const la = Number(lat);
    const lo = Number(lng);
    // Só aceita posições dentro do Brasil (evita "0,0" e respostas trocadas)
    if (!Number.isFinite(la) || !Number.isFinite(lo) || la > 6 || la < -34 || lo > -34 || lo < -74) return null;
    return { lat: la, lng: lo };
  }

  private fresh<T>(cache: Map<string, { value: T | null; at: number }>, key: string): T | null | undefined {
    const hit = cache.get(key);
    if (!hit) return undefined;
    // Endereço não encontrado é tentado de novo depois de alguns minutos (o serviço pode ter falhado)
    if (hit.value === null && Date.now() - hit.at > MISS_TTL_MS) return undefined;
    return hit.value;
  }

  private remember<T>(cache: Map<string, { value: T | null; at: number }>, key: string, value: T | null) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, { value, at: Date.now() });
  }

  private async fetchJson<T>(url: string, onError?: (status: number) => void): Promise<T | null> {
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, Referer: 'https://studio85poa.com.br/' }, signal: AbortSignal.timeout(6000) });
      if (!response.ok) {
        onError?.(response.status);
        return null;
      }
      return (await response.json()) as T;
    } catch (error) {
      this.logger.debug(`Mapa sem resposta (${new URL(url).host}): ${(error as Error).message}`);
      return null;
    }
  }
}
