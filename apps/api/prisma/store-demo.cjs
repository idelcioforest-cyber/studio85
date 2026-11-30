/**
 * Dados de demonstração da conveniência (SÓ PARA USO LOCAL).
 *   node prisma/store-demo.cjs          → cria categorias, produtos, áreas, entregador, cupons e pedidos de exemplo
 *   node prisma/store-demo.cjs --reset  → apaga os pedidos de exemplo e os clientes de exemplo
 * Pedidos de exemplo têm o código começando com "C85-DM" e clientes de exemplo o e-mail @demo.studio85.test.
 */
const { PrismaClient } = require('@prisma/client');
const crypto = require('crypto');

const prisma = new PrismaClient();
const TZ = 'America/Sao_Paulo';

if (process.env.NODE_ENV === 'production') {
  console.error('Este script é só para uso local.');
  process.exit(1);
}

const CATEGORIES = [
  { slug: 'cervejas', name: 'Cervejas', icon: 'beer' },
  { slug: 'destilados', name: 'Destilados e drinks', icon: 'wine' },
  { slug: 'refrigerantes', name: 'Refrigerantes e sucos', icon: 'cup-soda' },
  { slug: 'aguas-energeticos', name: 'Águas e energéticos', icon: 'zap' },
  { slug: 'gelo-carvao', name: 'Gelo e carvão', icon: 'snowflake' },
  { slug: 'petiscos', name: 'Petiscos', icon: 'popcorn' },
  { slug: 'doces-sorvetes', name: 'Doces e sorvetes', icon: 'ice-cream' },
  { slug: 'kits', name: 'Kits e combos', icon: 'gift' },
  { slug: 'para-o-carro', name: 'Para o seu carro', icon: 'car' },
  { slug: 'utilidades', name: 'Mercearia e utilidades', icon: 'shopping-basket' },
];

