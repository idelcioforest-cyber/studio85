import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as crypto from 'crypto';

/** Código curto da venda (C85-7F3A2C), o mesmo formato para o app e para o balcão */
export async function generateStoreOrderCode(db: Prisma.TransactionClient): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = `C85-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    if (!(await db.storeOrder.findUnique({ where: { code }, select: { id: true } }))) return code;
  }
  throw new ConflictException('Não foi possível gerar o código do pedido. Tente de novo.');
}
