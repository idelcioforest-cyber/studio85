import { Prisma } from '@prisma/client';

/** Só clientes: contas da equipe e da plataforma ficam de fora das listas e dos números de clientes */
export const CLIENTS_ONLY: Prisma.UserWhereInput = {
  roles: { some: { role: { name: 'CLIENT' } } },
  NOT: { roles: { some: { role: { name: { in: ['ADMIN', 'MANAGER', 'ATTENDANT', 'WASHER', 'SUPER_ADMIN'] } } } } },
};
