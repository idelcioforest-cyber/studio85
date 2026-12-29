import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StoreCategory, StoreProduct } from '@prisma/client';
import {
  StoreCategoryInput,
  StoreProductInput,
  StoreReorderInput,
  StoreStockMovementInput,
  barcodeVariants,
  effectiveStorePrice,
  STORE_LOW_STOCK_UNITS,
} from '@autowash/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { deleteStoredFile, detectImageType, readStoredFile, saveStoredFile } from '../../common/utils/private-storage.util';

export const MAX_PRODUCT_IMAGE_BYTES = 4 * 1024 * 1024;

type Db = PrismaService | Prisma.TransactionClient;

const slugify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'categoria';

/** Produto à venda: ligado na vitrine e com preço (o catálogo importado entra sem preço, e o dono decide) */
export const ON_SALE: Prisma.StoreProductWhereInput = { isActive: true, priceCents: { gt: 0 } };

/** Origem das fotos importadas do Open Food Facts (licença CC BY-SA: a loja dá o crédito) */
export const OPEN_FOOD_FACTS = 'Open Food Facts';

/** Imagem do produto com versão no endereço (o navegador guarda e só baixa de novo quando muda) */
const imageUrl = (p: StoreProduct) =>
  p.imageStorageKey ? `/api/v1/store/products/${p.id}/image?v=${p.imageUpdatedAt?.getTime() ?? 0}` : null;

/**
 * Catálogo da conveniência: vitrine pública, cadastro de produtos e categorias e o estoque com histórico.
 */
@Injectable()
export class StoreCatalogService {
  constructor(private prisma: PrismaService) {}

  // ---------------------------------------------------------------- vitrine

  /** Produtos à venda de categorias ativas, com o que vende mais primeiro dentro de cada categoria */
  async publicCatalog() {
    const [categories, sales] = await Promise.all([
      this.prisma.storeCategory.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { products: { where: ON_SALE, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
      }),
      this.salesRanking(30),
    ]);
    const rank = new Map(sales.map((s, i) => [s.productId, i]));
    const visible = categories.filter((c) => c.products.length > 0);
    return {
      categories: visible
        .map((c) => ({ id: c.id, name: c.name, slug: c.slug, icon: c.icon, products: c.products.map((p) => this.publicProduct(p, c)) })),
      // Mais pedidos dos últimos 30 dias (até 12)
      bestSellerIds: sales.filter((s) => categories.some((c) => c.products.some((p) => p.id === s.productId))).slice(0, 12).map((s) => s.productId),
      rank: Object.fromEntries(rank),
      // Crédito das fotos que vieram do Open Food Facts, só quando alguma está na vitrine
      openFoodFactsPhotos: visible.some((c) => c.products.some((p) => p.imageStorageKey && p.imageSource === OPEN_FOOD_FACTS)),
    };
  }

  publicProduct(p: StoreProduct, category: Pick<StoreCategory, 'icon' | 'slug'>) {
    const available = p.trackStock ? Math.max(0, p.stockQty) : 99;
    return {
      id: p.id,
      categoryId: p.categoryId,
      categorySlug: category.slug,
      icon: category.icon,
      name: p.name,
      description: p.description,
      unitLabel: p.unitLabel,
      priceCents: effectiveStorePrice(p),
      // "De" riscado só quando há promoção válida
      listPriceCents: effectiveStorePrice(p) < p.priceCents ? p.priceCents : null,
      isCold: p.isCold,
      isAgeRestricted: p.isAgeRestricted,
      isFeatured: p.isFeatured,
      tint: p.tint,
      imageUrl: imageUrl(p),
      // O cliente não vê o estoque exato: só se acabou ou se está no fim
      soldOut: available <= 0,
      lowStock: p.trackStock && available > 0 && available <= 3,
      maxQuantity: Math.max(0, Math.min(p.maxPerOrder ?? 99, available)),
    };
  }

