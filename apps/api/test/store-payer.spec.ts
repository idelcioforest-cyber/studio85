import { BadRequestException, ConflictException } from '@nestjs/common';
import { CreateStoreOrderSchema } from '@autowash/shared';
import { StoreOrdersService } from '../src/modules/store/store-orders.service';
import { decryptSensitiveData, generateLookupHash } from '../src/common/utils/crypto.util';

// Banco simulado: confere só a regra de CPF e celular pedidos na sacola para pagar pelo app
describe('Conveniência: CPF e celular na sacola', () => {
  const CPF = '52998224725';
  const saved = new Error('gravou');

  function setup(user: Record<string, unknown>, cpfOwner: { id: string } | null = null) {
    const update = jest.fn(async (_args: { where: { id: string }; data: Record<string, string> }) => ({}));
    const createOrder = jest.fn(async (_args: { data: Record<string, unknown> }) => ({ id: 'pedido', code: 'X1' }));
    const tx = new Proxy(
      {
        $queryRaw: async () => [{ id: 'p1', name: 'Refri', stock_qty: 9, track_stock: 1, is_active: 1 }],
        user: { update: async (args: { where: { id: string }; data: Record<string, string> }) => { await update(args); throw saved; } },
        storeOrder: { create: createOrder, findUnique: async () => null, findFirst: async () => null, count: async () => 0 },
      } as Record<string, unknown>,
      { get: (target, key: string) => target[key] ?? { create: async () => ({}), createMany: async () => ({}), update: async () => ({}), updateMany: async () => ({ count: 1 }) } },
    );
    const prisma = {
      user: { findUnique: async () => ({ name: 'CLIENTE', email: 'c@test.local', phone: null, birthDate: null, cpfEncrypted: null, ...user }), findFirst: async () => cpfOwner },
      $transaction: async (fn: (t: unknown) => unknown) => fn(tx),
    };
    const service = Object.create(StoreOrdersService.prototype) as StoreOrdersService;
    Object.assign(service, { prisma, catalog: { move: async () => undefined } });
    jest.spyOn(service, 'quote').mockResolvedValue({
      issues: [], lines: [{ productId: 'p1', name: 'Refri', quantity: 1, totalCents: 300, unitPriceCents: 300, costCents: 0, issue: null }],
      coupon: null, paymentMethods: ['PIX_ONLINE', 'CASH'], hasAgeRestricted: false, totalCents: 300, subtotalCents: 300, discountCents: 0, deliveryFeeCents: 0,
      fulfillment: 'PICKUP', etaMinMinutes: 10, etaMaxMinutes: 15, zone: null, distanceM: null, _address: null,
    } as never);
    return { service, update, createOrder };
  }
  const input = (extra: object) =>
    CreateStoreOrderSchema.parse({ items: [{ productId: '7d3f0f3e-6a55-4c1c-9a6b-0f8b6a1c2d3e', quantity: 1 }], fulfillment: 'PICKUP', paymentMethod: 'PIX_ONLINE', ...extra });

  it('grava o que falta, com o CPF cifrado, e usa o celular no pedido', async () => {
    const { service, update, createOrder } = setup({});
    await expect(service.create('u1', input({ cpf: '529.982.247-25', phone: '51999990001' }))).rejects.toBe(saved);
    const { data } = update.mock.calls[0][0];
    expect(decryptSensitiveData(data.cpfEncrypted)).toBe(CPF);
    expect(data.cpfLookupHash).toBe(generateLookupHash(CPF));
    expect(data.phone).toBe('51999990001');
    expect(createOrder.mock.calls[0][0].data.customerPhone).toBe('51999990001');
  });

  it('não troca CPF nem celular que já estão no cadastro', async () => {
    const { service, update } = setup({ cpfEncrypted: 'ja-tem', phone: '51988880000' });
    await service.create('u1', input({ cpf: CPF, phone: '51999990001' })).catch(() => undefined);
    expect(update).not.toHaveBeenCalled();
  });

  it('recusa sem CPF, sem celular e com CPF de outra conta', async () => {
    await expect(setup({}).service.create('u1', input({ phone: '51999990001' }))).rejects.toThrow(BadRequestException);
    await expect(setup({}).service.create('u1', input({ cpf: CPF }))).rejects.toThrow(/celular/);
    await expect(setup({}, { id: 'outro' }).service.create('u1', input({ cpf: CPF, phone: '51999990001' }))).rejects.toThrow(ConflictException);
  });

  it('pagando na retirada não pede nada', async () => {
    const { service, update, createOrder } = setup({});
    await service.create('u1', input({ paymentMethod: 'CASH' })).catch(() => undefined);
    expect(createOrder).toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('CPF inválido não passa', () => {
    expect(() => input({ cpf: '11111111111' })).toThrow();
  });
});
