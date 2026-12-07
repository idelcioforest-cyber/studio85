/**
 * Equipe do Studio 85: o dono (ADMIN) e o gerente (MANAGER) mandam em tudo;
 * o funcionário (ATTENDANT) opera o dia a dia sem mexer em preço nem ver o faturamento.
 */
export const STAFF_ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Dono',
  MANAGER: 'Gerente',
  ATTENDANT: 'Funcionário',
  WASHER: 'Lavador',
};

/** Papéis de quem trabalha no Studio 85 (entram no painel) */
export const STAFF_ROLES = ['ADMIN', 'MANAGER', 'ATTENDANT', 'WASHER'] as const;

/** Dono ou gerente: vê faturamento, muda preços e cadastra a equipe */
export function canManage(roles: readonly string[] | undefined | null): boolean {
  return Boolean(roles?.includes('ADMIN') || roles?.includes('MANAGER'));
}

/** Funcionário: entra no painel com acesso limitado */
export function isEmployeeOnly(roles: readonly string[] | undefined | null): boolean {
  return Boolean(roles?.includes('ATTENDANT') && !canManage(roles));
}

/** O que o acesso de funcionário libera e o que fica só com o dono (mostrado na tela Equipe) */
export const EMPLOYEE_ACCESS: { area: string; can: string[]; cannot: string[] }[] = [
  {
    area: 'Estética automotiva',
    can: [
      'Pátio: receber o carro, mudar a etapa, fotos de antes e depois e avisos por WhatsApp',
      'Cadastrar carro que chegou sem agendar e marcar horário para o cliente',
      'Liberar o horário quando o cliente vai buscar mais tarde',
      'Caixa de hoje: receber pelo valor do atendimento e anexar comprovante',
    ],
    cannot: [
      'Dar desconto ou mudar o valor na hora de receber',
      'Desfazer um recebimento',
      'Ver os totais do caixa, a receita e os dias anteriores',
      'Mudar serviços, preços, horários de funcionamento e configurações',
    ],
  },
  {
    area: 'Conveniência',
    can: [
      'Caixa: abrir, vender no balcão, reforçar o troco, retirar dinheiro com motivo e fechar contando a gaveta',
      'Pedidos: aceitar, separar, despachar, entregar, cancelar e imprimir',
      'Pausar a loja quando estiver cheio',
      'Tirar da vitrine o produto que acabou e voltar quando chegar',
      'Estoque: dar entrada de mercadoria, lançar perda e fazer contagem',
    ],
    cannot: [
      'Dar desconto ou cancelar uma venda do balcão',
      'Ver quanto deveria ter na gaveta, a diferença do fechamento e os caixas anteriores',
      'Criar ou editar produtos, preços, ofertas e categorias',
      'Ver o painel de vendas, o custo e a margem dos produtos',
      'Mudar taxas de entrega, entregadores, cupons e ajustes da loja',
    ],
  },
];
