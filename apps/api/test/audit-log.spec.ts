import { lastValueFrom, of } from 'rxjs';
import { ExecutionContext } from '@nestjs/common';
import { AuditLogInterceptor } from '../src/common/interceptors/audit-log.interceptor';
import { PrismaService } from '../src/prisma/prisma.service';

/** Trilha de auditoria: os webhooks de fora ficam de fora, mas ninguém escapa da trilha mexendo na URL */
describe('Trilha de auditoria', () => {
  const created: unknown[] = [];
  const prisma = { auditLog: { create: async (args: unknown) => created.push(args) } } as unknown as PrismaService;
  const interceptor = new AuditLogInterceptor(prisma);

  const run = async (method: string, url: string) => {
    const request = { method, url, ip: '127.0.0.1', headers: { 'user-agent': 'teste' }, user: { id: 'u1' }, params: {}, body: {} };
    const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    await lastValueFrom(interceptor.intercept(context, { handle: () => of({ ok: true }) }));
    await new Promise((r) => setTimeout(r, 20));
  };

  beforeEach(() => {
    created.length = 0;
  });

  it('não grava os avisos do Pagar.me e do WhatsApp', async () => {
    await run('POST', '/api/webhook/pagarme');
    await run('POST', '/api/v1/webhooks/whatsapp');
    expect(created).toHaveLength(0);
  });

  it('grava a ação da equipe mesmo com "/webhook/" escondido na query string ou no fim do caminho', async () => {
    await run('POST', '/api/v1/admin/store/orders/abc/cancel?x=/webhook/');
    await run('POST', '/api/v1/admin/payments/abc/refund?y=/webhooks/whatsapp');
    expect(created).toHaveLength(2);
  });
});