// [categoria, nome, unidade, preço, promo, custo, estoque, mínimo, gelada, +18, destaque, cor]
const PRODUCTS = [
  ['cervejas', 'Heineken Long Neck', 'Garrafa 330 ml', 790, 690, 480, 96, 24, true, true, true, '#0f7a3a'],
  ['cervejas', 'Brahma Duplo Malte', 'Lata 350 ml', 449, null, 270, 140, 36, true, true, false, '#b91c1c'],
  ['cervejas', 'Skol Pilsen', 'Lata 473 ml', 549, 499, 330, 120, 36, true, true, true, '#1d4ed8'],
  ['cervejas', 'Stella Artois', 'Long neck 330 ml', 849, null, 520, 48, 12, true, true, false, '#b45309'],
  ['cervejas', 'Corona Extra', 'Long neck 330 ml', 899, null, 560, 8, 12, true, true, false, '#ca8a04'],
  ['cervejas', 'Original', 'Garrafa 600 ml', 1190, null, 760, 40, 12, true, true, false, '#7c2d12'],
  ['cervejas', 'Pack Brahma 12 latas', 'Pack 12 × 350 ml', 4990, 4490, 3100, 15, 4, true, true, true, '#b91c1c'],
  ['cervejas', 'Budweiser Zero', 'Long neck 330 ml', 790, null, 480, 30, 6, true, false, false, '#991b1b'],
  ['destilados', 'Smirnoff', 'Garrafa 998 ml', 4990, 4490, 3200, 12, 3, false, true, true, '#1e3a8a'],
  ['destilados', 'Absolut', 'Garrafa 1 L', 10990, null, 7100, 6, 2, false, true, false, '#1e40af'],
  ['destilados', 'Ypióca Prata', 'Garrafa 965 ml', 2990, null, 1800, 10, 3, false, true, false, '#a16207'],
  ['destilados', 'Gin Tanqueray', 'Garrafa 750 ml', 13990, 12990, 9100, 4, 2, false, true, false, '#065f46'],
  ['destilados', 'Ice Smirnoff', 'Long neck 275 ml', 990, null, 620, 0, 12, true, true, false, '#64748b'],
  ['refrigerantes', 'Coca-Cola', 'Garrafa 2 L', 1290, 1090, 760, 60, 12, true, false, true, '#dc2626'],
  ['refrigerantes', 'Coca-Cola Zero', 'Lata 350 ml', 549, null, 320, 72, 24, true, false, false, '#111827'],
  ['refrigerantes', 'Guaraná Antarctica', 'Garrafa 2 L', 1090, null, 640, 48, 12, true, false, false, '#15803d'],
  ['refrigerantes', 'Sprite', 'Lata 350 ml', 499, null, 290, 36, 12, true, false, false, '#16a34a'],
  ['refrigerantes', 'Suco Del Valle Uva', 'Caixa 1 L', 899, null, 540, 20, 6, true, false, false, '#6b21a8'],
  ['aguas-energeticos', 'Água sem gás', 'Garrafa 500 ml', 350, null, 150, 120, 24, true, false, false, '#0284c7'],
  ['aguas-energeticos', 'Água com gás', 'Garrafa 500 ml', 399, null, 180, 60, 12, true, false, false, '#0369a1'],
  ['aguas-energeticos', 'Red Bull', 'Lata 250 ml', 1190, 990, 720, 48, 12, true, false, true, '#1e3a8a'],
  ['aguas-energeticos', 'Monster Energy', 'Lata 473 ml', 1190, null, 730, 3, 12, true, false, false, '#14532d'],
  ['aguas-energeticos', 'Gatorade Limão', 'Garrafa 500 ml', 799, null, 470, 24, 6, true, false, false, '#65a30d'],
  ['gelo-carvao', 'Gelo em cubos', 'Saco 5 kg', 1290, null, 600, 40, 10, true, false, true, '#38bdf8'],
  ['gelo-carvao', 'Gelo em cubos', 'Saco 2 kg', 690, null, 300, 30, 10, true, false, false, '#7dd3fc'],
  ['gelo-carvao', 'Carvão vegetal', 'Saco 4 kg', 2490, null, 1500, 18, 5, false, false, false, '#3f3f46'],
  ['gelo-carvao', 'Acendedor de churrasqueira', 'Caixa 12 tabletes', 990, null, 520, 15, 4, false, false, false, '#ea580c'],
  ['petiscos', 'Batata Ruffles Original', 'Pacote 96 g', 1190, 990, 690, 30, 8, false, false, true, '#2563eb'],
  ['petiscos', 'Doritos Queijo Nacho', 'Pacote 96 g', 1290, null, 760, 25, 8, false, false, false, '#ea580c'],
  ['petiscos', 'Amendoim japonês', 'Pacote 150 g', 690, null, 380, 35, 8, false, false, false, '#a16207'],
  ['petiscos', 'Torcida Churrasco', 'Pacote 70 g', 450, null, 240, 2, 8, false, false, false, '#b91c1c'],
  ['petiscos', 'Salgadinho de bacon', 'Pacote 50 g', 590, null, 310, 22, 6, false, false, false, '#9a3412'],
  ['doces-sorvetes', 'Chocolate Bis', 'Caixa 126 g', 790, null, 450, 26, 6, false, false, false, '#7c2d12'],
  ['doces-sorvetes', 'Picolé de chocolate', 'Unidade', 690, null, 330, 40, 10, true, false, false, '#78350f'],
  ['doces-sorvetes', 'Pote de sorvete creme', 'Pote 1,5 L', 2490, 2190, 1400, 10, 3, true, false, false, '#fde68a'],
  ['doces-sorvetes', 'Bala Halls', 'Pacote 28 g', 350, null, 170, 50, 10, false, false, false, '#16a34a'],
  ['kits', 'Kit Churrasco', 'Carvão 4 kg + gelo 5 kg + 12 latas', 8990, 7990, 5400, 8, 2, true, true, true, '#c2410c'],
  ['kits', 'Kit Resenha', '6 long necks + batata + amendoim', 6490, 5790, 3900, 10, 2, true, true, true, '#d97706'],
  ['kits', 'Kit Ressaca', '2 águas + Gatorade + energético', 2990, null, 1700, 10, 2, true, false, false, '#0ea5e9'],
  ['para-o-carro', 'Aromatizante Little Trees', 'Unidade', 1490, null, 700, 30, 5, false, false, false, '#15803d'],
  ['para-o-carro', 'Flanela de microfibra', 'Unidade 40 × 40 cm', 1290, null, 600, 25, 5, false, false, false, '#0891b2'],
  ['para-o-carro', 'Pretinho para pneus', 'Frasco 500 ml', 2290, null, 1200, 12, 3, false, false, false, '#18181b'],
  ['para-o-carro', 'Limpa-vidros automotivo', 'Frasco 500 ml', 1890, null, 950, 10, 3, false, false, false, '#0ea5e9'],
  ['utilidades', 'Copos descartáveis', 'Pacote 50 × 200 ml', 690, null, 330, 30, 8, false, false, false, '#94a3b8'],
  ['utilidades', 'Guardanapo de papel', 'Pacote 50 un.', 490, null, 220, 30, 8, false, false, false, '#cbd5e1'],
  ['utilidades', 'Pilha AA', 'Cartela 2 un.', 1290, null, 680, 20, 5, false, false, false, '#ca8a04'],
];