  async productImage(id: string) {
    const product = await this.prisma.storeProduct.findUnique({ where: { id }, select: { imageStorageKey: true, imageMimeType: true } });
    if (!product?.imageStorageKey) throw new NotFoundException('Produto sem foto.');
    return { buffer: await readStoredFile(product.imageStorageKey), mimeType: product.imageMimeType || 'image/jpeg' };
  }

  /** Unidades vendidas por produto (pedidos válidos) nos últimos N dias */
  async salesRanking(days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.prisma.storeOrderItem.groupBy({
      by: ['productId'],
      where: { productId: { not: null }, order: { placedAt: { gte: since }, status: { not: 'CANCELLED' } } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 60,
    });
    return rows.map((r) => ({ productId: r.productId!, quantity: r._sum.quantity ?? 0 }));
  }

  // ---------------------------------------------------------------- categorias (dono)

  async adminCategories() {
    const categories = await this.prisma.storeCategory.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { products: true } } },
    });
    return categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug, icon: c.icon, isActive: c.isActive, productCount: c._count.products }));
  }

  async saveCategory(id: string | null, input: StoreCategoryInput) {
    if (id) {
      const exists = await this.prisma.storeCategory.findUnique({ where: { id } });
      if (!exists) throw new NotFoundException('Categoria não encontrada.');
      await this.prisma.storeCategory.update({ where: { id }, data: { name: input.name, icon: input.icon, isActive: input.isActive } });
      return { success: true };
    }
    let slug = slugify(input.name);
    for (let i = 2; await this.prisma.storeCategory.findUnique({ where: { slug } }); i++) slug = `${slugify(input.name)}-${i}`;
    const count = await this.prisma.storeCategory.count();
    const created = await this.prisma.storeCategory.create({ data: { name: input.name, icon: input.icon, isActive: input.isActive, slug, sortOrder: count } });
    return { success: true, id: created.id };
  }

  async deleteCategory(id: string) {
    const category = await this.prisma.storeCategory.findUnique({ where: { id }, include: { _count: { select: { products: true } } } });
    if (!category) throw new NotFoundException('Categoria não encontrada.');
    if (category._count.products > 0) {
      throw new ConflictException('Mova ou exclua os produtos desta categoria antes de apagá-la (ou só desative a categoria).');
    }
    await this.prisma.storeCategory.delete({ where: { id } });
    return { success: true };
  }

  async reorderCategories(input: StoreReorderInput) {
    await this.prisma.$transaction(input.ids.map((id, index) => this.prisma.storeCategory.updateMany({ where: { id }, data: { sortOrder: index } })));
    return { success: true };
  }

  // ---------------------------------------------------------------- produtos (dono)

  async adminProducts() {
    const [products, sales] = await Promise.all([
      this.prisma.storeProduct.findMany({ include: { category: true }, orderBy: [{ category: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }] }),
      this.salesRanking(30),
    ]);
    const sold = new Map(sales.map((s) => [s.productId, s.quantity]));
    return products.map((p) => ({
      ...this.adminProduct(p),
      categoryName: p.category.name,
      icon: p.category.icon,
      sold30d: sold.get(p.id) ?? 0,
    }));
  }

  adminProduct(p: StoreProduct) {
    const price = effectiveStorePrice(p);
    return {
      id: p.id,
      categoryId: p.categoryId,
      name: p.name,
      description: p.description,
      unitLabel: p.unitLabel,
      priceCents: p.priceCents,
      promoPriceCents: p.promoPriceCents,
      effectivePriceCents: price,
      costCents: p.costCents,
      // Margem sobre o preço cobrado (sem custo não dá para calcular)
      marginPercent: p.costCents != null && price > 0 ? Math.round(((price - p.costCents) / price) * 1000) / 10 : null,
      barcode: p.barcode,
      stockQty: p.stockQty,
      trackStock: p.trackStock,
      maxPerOrder: p.maxPerOrder,
      isCold: p.isCold,
      isAgeRestricted: p.isAgeRestricted,
      isFeatured: p.isFeatured,
      isActive: p.isActive,
      tint: p.tint,
      imageUrl: imageUrl(p),
      imageSource: p.imageStorageKey ? p.imageSource : null,
      lowStock: p.trackStock && p.stockQty <= STORE_LOW_STOCK_UNITS,
      updatedAt: p.updatedAt,
    };
  }

  async createProduct(input: StoreProductInput, userId: string) {
    await this.assertCategory(input.categoryId);
    await this.assertBarcodeFree(input.barcode, null);
    const product = await this.prisma.$transaction(async (tx) => {
      const count = await tx.storeProduct.count({ where: { categoryId: input.categoryId } });
      const created = await tx.storeProduct.create({ data: { ...this.productData(input), sortOrder: count, stockQty: 0 } });
      if (input.trackStock && input.initialStock && input.initialStock > 0) {
        await this.move(tx, created.id, { type: 'PURCHASE', delta: input.initialStock, unitCostCents: input.costCents ?? null, reason: 'Estoque inicial', userId });
      }
      return tx.storeProduct.findUniqueOrThrow({ where: { id: created.id } });
    });
    return { success: true, message: 'Produto cadastrado.', product: this.adminProduct(product) };
  }

  async updateProduct(id: string, input: StoreProductInput, userId: string | null = null) {
    const exists = await this.prisma.storeProduct.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Produto não encontrado.');
    await this.assertCategory(input.categoryId);
    await this.assertBarcodeFree(input.barcode, id);
    const product = await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ stock_qty: number }[]>`SELECT stock_qty FROM store_products WHERE id = ${id} FOR UPDATE`;
      if (!row) throw new NotFoundException('Produto não encontrado.');
      const updated = await tx.storeProduct.update({ where: { id }, data: this.productData(input) });
      // O dono mudou a quantidade no cadastro: vira uma contagem no histórico do Estoque
      const current = Number(row.stock_qty);
      if (!input.trackStock || input.stockCount == null || input.stockCount === current) return updated;
      await this.move(tx, id, { type: 'ADJUSTMENT', delta: input.stockCount - current, reason: 'Contagem no cadastro do produto', userId });
      return tx.storeProduct.findUniqueOrThrow({ where: { id } });
    });
    return { success: true, message: 'Produto atualizado.', product: this.adminProduct(product) };
  }

  /** Liga ou desliga o produto da vitrine num toque (sem preço não liga) */
  async setProductActive(id: string, isActive: boolean) {
    const current = await this.prisma.storeProduct.findUnique({ where: { id }, select: { priceCents: true } });
    if (!current) throw new NotFoundException('Produto não encontrado.');
    if (isActive && current.priceCents < 1) throw new BadRequestException('Ponha o preço antes de colocar o produto na loja.');
    const product = await this.prisma.storeProduct.update({ where: { id }, data: { isActive } });
    return { success: true, product: this.adminProduct(product) };
  }

  /** Produto já vendido não é apagado (o histórico de pedidos aponta para ele): fica desativado */
  async deleteProduct(id: string) {
    const product = await this.prisma.storeProduct.findUnique({ where: { id }, include: { _count: { select: { orderItems: true } } } });
    if (!product) throw new NotFoundException('Produto não encontrado.');
    if (product._count.orderItems > 0) {
      await this.prisma.storeProduct.update({ where: { id }, data: { isActive: false } });
      return { success: true, message: 'Este produto já foi vendido, então ficou desativado (o histórico continua).' };
    }
    await this.prisma.storeProduct.delete({ where: { id } });
    await deleteStoredFile(product.imageStorageKey);
    return { success: true, message: 'Produto excluído.' };
  }

  /** Foto enviada pelo dono não precisa de crédito; a que veio de uma base (`source`) leva o nome dela */
  async setProductImage(id: string, file?: { buffer: Buffer; size: number }, source: string | null = null) {
    const product = await this.prisma.storeProduct.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('Produto não encontrado.');
    if (!file?.buffer?.length) throw new BadRequestException('Escolha uma foto.');
    if (file.size > MAX_PRODUCT_IMAGE_BYTES) throw new BadRequestException('Foto com no máximo 4 MB.');
    const type = detectImageType(file.buffer);
    if (!type) throw new BadRequestException('Envie uma foto JPG, PNG ou WebP.');
    const key = await saveStoredFile('products', file.buffer, type.ext);
    const updated = await this.prisma.storeProduct.update({
      where: { id },
      data: { imageStorageKey: key, imageMimeType: type.mime, imageUpdatedAt: new Date(), imageSource: source },
    });
    await deleteStoredFile(product.imageStorageKey);
    return { success: true, product: this.adminProduct(updated) };
  }

  async removeProductImage(id: string) {
    const product = await this.prisma.storeProduct.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('Produto não encontrado.');
    const updated = await this.prisma.storeProduct.update({ where: { id }, data: { imageStorageKey: null, imageMimeType: null, imageUpdatedAt: new Date(), imageSource: null } });
    await deleteStoredFile(product.imageStorageKey);
    return { success: true, product: this.adminProduct(updated) };
  }

  private productData(input: StoreProductInput) {
    return {
      categoryId: input.categoryId,
      name: input.name,
      description: input.description,
      unitLabel: input.unitLabel,
      priceCents: input.priceCents,
      promoPriceCents: input.promoPriceCents ?? null,
      costCents: input.costCents ?? null,
      barcode: input.barcode,
      maxPerOrder: input.maxPerOrder ?? null,
      trackStock: input.trackStock,
      isCold: input.isCold,
      isAgeRestricted: input.isAgeRestricted,
      isFeatured: input.isFeatured,
      isActive: input.isActive,
      tint: input.tint ?? null,
    };
  }

  private async assertCategory(id: string) {
    if (!(await this.prisma.storeCategory.findUnique({ where: { id } }))) throw new BadRequestException('Categoria não encontrada.');
  }

  private async assertBarcodeFree(barcode: string | null | undefined, exceptId: string | null) {
    if (!barcode) return;
    const other = await this.prisma.storeProduct.findFirst({ where: { barcode: { in: barcodeVariants(barcode) }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (other) throw new ConflictException(`Este código de barras já está no produto "${other.name}".`);
  }

  // ---------------------------------------------------------------- estoque

  /**
   * Lançamento manual: entrada (soma e atualiza o custo), perda (tira) ou contagem (vira o estoque).
   */
  async addMovement(input: StoreStockMovementInput, userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const [product] = await tx.$queryRaw<{ id: string; stock_qty: number; track_stock: number }[]>`
        SELECT id, stock_qty, track_stock FROM store_products WHERE id = ${input.productId} FOR UPDATE`;
      if (!product) throw new NotFoundException('Produto não encontrado.');
      const current = Number(product.stock_qty);
      const delta = input.type === 'PURCHASE' ? input.quantity : input.type === 'LOSS' ? -input.quantity : input.quantity - current;
      if (delta === 0) throw new BadRequestException('O estoque já está com essa quantidade.');
      // Com o saldo negativo (vendeu no balcão mais do que o sistema tinha) a entrada continua valendo
      if (input.type === 'LOSS' && current + delta < 0) throw new BadRequestException(`Só há ${current} em estoque.`);
      const movement = await this.move(tx, input.productId, {
        type: input.type,
        delta,
        unitCostCents: input.unitCostCents ?? null,
        reason: input.reason ?? (input.type === 'ADJUSTMENT' ? 'Contagem de estoque' : input.type === 'PURCHASE' ? 'Entrada de mercadoria' : null),
        userId,
      });
      // Entrada com custo informado: o custo do produto passa a ser o último pago
      if (input.type === 'PURCHASE' && input.unitCostCents != null) {
        await tx.storeProduct.update({ where: { id: input.productId }, data: { costCents: input.unitCostCents } });
      }
      // Quem passa a controlar estoque por um lançamento deixa de ser "sem controle"
      if (!product.track_stock) await tx.storeProduct.update({ where: { id: input.productId }, data: { trackStock: true } });
      return movement;
    });
    const labels = { PURCHASE: 'Entrada registrada', LOSS: 'Perda registrada', ADJUSTMENT: 'Contagem registrada' } as const;
    return { success: true, message: `${labels[input.type]}. Estoque agora: ${result.balanceAfter}.`, movement: result };
  }

  /** Grava o movimento e o saldo do produto (dentro de uma transação, com a linha já travada) */
  async move(
    db: Db,
    productId: string,
    m: { type: 'PURCHASE' | 'SALE' | 'CANCEL' | 'ADJUSTMENT' | 'LOSS'; delta: number; unitCostCents?: number | null; reason?: string | null; userId?: string | null; orderId?: string | null },
  ) {
    const product = await db.storeProduct.update({ where: { id: productId }, data: { stockQty: { increment: m.delta } }, select: { stockQty: true } });
    return db.storeStockMovement.create({
      data: {
        productId,
        type: m.type,
        quantity: m.delta,
        balanceAfter: product.stockQty,
        unitCostCents: m.unitCostCents ?? null,
        reason: m.reason ?? null,
        userId: m.userId ?? null,
        orderId: m.orderId ?? null,
      },
    });
  }

  /** Devolve ao estoque o que uma venda baixou (pedido ou venda de balcão cancelados) */
  async returnToStock(db: Db, orderId: string, reason: string, userId: string | null = null) {
    const sold = await db.storeStockMovement.findMany({ where: { orderId, type: 'SALE' }, orderBy: { productId: 'asc' } });
    for (const m of sold) {
      await db.$queryRaw`SELECT id FROM store_products WHERE id = ${m.productId} FOR UPDATE`;
      await this.move(db, m.productId, { type: 'CANCEL', delta: -m.quantity, orderId, reason, userId });
    }
  }

  async movements(productId?: string) {
    const rows = await this.prisma.storeStockMovement.findMany({
      where: productId ? { productId } : {},
      include: { product: { select: { name: true, unitLabel: true } }, order: { select: { code: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const userIds = [...new Set(rows.map((r) => r.userId).filter((v): v is string => Boolean(v)))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id,
      productId: r.productId,
      productName: r.product.name,
      unitLabel: r.product.unitLabel,
      type: r.type,
      quantity: r.quantity,
      balanceAfter: r.balanceAfter,
      unitCostCents: r.unitCostCents,
      reason: r.reason,
      orderCode: r.order?.code ?? null,
      by: r.userId ? nameOf.get(r.userId) ?? 'Equipe' : 'Sistema',
      createdAt: r.createdAt,
    }));
  }

  /** Resumo do estoque: valor parado (custo), itens com estoque baixo (2 ou menos) e esgotados */
  async stockSummary() {
    const products = await this.prisma.storeProduct.findMany({ where: { trackStock: true }, select: { stockQty: true, costCents: true, isActive: true } });
    let valueCents = 0;
    let units = 0;
    let low = 0;
    let out = 0;
    for (const p of products) {
      units += Math.max(0, p.stockQty);
      valueCents += Math.max(0, p.stockQty) * (p.costCents ?? 0);
      if (p.isActive && p.stockQty <= 0) out++;
      else if (p.isActive && p.stockQty <= STORE_LOW_STOCK_UNITS) low++;
    }
    return { valueCents, units, low, out, missingCost: products.filter((p) => p.costCents == null && p.stockQty > 0).length };
  }
}
