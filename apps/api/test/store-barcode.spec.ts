import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import * as crypto from 'crypto';
import { StoreBarcodeSchema, StoreProductSchema, barcodeKey } from '@autowash/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteStoredFile } from '../src/common/utils/private-storage.util';
import { StoreBarcodeService, packageLabel, productName } from '../src/modules/store/store-barcode.service';
import { OPEN_FOOD_FACTS, StoreCatalogService } from '../src/modules/store/store-catalog.service';

describe('Código de barras no cadastro (loja e base mundial)', () => {
  const prisma = new PrismaService();
  const catalog = new StoreCatalogService(prisma);
  const barcodes = new StoreBarcodeService(prisma, catalog);
  const tag = crypto.randomBytes(3).toString('hex');
  // Começo 2 é de uso interno das lojas: nunca bate com produto de verdade
  const code = () => `2${crypto.randomInt(10 ** 11, 10 ** 12 - 1)}`;
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  let categoryId = '';
  let fetchMock: jest.SpyInstance;

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const product = (over: Record<string, unknown> = {}) =>
    StoreProductSchema.parse({ categoryId, name: `PRODUTO ${tag}`, priceCents: 500, trackStock: false, isActive: false, ...over });

  beforeAll(async () => {
    categoryId = (await prisma.storeCategory.create({ data: { name: `TESTE CODIGO ${tag}`, slug: `teste-codigo-${tag}`, isActive: false } })).id;
  });
  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('sem rede no teste'));
  });
  afterEach(() => fetchMock.mockRestore());
  afterAll(async () => {
    const rows = await prisma.storeProduct.findMany({ where: { categoryId }, select: { imageStorageKey: true } });
    for (const r of rows) await deleteStoredFile(r.imageStorageKey);
    await prisma.storeProduct.deleteMany({ where: { categoryId } });
    await prisma.storeCategory.delete({ where: { id: categoryId } });
    await prisma.$disconnect();
  });

  it('arruma o tamanho e o nome que vêm da base', () => {
    expect(['350ml', '2l', '1,5 L', '70cl', '330', '120 gr', '', undefined].map(packageLabel)).toEqual(['350 ml', '2 L', '1,5 L', '700 ml', null, '120 g', null, null]);
    expect(packageLabel('6 x 330 ml')).toBe('6 x 330 ml');
    expect(productName({ product_name: 'Beer', product_name_pt: 'Cerveja  Puro Malte', brands: 'Petra' })).toBe('Cerveja Puro Malte Petra');
    expect(productName({ product_name: 'Leite Condensado moça', brands: 'Nestlé, Moça' })).toBe('Leite Condensado moça');
    expect(productName({ brands: 'Baly' })).toBe('Baly');
    expect(productName({})).toBe('');
  });

  it('só aceita número de 8 a 14 dígitos', () => {
    expect(StoreBarcodeSchema.safeParse('78936683').success).toBe(true);
    for (const bad of ['1234567', '123456789012345', '../../etc', '7891a49010509']) expect(StoreBarcodeSchema.safeParse(bad).success).toBe(false);
  });

  it('código já cadastrado responde na hora, com ou sem o zero da frente, sem sair da loja', async () => {
    const upc = `${crypto.randomInt(10 ** 11, 2 * 10 ** 11)}`;
    const { product: saved } = await catalog.createProduct(product({ barcode: upc }), 'u');
    await expect(barcodes.lookup(`0${upc}`)).resolves.toMatchObject({ status: 'REGISTERED', product: { id: saved.id } });
    expect(barcodeKey(`0${upc}`)).toBe(upc);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(catalog.createProduct(product({ barcode: `0${upc}` }), 'u')).rejects.toThrow(ConflictException);
  });

  it('traz nome, tamanho e +18 da base; nunca traz preço', async () => {
    fetchMock.mockResolvedValue(
      json({ status: 1, product: { product_name_pt: 'Chopp', brands: 'Brahma', quantity: '350ml', categories_tags: ['en:beverages', 'en:alcoholic-beverages'], image_front_url: 'https://images.openfoodfacts.org/a.jpg' } }),
    );
    const found = await barcodes.lookup(code());
    expect(found).toEqual({ status: 'FOUND', name: 'Chopp Brahma', unitLabel: '350 ml', isAgeRestricted: true, hasPhoto: true, source: OPEN_FOOD_FACTS });
  });

  it('separa "não existe na base" de "base fora do ar"', async () => {
    fetchMock.mockResolvedValueOnce(json({ status: 0 }));
    await expect(barcodes.lookup(code())).resolves.toEqual({ status: 'UNKNOWN' });
    fetchMock.mockResolvedValueOnce(json({ status: 0 }, 404));
    await expect(barcodes.lookup(code())).resolves.toEqual({ status: 'UNKNOWN' });
    fetchMock.mockResolvedValueOnce(new Response('muitos pedidos', { status: 429 }));
    await expect(barcodes.lookup(code())).resolves.toEqual({ status: 'UNAVAILABLE' });
    await expect(barcodes.lookup(code())).resolves.toEqual({ status: 'UNAVAILABLE' });
  });

  it('foto pelo código: guarda com o crédito; a do dono tira o crédito', async () => {
    const { product: saved } = await catalog.createProduct(product({ barcode: code() }), 'u');
    fetchMock
      .mockResolvedValueOnce(json({ status: 1, product: { image_front_url: 'https://images.openfoodfacts.org/a.png' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(PNG)));
    const withPhoto = await barcodes.importPhoto(saved.id);
    expect(withPhoto.product).toMatchObject({ imageSource: OPEN_FOOD_FACTS, imageUrl: expect.stringContaining(saved.id) });
    const own = await catalog.setProductImage(saved.id, { buffer: PNG, size: PNG.length });
    expect(own.product.imageSource).toBeNull();
  });

  it('foto pelo código: recusa endereço de fora da base e avisa quando não há foto ou código', async () => {
    const { product: saved } = await catalog.createProduct(product({ barcode: code() }), 'u');
    fetchMock.mockResolvedValueOnce(json({ status: 1, product: { image_front_url: 'https://127.0.0.1/segredo.png' } }));
    await expect(barcodes.importPhoto(saved.id)).rejects.toThrow(NotFoundException);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(barcodes.importPhoto(saved.id)).rejects.toThrow(ServiceUnavailableException);
    const { product: noCode } = await catalog.createProduct(product({ name: `SEM CODIGO ${tag}` }), 'u');
    await expect(barcodes.importPhoto(noCode.id)).rejects.toThrow(BadRequestException);
  });
});