const ZONES = [
  { name: 'Zona sul próxima', neighborhoods: ['Cavalhada', 'Nonoai', 'Cristal', 'Camaquã', 'Vila Nova', 'Ipanema', 'Jardim Isabel'], feeCents: 500, etaMinMinutes: 15, etaMaxMinutes: 30 },
  {
    name: 'Zona sul ampliada',
    neighborhoods: ['Teresópolis', 'Tristeza', 'Vila Assunção', 'Espírito Santo', 'Guarujá', 'Hípica', 'Campo Novo', 'Medianeira', 'Glória', 'Cascata'],
    feeCents: 900,
    etaMinMinutes: 25,
    etaMaxMinutes: 45,
  },
];

const NAMES = ['Ana Paula', 'Bruno Costa', 'Camila Rocha', 'Diego Martins', 'Eduarda Lima', 'Felipe Souza', 'Gabriela Alves', 'Henrique Dias', 'Isabela Nunes', 'João Pedro', 'Larissa Freitas', 'Marcos Vinícius', 'Natália Pires', 'Otávio Ramos', 'Paula Mendes', 'Rafael Teixeira'];
const STREETS = ['Av. Otto Niemeyer', 'R. Dr. Barcelos', 'Av. Cavalhada', 'R. Amapá', 'Av. Wenceslau Escobar', 'R. Butuí', 'Av. Juca Batista', 'R. Coronel Massot'];

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const effective = (p) => (p.promoPriceCents && p.promoPriceCents < p.priceCents ? p.promoPriceCents : p.priceCents);

async function reset() {
  const demo = await prisma.storeOrder.findMany({ where: { code: { startsWith: 'C85-DM' } }, select: { id: true } });
  await prisma.storeOrder.deleteMany({ where: { id: { in: demo.map((d) => d.id) } } });
  const users = await prisma.user.findMany({ where: { email: { endsWith: '@demo.studio85.test' } }, select: { id: true } });
  await prisma.address.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  console.log(`Removidos ${demo.length} pedidos e ${users.length} clientes de exemplo.`);
}

