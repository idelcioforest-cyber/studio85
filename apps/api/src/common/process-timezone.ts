/**
 * O Studio 85 funciona no horário de Brasília. O servidor da hospedagem roda em UTC (3 horas à frente),
 * então o processo inteiro passa a usar o fuso de São Paulo: registros do servidor, datas calculadas
 * pelo relógio da máquina e tudo que não informa o fuso explicitamente.
 * Precisa ser o primeiro import do main.ts. O banco continua guardando os instantes em UTC (padrão do Prisma).
 */
process.env.TZ = 'America/Sao_Paulo';

export {};
