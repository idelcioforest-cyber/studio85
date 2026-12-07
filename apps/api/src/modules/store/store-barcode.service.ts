import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { barcodeVariants } from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { MAX_PRODUCT_IMAGE_BYTES, OPEN_FOOD_FACTS, StoreCatalogService } from './store-catalog.service';

const BASE_URL = 'https://world.openfoodfacts.org/api/v2/product';
const PHOTO_HOST = 'images.openfoodfacts.org';
const USER_AGENT = 'LojaConveniencia/1.0';

interface OpenFoodFactsProduct {
  product_name?: string;
  product_name_pt?: string;
  brands?: string;
  quantity?: string;
  categories_tags?: string[];
  image_front_url?: string;
}

export type BarcodeLookup =
  | { status: 'REGISTERED'; product: { id: string; name: string; unitLabel: string | null } }
  | { status: 'FOUND'; name: string; unitLabel: string | null; isAgeRestricted: boolean; hasPhoto: boolean; source: string }
  | { status: 'UNKNOWN' }
  | { status: 'UNAVAILABLE' };

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const clean = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

/** "350ml" vira "350 ml", "2l" vira "2 L" e "70cl" vira "700 ml". Número sem unidade não diz o tamanho. */
export function packageLabel(quantity: unknown): string | null {
  const text = clean(quantity);
  const m = text.match(/^(\d+(?:[.,]\d+)?)\s*(ml|cl|l|lt|litros?|g|gr|kg)\.?$/i);
  if (!m) return /[a-z]/i.test(text) ? text.slice(0, 40) : null;
  const unit = m[2].toLowerCase();
  const value = Number(m[1].replace(',', '.'));
  if (unit === 'cl') return `${Math.round(value * 10)} ml`;
  const label = unit === 'ml' || unit === 'kg' ? unit : unit.startsWith('l') ? 'L' : 'g';
  return `${String(value).replace('.', ',')} ${label}`;
}

/** Nome em português quando existe, com a marca no fim se ela não aparece no nome */
export function productName(p: OpenFoodFactsProduct): string {
  const name = clean(p.product_name_pt) || clean(p.product_name);
  const brands = clean(p.brands).split(',').map((b) => b.trim()).filter(Boolean);
  if (!name) return (brands[0] ?? '').slice(0, 100);
  const known = brands.length === 0 || brands.some((b) => fold(name).includes(fold(b)));
  return (known ? name : `${name} ${brands[0]}`).slice(0, 100).trim();
}

/**
 * Leitura do código de barras no cadastro: primeiro procura na própria loja; depois na base mundial
 * Open Food Facts, que dá nome, tamanho e foto (preço não existe em base nenhuma: é o do dono).
 */
@Injectable()
export class StoreBarcodeService {
  private readonly logger = new Logger(StoreBarcodeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: StoreCatalogService,
  ) {}

  async lookup(code: string): Promise<BarcodeLookup> {
    const product = await this.prisma.storeProduct.findFirst({
      where: { barcode: { in: barcodeVariants(code) } },
      select: { id: true, name: true, unitLabel: true },
    });
    if (product) return { status: 'REGISTERED', product };
    let found: OpenFoodFactsProduct | null;
    try {
      found = await this.fetchProduct(code);
    } catch (error) {
      this.logger.warn(`Base de códigos de barras fora do ar: ${(error as Error).message}`);
      return { status: 'UNAVAILABLE' };
    }
    const name = found ? productName(found) : '';
    if (!found || !name) return { status: 'UNKNOWN' };
    return {
      status: 'FOUND',
      name,
      unitLabel: packageLabel(found.quantity),
      isAgeRestricted: (found.categories_tags ?? []).includes('en:alcoholic-beverages'),
      hasPhoto: this.photoUrl(found) !== null,
      source: OPEN_FOOD_FACTS,
    };
  }

  /** Põe no produto a foto da base mundial, pelo código já gravado nele (o endereço nunca vem do navegador) */
  async importPhoto(productId: string) {
    const product = await this.prisma.storeProduct.findUnique({ where: { id: productId }, select: { barcode: true } });
    if (!product) throw new NotFoundException('Produto não encontrado.');
    if (!product.barcode) throw new BadRequestException('Coloque o código de barras no produto para buscar a foto.');
    let buffer: Buffer;
    try {
      const found = await this.fetchProduct(product.barcode);
      const url = found && this.photoUrl(found);
      if (!url) throw new NotFoundException('A base mundial não tem foto deste código.');
      buffer = await this.download(url);
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.logger.warn(`Foto pelo código de barras falhou: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Não deu para buscar a foto agora. Tente de novo ou envie a sua.');
    }
    return this.catalog.setProductImage(productId, { buffer, size: buffer.length }, OPEN_FOOD_FACTS);
  }

  private async fetchProduct(code: string): Promise<OpenFoodFactsProduct | null> {
    const fields = 'product_name,product_name_pt,brands,quantity,categories_tags,image_front_url';
    const response = await fetch(`${BASE_URL}/${encodeURIComponent(code)}.json?fields=${fields}`, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`resposta ${response.status}`);
    const body = (await response.json()) as { status?: number; product?: OpenFoodFactsProduct };
    return body.status === 1 && body.product ? body.product : null;
  }

  private photoUrl(p: OpenFoodFactsProduct): string | null {
    try {
      const url = new URL(p.image_front_url ?? '');
      return url.protocol === 'https:' && url.hostname === PHOTO_HOST ? url.href : null;
    } catch {
      return null;
    }
  }

  private async download(url: string): Promise<Buffer> {
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`foto com resposta ${response.status}`);
    if (Number(response.headers.get('content-length') ?? 0) > MAX_PRODUCT_IMAGE_BYTES) throw new Error('foto grande demais');
    return Buffer.from(await response.arrayBuffer());
  }
}