async function main() {
  if (process.argv.includes('--reset')) return reset();

  // Configuração da loja
  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, isOpen: true, open: d === 0 ? '10:00' : '09:00', close: d === 0 ? '20:00' : '23:00' }));
  const settings = await prisma.storeSettings.findFirst();
  const settingsData = {
    hoursJson: JSON.stringify(hours),
    tagline: 'Bebida gelada, gelo e petiscos na sua porta',
    freeDeliveryAboveCents: 8000,
    preparationMinutes: 10,
    legalName: 'Studio 85 Estética Automotiva',
    // R. Amapá, perto da Av. Vicente Monteggia (o dono ajusta em Ajustes da loja)
    storeLat: -30.1068,
    storeLng: -51.2214,
  };
  if (settings) await prisma.storeSettings.update({ where: { id: settings.id }, data: settingsData });
  else await prisma.storeSettings.create({ data: settingsData });

  // Categorias e produtos (só cria o que não existe: rodar de novo não duplica)
  const cats = {};
  for (const [i, c] of CATEGORIES.entries()) {
    cats[c.slug] = await prisma.storeCategory.upsert({ where: { slug: c.slug }, update: {}, create: { ...c, sortOrder: i } });
  }
  let created = 0;
  for (const [i, row] of PRODUCTS.entries()) {
    const [slug, name, unitLabel, priceCents, promoPriceCents, costCents, stock, minStock, isCold, isAgeRestricted, isFeatured, tint] = row;
    const exists = await prisma.storeProduct.findFirst({ where: { name, unitLabel } });
    if (exists) continue;
    const product = await prisma.storeProduct.create({
      data: { categoryId: cats[slug].id, name, unitLabel, priceCents, promoPriceCents, costCents, stockQty: stock, minStock, isCold, isAgeRestricted, isFeatured, tint, sortOrder: i, maxPerOrder: isAgeRestricted && unitLabel.startsWith('Garrafa') ? 6 : null },
    });
    if (stock > 0) {
      await prisma.storeStockMovement.create({ data: { productId: product.id, type: 'PURCHASE', quantity: stock, balanceAfter: stock, unitCostCents: costCents, reason: 'Estoque inicial (exemplo)' } });
    }
    created++;
  }
  console.log(`Produtos criados: ${created} (de ${PRODUCTS.length}).`);

  for (const [i, z] of ZONES.entries()) {
    const exists = await prisma.storeDeliveryZone.findFirst({ where: { name: z.name } });
    if (!exists) await prisma.storeDeliveryZone.create({ data: { name: z.name, neighborhoodsJson: JSON.stringify(z.neighborhoods), feeCents: z.feeCents, etaMinMinutes: z.etaMinMinutes, etaMaxMinutes: z.etaMaxMinutes, sortOrder: i } });
  }

  // Entregador de exemplo: o link sai uma vez aqui
  let courier = await prisma.storeCourier.findFirst({ where: { name: 'Carlos Entregador' } });
  if (!courier) {
    const token = crypto.randomBytes(24).toString('base64url');
    courier = await prisma.storeCourier.create({
      data: { name: 'Carlos Entregador', phone: '51999990000', vehicle: 'Moto · IXY-2B34', tokenHash: crypto.createHash('sha256').update(token).digest('hex') },
    });
    console.log(`Link do entregador de exemplo: http://localhost:5173/entregador/${token}`);
  }

  for (const c of [
    { code: 'BEMVINDO10', description: '10% no primeiro pedido (até R$ 15)', discountType: 'PERCENTAGE', discountValue: 10, maxDiscountCents: 1500, firstOrderOnly: true },
    { code: 'FRETEGRATIS', description: 'Entrega grátis acima de R$ 40', discountType: 'FIXED_AMOUNT', discountValue: 0, freeDelivery: true, minOrderCents: 4000, maxRedemptionsPerUser: 3 },
  ]) {
    await prisma.coupon.upsert({ where: { code: c.code }, update: {}, create: c });
  }

  // Histórico de pedidos para o painel ter números (últimos 30 dias)
  if ((await prisma.storeOrder.count({ where: { code: { startsWith: 'C85-DM' } } })) === 0) {
    const clientRole = await prisma.role.findUnique({ where: { name: 'CLIENT' } });
    const customers = [];
    for (const [i, name] of NAMES.entries()) {
      const email = `cliente${i + 1}@demo.studio85.test`;
      const user =
        (await prisma.user.findUnique({ where: { email } })) ??
        (await prisma.user.create({
          data: {
            name: `${name} (exemplo)`.toUpperCase(),
            email,
            phone: `5199${String(1000000 + i * 7919).slice(0, 7)}`,
            passwordHash: crypto.randomBytes(16).toString('hex'),
            status: 'ACTIVE',
            ...(clientRole ? { roles: { create: { roleId: clientRole.id } } } : {}),
          },
        }));
      customers.push(user);
    }
    const products = await prisma.storeProduct.findMany({ where: { isActive: true } });
    const zones = ZONES;
    let made = 0;
    for (let d = 29; d >= 0; d--) {
      const weekday = new Date(Date.now() - d * 86_400_000).getDay();
      const perDay = (weekday === 5 || weekday === 6 ? 9 : weekday === 0 ? 7 : 4) + Math.floor(Math.random() * 4);
      for (let n = 0; n < perDay; n++) {
        // Mais pedidos à noite e no fim da tarde
        const hour = pick([11, 12, 15, 17, 18, 18, 19, 19, 20, 20, 20, 21, 21, 22]);
        const placedAt = new Date(Date.now() - d * 86_400_000);
        placedAt.setUTCHours(hour + 3, Math.floor(Math.random() * 60), 0, 0);
        if (placedAt > new Date()) continue;
        const customer = pick(customers);
        const lines = [];
        const count = 1 + Math.floor(Math.random() * 4);
        for (let k = 0; k < count; k++) {
          const p = pick(products);
          if (lines.some((l) => l.productId === p.id)) continue;
          const qty = p.unitLabel && p.unitLabel.includes('Lata') ? pick([2, 4, 6, 6, 12]) : pick([1, 1, 1, 2, 3]);
          lines.push({ productId: p.id, name: p.name, unitLabel: p.unitLabel, unitPriceCents: effective(p), unitCostCents: p.costCents, quantity: qty, totalCents: effective(p) * qty, isAgeRestricted: p.isAgeRestricted });
        }
        const pickup = Math.random() < 0.18;
        const zone = pickup ? null : pick([zones[0], zones[0], zones[0], zones[1]]);
        const neighborhood = zone ? pick(zone.neighborhoods) : null;
        const subtotal = lines.reduce((s, l) => s + l.totalCents, 0);
        const fee = zone ? (subtotal >= 8000 ? 0 : zone.feeCents) : 0;
        const cancelled = Math.random() < 0.06;
        const payment = pick(['PIX_ONLINE', 'PIX_ONLINE', 'CARD_ONLINE', 'CASH', 'CARD_ON_DELIVERY', 'CARD_ON_DELIVERY']);
        const accepted = new Date(placedAt.getTime() + (1 + Math.random() * 4) * 60_000);
        const delivered = new Date(placedAt.getTime() + (18 + Math.random() * 25) * 60_000);
        const code = `C85-DM${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        await prisma.storeOrder.create({
          data: {
            code,
            userId: customer.id,
            status: cancelled ? 'CANCELLED' : 'DELIVERED',
            fulfillment: pickup ? 'PICKUP' : 'DELIVERY',
            paymentMethod: payment,
            paidAt: cancelled ? null : delivered,
            customerName: customer.name,
            customerPhone: customer.phone,
            addressJson: zone ? JSON.stringify({ label: 'Casa', street: pick(STREETS), number: String(100 + Math.floor(Math.random() * 1800)), complement: null, neighborhood, city: 'Porto Alegre', state: 'RS', postalCode: '91740460', referencePoint: null }) : null,
            neighborhood,
            zoneName: zone ? zone.name : null,
            subtotalCents: subtotal,
            deliveryFeeCents: fee,
            totalCents: subtotal + fee,
            costCents: lines.reduce((s, l) => s + (l.unitCostCents || 0) * l.quantity, 0),
            hasAgeRestricted: lines.some((l) => l.isAgeRestricted),
            deliveryCode: String(1000 + Math.floor(Math.random() * 8999)),
            etaMinMinutes: 25,
            etaMaxMinutes: 40,
            courierId: zone && !cancelled ? courier.id : null,
            placedAt,
            acceptedAt: cancelled ? null : accepted,
            readyAt: cancelled ? null : new Date(accepted.getTime() + 6 * 60_000),
            dispatchedAt: cancelled || pickup ? null : new Date(accepted.getTime() + 8 * 60_000),
            deliveredAt: cancelled ? null : delivered,
            cancelledAt: cancelled ? new Date(placedAt.getTime() + 3 * 60_000) : null,
            cancelReason: cancelled ? pick(['Item em falta', 'Cliente pediu para cancelar', 'Sem entregador disponível']) : null,
            cancelledBy: cancelled ? 'STORE' : null,
            rating: !cancelled && Math.random() < 0.55 ? pick([5, 5, 5, 4, 4, 3]) : null,
            createdAt: placedAt,
            items: { create: lines },
            events: { create: [{ status: 'PLACED', message: 'Pedido recebido', actor: 'CUSTOMER', createdAt: placedAt }] },
          },
        });
        made++;
      }
    }
    console.log(`Pedidos de exemplo: ${made}.`);
  }
  console.log('Pronto.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
