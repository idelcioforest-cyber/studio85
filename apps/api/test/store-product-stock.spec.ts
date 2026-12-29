import * as crypto from 'crypto';
import { STORE_LOW_STOCK_UNITS, StoreProductSchema } from '@autowash/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { StoreCatalogService } from '../src/modules/store/store-catalog.service';

/**
 * Cadastro do produto com um campo só de estoque: vazio vende sem contar; com número, o sistema conta.
 * O aviso de repor é fixo (2 unidades ou menos): o dono não configura estoque mínimo.
 */
describe('Estoque no cadastro do produto', () => {
  const prisma = new PrismaService();
  const catalog = new StoreCatalogService(prisma);
  const tag = crypto.randomBytes(3).toString('hex');
  let categoryId = '';

  // O mesmo corpo que o formulário manda: trackStock é "o campo Estoque tem número"
  const body = (over: Record<string, unknown> = {}) =>
    StoreProductSchema.parse({ categoryId, name: `ESTOQUE ${tag}`, priceCents: 15000, isActive: false, trackStock: false, ...over });
  const movements = (productId: string) => prisma.storeStockMovement.findMany({ where: { productId }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    categoryId = (await prisma.storeCategory.create({ data: { name: `TESTE ESTOQUE ${tag}`, slug: `teste-estoque-${tag}`, isActive: false } })).id;
  });
  afterAll(async () => {
    await prisma.storeProduct.deleteMany({ where: { categoryId } });
    await prisma.storeCategory.delete({ where: { id: categoryId } });
    await prisma.$disconnect();
  });

  it('aviso de repor com 2 unidades', () => {
    expect(STORE_LOW_STOCK_UNITS).toBe(2);
  });

  it('produto novo com o campo vazio vende sem contar (não nasce esgotado)', async () => {
    const { product } = await catalog.createProduct(body(), 'u');
    expect(product).toMatchObject({ trackStock: false, stockQty: 0, lowStock: false });
    expect(await movements(product.id)).toHaveLength(0);
  });

  it('com número: entra como estoque, a edição vira contagem no histórico e avisa com 2 ou menos', async () => {
    const { product } = await catalog.createProduct(body({ trackStock: true, initialStock: 5 }), 'u');
    expect(product).toMatchObject({ trackStock: true, stockQty: 5, lowStock: false });

    // Mudou o número na edição: contagem de 5 para 2, com quem fez
    const counted = await catalog.updateProduct(product.id, body({ trackStock: true, stockCount: 2 }), 'dono');
    expect(counted.product).toMatchObject({ stockQty: 2, lowStock: true });
    const [first, second] = await movements(product.id);
    expect(first).toMatchObject({ type: 'PURCHASE', quantity: 5, balanceAfter: 5 });
    expect(second).toMatchObject({ type: 'ADJUSTMENT', quantity: -3, balanceAfter: 2, reason: 'Contagem no cadastro do produto', userId: 'dono' });

    // Salvou sem mexer no número (o formulário não manda stockCount): nada muda no estoque
    const same = await catalog.updateProduct(product.id, body({ trackStock: true, name: `ESTOQUE ${tag} 2` }), 'dono');
    expect(same.product).toMatchObject({ stockQty: 2, trackStock: true });
    // O mesmo número de agora também não vira lançamento
    await catalog.updateProduct(product.id, body({ trackStock: true, stockCount: 2 }), 'dono');
    expect(await movements(product.id)).toHaveLength(2);

    // Apagou o número: volta a vender sem contar
    const free = await catalog.updateProduct(product.id, body(), 'dono');
    expect(free.product).toMatchObject({ trackStock: false, lowStock: false });

    // Pôs o número de novo: conta a partir dele
    const again = await catalog.updateProduct(product.id, body({ trackStock: true, stockCount: 7 }), 'dono');
    expect(again.product).toMatchObject({ trackStock: true, stockQty: 7, lowStock: false });
    expect((await movements(product.id)).at(-1)).toMatchObject({ type: 'ADJUSTMENT', quantity: 5, balanceAfter: 7 });
  });

  it('o app antigo que ainda manda estoque mínimo não quebra o cadastro', async () => {
    const { product } = await catalog.createProduct(body({ name: `ANTIGO ${tag}`, minStock: 2, trackStock: true, initialStock: 3 }), 'u');
    expect(product).toMatchObject({ trackStock: true, stockQty: 3 });
    expect(product).not.toHaveProperty('minStock');
  });
});
