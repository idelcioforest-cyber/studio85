import { PrismaClient } from '@prisma/client';
import * as argon2 from '@node-rs/argon2';
import * as crypto from 'crypto';

const prisma = new PrismaClient();

function getEncryptionKey(): Buffer {
  const hexKey = process.env.DATA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  return Buffer.from(hexKey, 'hex');
}

function encryptCPF(cpf: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(cpf, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function hashCPF(cpf: string): string {
  const salt = process.env.DATA_ENCRYPTION_SALT || 'autowash_cpf_lookup_salt_default';
  return crypto.createHmac('sha256', salt).update(cpf.trim()).digest('hex');
}

async function main() {
  console.log('Iniciando seed do banco de dados (lavagem)...');

  // 1. Roles
  const roles = [
    { name: 'ADMIN', description: 'Administrador proprietário com acesso total funcional' },
    { name: 'MANAGER', description: 'Gerente operacional e de equipe' },
    { name: 'ATTENDANT', description: 'Funcionário: opera pátio, caixa e pedidos, sem preços nem faturamento' },
    { name: 'WASHER', description: 'Lavador e técnico operacional' },
    { name: 'CLIENT', description: 'Cliente do lava-rápido' },
    { name: 'SUPER_ADMIN', description: 'Dono da plataforma: indicadores de uso' },
  ];

  for (const role of roles) {
    await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: role,
    });
  }
  console.log('✓ Papéis (Roles) sincronizados');

  // 2. Configurações de Negócio
  const settings = await prisma.businessSettings.findFirst();
  if (!settings) {
    await prisma.businessSettings.create({
      data: {
        companyName: 'Studio 85',
        tradeName: 'Estética Automotiva',
        phone: '555192198686',
        address: 'R. Amapá, 16 - Cavalhada, Porto Alegre - RS, 91740-460',
        telebuscaEnabled: false, // Inicia desativado até liberação no admin
        telebuscaFeeCents: 2000,  // Taxa base R$ 20,00 quando ativo
        cancellationLimitHours: 4, // Regra comercial de 4 horas
        simultaneousSlotsDefault: 2, // 2 veículos simultâneos por padrão
      },
    });
    console.log('✓ Configurações da empresa criadas');
  }

  // 3. Agenda Semanal e Turnos (Modelo Luara com flexibilidade para lava-rápido)
  // Domingo (0) a Sábado (6)
  const scheduleDefaults = [
    { day: 0, active: false, interval: 60 }, // Domingo fechado
    { day: 1, active: true, interval: 60 },  // Segunda
    { day: 2, active: true, interval: 60 },  // Terça
    { day: 3, active: true, interval: 60 },  // Quarta
    { day: 4, active: true, interval: 60 },  // Quinta
    { day: 5, active: true, interval: 60 },  // Sexta
    { day: 6, active: true, interval: 60 },  // Sábado
  ];

  for (const item of scheduleDefaults) {
    const schedule = await prisma.businessSchedule.upsert({
      where: { dayOfWeek: item.day },
      update: {
        isActive: item.active,
        slotIntervalMinutes: item.interval,
      },
      create: {
        dayOfWeek: item.day,
        isActive: item.active,
        slotIntervalMinutes: item.interval,
      },
    });

    // Turnos para cada dia: Manhã (08:00 - 12:00), Tarde (13:00 - 18:00), Noite (18:00 - 21:00)
    const shifts = [
      { name: 'MANHA', start: '08:00', end: '12:00', capacity: item.day === 6 ? 3 : 2, active: item.active },
      { name: 'TARDE', start: '13:00', end: '18:00', capacity: item.day === 6 ? 3 : 2, active: item.active },
      { name: 'NOITE', start: '18:00', end: '21:00', capacity: 1, active: false },
    ];

    for (const shift of shifts) {
      const existingShift = await prisma.scheduleShift.findFirst({
        where: { businessScheduleId: schedule.id, shiftName: shift.name },
      });

      if (!existingShift) {
        await prisma.scheduleShift.create({
          data: {
            businessScheduleId: schedule.id,
            shiftName: shift.name,
            startTime: shift.start,
            endTime: shift.end,
            simultaneousCapacity: shift.capacity,
            isActive: shift.active,
          },
        });
      }
    }
  }
  console.log('✓ Grade de horários e turnos operacionais sincronizados');

  // 4. Categorias de Serviços e Serviços Iniciais
  let catLavagem = await prisma.serviceCategory.findFirst({ where: { name: 'Lavagens' } });
  if (!catLavagem) {
    catLavagem = await prisma.serviceCategory.create({
      data: {
        name: 'Lavagens',
        description: 'Serviços de limpeza externa e interna',
        icon: 'droplets',
        displayOrder: 1,
      },
    });

    // Serviços com snapshot de precificação por porte
    const s1 = await prisma.service.create({
      data: {
        categoryId: catLavagem.id,
        name: 'Lavagem Simples',
        description: 'Ducha externa com shampoo neutro, aspiração interna rápida e secagem.',
        basePriceCents: 7000, // R$ 70,00 (Sedan/Médio)
        baseDurationMinutes: 85,
        isActive: true,
      },
    });

    await prisma.servicePriceRule.createMany({
      data: [
        { serviceId: s1.id, sizeCategory: 'SMALL', priceCents: 6000, durationMinutes: 75 },
        { serviceId: s1.id, sizeCategory: 'MEDIUM', priceCents: 7000, durationMinutes: 85 },
        { serviceId: s1.id, sizeCategory: 'SUV', priceCents: 8000, durationMinutes: 105 },
        { serviceId: s1.id, sizeCategory: 'PICKUP', priceCents: 10000, durationMinutes: 115 },
      ],
    });

    const s2 = await prisma.service.create({
      data: {
        categoryId: catLavagem.id,
        name: 'Lavagem Completa & Cera',
        description: 'Lavagem técnica detalhada, limpeza de rodas, aspiração profunda, cera de carnaúba e pretinho.',
        basePriceCents: 8500, // R$ 85,00
        baseDurationMinutes: 75,
        isActive: true,
      },
    });

    await prisma.servicePriceRule.createMany({
      data: [
        { serviceId: s2.id, sizeCategory: 'SMALL', priceCents: 7500, durationMinutes: 60 },
        { serviceId: s2.id, sizeCategory: 'MEDIUM', priceCents: 8500, durationMinutes: 75 },
        { serviceId: s2.id, sizeCategory: 'SUV', priceCents: 10500, durationMinutes: 90 },
        { serviceId: s2.id, sizeCategory: 'PICKUP', priceCents: 12500, durationMinutes: 100 },
      ],
    });
  }

  // Serviços de preço único (sem variação por porte)
  let catEstetica = await prisma.serviceCategory.findFirst({ where: { name: 'Estética e Proteção' } });
  if (!catEstetica) {
    catEstetica = await prisma.serviceCategory.create({
      data: {
        name: 'Estética e Proteção',
        description: 'Proteção da pintura e higienização',
        icon: 'sparkles',
        displayOrder: 2,
      },
    });

    await prisma.service.createMany({
      data: [
        {
          categoryId: catEstetica.id,
          name: 'Cera Carnaúba Express',
          description: 'Aplicação de cera de carnaúba para proteção e brilho da pintura.',
          basePriceCents: 2000,
          baseDurationMinutes: 15,
          displayOrder: 1,
        },
        {
          categoryId: catEstetica.id,
          name: 'Oxi-Sanitização com Ozônio',
          description: 'Higienização interna com ozônio para eliminar fungos, ácaros e odores.',
          basePriceCents: 8000,
          baseDurationMinutes: 30,
          displayOrder: 2,
        },
      ],
    });
  }
  console.log('✓ Catálogo de serviços sincronizado');

  // 5. Documentos Legais Iniciais (LGPD)
  // Texto base para revisão jurídica antes da publicação (incluir razão social e CNPJ)
  const legalDocs = [
    {
      slug: "terms_of_use",
      version: "2.0",
      title: "Termos de Uso",
      contentMarkdown: "Estes Termos valem para o site e o app do **Studio 85** (R. Amapá, 16 - Cavalhada, Porto Alegre/RS) nas duas frentes do negócio:\n\n- **Estética automotiva:** agendamento de lavagem, higienização, polimento e demais serviços no veículo.\n- **Conveniência:** venda de bebidas, gelo, carvão, petiscos e outros produtos, com tele-entrega ou retirada no balcão.\n\nA razão social e o CNPJ aparecem no rodapé da loja. Ao criar uma conta, agendar ou fazer um pedido, você concorda com estes Termos, com a Política de Privacidade e com as regras de cancelamento de cada serviço: a Política de Cancelamento da Estética e a Política de Trocas e Cancelamentos da Conveniência.\n\n## 1. Como funciona a sua conta?\n\n- Use dados verdadeiros e atualizados: nome, e-mail, celular e CPF. O CPF é usado nos comprovantes, no pagamento pelo app e para evitar fraudes.\n- A conta é pessoal. Mantenha a senha em sigilo: o que for feito com ela é responsabilidade de quem a possui.\n- O e-mail é confirmado por um código antes do primeiro acesso.\n- Podemos suspender contas com dados falsos, pedidos falsos, uso indevido de cupons ou tentativa de fraude, avisando o titular.\n- Você pode pedir a exclusão da conta a qualquer momento pelo WhatsApp (51) 9219-8686 ou e-mail contato@studio85poa.com.br.\n\n## 2. E a venda de bebida alcoólica?\n\n- A venda e a entrega de bebida alcoólica são proibidas para menores de 18 anos (Estatuto da Criança e do Adolescente, arts. 81 e 243, e Lei estadual 13.969/2012).\n- Para comprar bebida alcoólica, você informa a sua data de nascimento e declara ter 18 anos ou mais.\n- Na entrega ou na retirada, quem recebe também precisa ter 18 anos ou mais e mostrar um documento oficial com foto. Sem documento, com recebedor menor de idade ou com sinais claros de embriaguez, as bebidas alcoólicas não são entregues e o valor delas é devolvido. Os demais itens podem ser entregues normalmente.\n- Se beber, não dirija.\n\n## 3. Como funciona a estética automotiva?\n\n- O agendamento só está confirmado quando o app mostra o código da reserva. Os horários dependem da capacidade de cada turno.\n- Chegue com pelo menos 15 minutos de antecedência, para a equipe receber e vistoriar o veículo. Em caso de atraso, o atendimento pode ser remarcado conforme a disponibilidade do dia.\n- O valor depende do porte do veículo e é o exibido no agendamento. Serviços adicionais só são feitos com a sua autorização e cobrados à parte.\n- O pagamento é feito no local, na retirada do veículo, ou pelo app, quando essa opção estiver disponível.\n- Na chegada, a equipe confere o estado do veículo e registra avarias já existentes, podendo tirar fotos de antes e depois. Retire objetos de valor e avise sobre cuidados especiais, como adesivos, películas ou pinturas sensíveis.\n- Quando disponível, a Telebusca (leva e traz) busca e devolve o veículo no endereço informado, mediante a taxa mostrada no agendamento. Alguém precisa estar no local para entregar e receber o veículo.\n- Cancelamentos e reembolsos seguem a Política de Cancelamento da Estética.\n\n## 4. Como funciona um pedido na conveniência?\n\n- **Área e horário:** entregamos nos bairros atendidos, que aparecem quando você informa o CEP, e dentro do horário de funcionamento. A loja pode pausar os pedidos por alguns minutos em horários de muito movimento.\n- **Antes de confirmar:** a sacola mostra os itens, os preços, a taxa de entrega, os descontos, o total e a previsão de entrega. Ao confirmar, o pedido recebe um número na hora e você acompanha cada etapa pelo app.\n- **Preços e ofertas:** vale o preço mostrado no momento da confirmação. Ofertas valem pelo período anunciado ou enquanto durar o estoque informado. O preço \"de\" de uma oferta é o preço normal praticado pela loja.\n- **Estoque:** um produto pode acabar entre a escolha e a confirmação. Nesse caso, a sacola avisa antes de você confirmar. Se faltar algum item depois da confirmação, a loja avisa e só troca por outro com a sua concordância. Se não houver troca, o valor do item é devolvido.\n- **Pedido mínimo e entrega grátis:** quando houver, aparecem na sacola antes de confirmar.\n- **Pedidos suspeitos:** a loja pode recusar pedidos com indícios de fraude, avisando o cliente e devolvendo o que tiver sido pago.\n\n## 5. Quais são as formas de pagamento?\n\n- **Pelo app:** Pix ou cartão de crédito, processados pelo Pagar.me (Stone). O número do cartão vai direto do seu aparelho para o Pagar.me: o Studio 85 não vê nem guarda os dados do cartão. Quando houver taxa do cartão, ela é mostrada antes de pagar.\n- O pedido pago pelo app só vai para a loja depois que o pagamento é confirmado. Um Pix não pago dentro do prazo cancela o pedido automaticamente.\n- **Na entrega ou na retirada:** dinheiro (diga se precisa de troco e para quanto) ou cartão na maquininha.\n- O sistema antifraude do meio de pagamento pode recusar uma transação. Nesse caso, você pode tentar de novo ou trocar para pagar na entrega.\n\n## 6. Como funcionam a entrega e a retirada?\n\n- A previsão de entrega é uma estimativa e pode mudar com chuva, trânsito ou movimento. Você acompanha tudo pelo app e recebe avisos pelo WhatsApp.\n- Cada entrega tem um **código de 4 números** que aparece no app. Passe o código só pessoalmente, na hora de receber. Nunca informe o código por mensagem ou ligação: o entregador só conclui a entrega com ele.\n- Alguém precisa estar no endereço para receber. Se ninguém atender, o entregador aguarda até 10 minutos e tenta contato por ligação ou WhatsApp. Sem retorno, o pedido volta para a loja e segue a Política de Trocas e Cancelamentos.\n- O entregador pode deixar de entregar em situação de risco para ele.\n- Na retirada, busque o pedido no balcão do Studio 85 quando o app mostrar \"Pronto para retirada\".\n\n## 7. Como funcionam os cupons?\n\n- Só valem cupons divulgados pelos canais oficiais do Studio 85.\n- As regras de cada cupom (validade, valor mínimo, limite de usos, primeiro pedido) aparecem ao aplicá-lo. Cupons não se acumulam e não podem ser trocados por dinheiro.\n- O uso fraudulento de cupons pode levar ao cancelamento do pedido e da conta.\n\n## 8. E as avaliações?\n\nDepois de receber, você pode dar uma nota e escrever um comentário sobre o pedido. Usamos as avaliações para melhorar o atendimento. Comentários ofensivos ou com dados pessoais de terceiros podem ser removidos.\n\n## 9. O que não é permitido?\n\n- Desrespeitar a equipe ou os entregadores, ou colocá-los em risco.\n- Fazer pedidos falsos, usar dados de terceiros sem autorização ou tentar fraudar pagamentos e cupons.\n- Comprar bebida alcoólica para entregar a menores de 18 anos.\n\n## 10. Quais são as responsabilidades de cada um?\n\n- O Studio 85 responde pelos serviços prestados e pelos produtos vendidos, nos termos do Código de Defesa do Consumidor.\n- Você é responsável pelas informações que fornece, como o endereço de entrega e o ponto de referência. Falhas causadas por informação errada ou por fatos fora do nosso controle são analisadas caso a caso, sem prejuízo dos seus direitos de consumidor.\n\n## 11. Estes Termos podem mudar?\n\nSim. A data e a versão vigente ficam sempre nesta página. Quando houver mudança relevante, avisaremos pelo app, por e-mail ou pelo WhatsApp e, se necessário, pediremos um novo aceite.\n\n## 12. Como falar com a gente?\n\n- Atendimento pelo WhatsApp (51) 9219-8686 ou e-mail contato@studio85poa.com.br. Respondemos em até 5 dias úteis, normalmente bem antes.\n- Se preferir, você também pode procurar o consumidor.gov.br ou o Procon.\n- Fica eleito o foro do domicílio do consumidor.",
    },
    {
      slug: "privacy_policy",
      version: "2.0",
      title: "Política de Privacidade",
      contentMarkdown: "Esta Política explica como o **Studio 85** trata os seus dados pessoais na estética automotiva e na conveniência, de acordo com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018, a LGPD).\n\n## Resumo rápido\n\n- Usamos seus dados para agendar serviços, vender e entregar produtos, receber pagamentos e manter sua conta segura.\n- A data de nascimento só é pedida para comprar bebida alcoólica. Na entrega, o documento com foto é apenas conferido: não fotografamos nem guardamos o documento.\n- A localização usada é a do entregador, só enquanto o seu pedido está a caminho. Ela é apagada quando a entrega termina.\n- Os dados do cartão vão direto para o Pagar.me (Stone): não passam pelo Studio 85.\n- Não vendemos seus dados.\n- Você pode pedir acesso, correção ou exclusão a qualquer momento pelo WhatsApp (51) 9219-8686 ou e-mail contato@studio85poa.com.br.\n\n## 1. Quem cuida dos seus dados?\n\nO controlador dos dados é o **Studio 85** (R. Amapá, 16 - Cavalhada, Porto Alegre/RS; razão social e CNPJ no rodapé da loja). O próprio Studio 85 presta os serviços de estética e vende e entrega os produtos da conveniência, com equipe e entregadores próprios: não há distribuidores ou lojas parceiras recebendo os seus pedidos.\n\n## 2. Quais dados usamos?\n\n- **Conta:** nome, e-mail, celular, CPF e senha (guardada só como código irreversível). Registramos também a data e o endereço IP do aceite dos termos.\n- **Estética automotiva:** veículos (marca, modelo, placa, cor, ano e porte), agendamentos, serviços, valores, observações, fotos de antes e depois do atendimento e, na Telebusca, o endereço de retirada e devolução do veículo.\n- **Conveniência:** endereços de entrega, pedidos e itens, forma de pagamento, troco, cupons usados, avaliações e comentários. Para bebida alcoólica, a data de nascimento e o registro de que o documento foi conferido na entrega (apenas \"conferido\", sem cópia do documento).\n- **Pagamentos pelo app:** situação do pagamento, valor, bandeira e os 4 últimos números do cartão. O número completo e o código de segurança ficam só com o Pagar.me.\n- **Entregadores:** nome, celular, veículo e, durante a entrega, a localização do celular.\n- **Uso do site:** registros de acesso exigidos por lei e uma contagem anônima de visitas (veja a seção de cookies).\n\n## 3. Para que usamos e com qual base legal?\n\n- **Agendar, prestar o serviço, vender, entregar e dar atendimento:** execução do contrato com você (LGPD, art. 7º, V).\n- **Conferir a idade na venda de bebida alcoólica:** cumprimento de obrigação legal (art. 7º, II), pelo Estatuto da Criança e do Adolescente e pela Lei estadual 13.969/2012.\n- **Emitir comprovantes e notas e cumprir obrigações fiscais:** obrigação legal (art. 7º, II).\n- **Prevenir fraudes e proteger a conta e os pagamentos:** legítimo interesse e proteção do crédito (art. 7º, IX e X).\n- **Guardar registros de acesso:** obrigação legal (Marco Civil da Internet, art. 15).\n- **Melhorar o app com estatísticas anônimas:** legítimo interesse, sem identificar você.\n- **Enviar novidades e promoções:** legítimo interesse, com a opção de deixar de receber a qualquer momento.\n- **Defender direitos em processos:** exercício regular de direitos (art. 7º, VI).\n\n## 4. Como funciona a conferência de idade?\n\n- A data de nascimento é pedida apenas quando o pedido tem bebida alcoólica e fica no seu cadastro para as próximas compras.\n- Na entrega ou na retirada, o entregador olha um documento oficial com foto para confirmar que quem recebe tem 18 anos ou mais.\n- Não fotografamos, não copiamos e não guardamos o documento. Registramos só que a conferência foi feita.\n- Para outras pessoas, a sua data de nascimento não aparece: a equipe vê apenas que a maioridade foi confirmada.\n\n## 5. Como funciona a localização na entrega?\n\n- A localização vem só do celular do entregador, e só enquanto o pedido está \"a caminho\".\n- Quem vê: você, na tela do seu pedido, e a loja. Guardamos apenas a última posição, que é apagada quando a entrega é concluída ou cancelada.\n- O mapa do acompanhamento usa o OpenStreetMap: ao abrir o mapa, o seu navegador busca as imagens nos servidores da Fundação OpenStreetMap, que recebem o seu endereço IP, como qualquer site que você visita.\n- A localização do seu aparelho não é coletada. A seção \"Onde estamos\" da página inicial usa um mapa do Google, que também recebe o endereço IP de quem abre a página.\n\n## 6. Como funcionam os pagamentos?\n\n- Pix e cartão pelo app são processados pelo Pagar.me (Stone). Para isso, enviamos a eles seu nome, e-mail, CPF, celular e o valor da compra. O Pagar.me também é responsável pelos dados que trata na análise antifraude e no Pix, conforme o aviso de privacidade da própria Stone.\n- Na entrega ou retirada, o pagamento é feito em dinheiro ou na maquininha, e registramos só a forma e o valor.\n\n## 7. Que mensagens enviamos?\n\n- Avisos do agendamento e do pedido (confirmação, aceite, saída para entrega, código de entrega, carro pronto) por WhatsApp e e-mail, porque fazem parte do serviço.\n- Novidades e promoções pelo WhatsApp, de vez em quando. Para não receber mais, é só pedir pelo WhatsApp do Studio 85.\n\n## 8. Com quem compartilhamos?\n\n- **Entregadores do Studio 85:** nome, celular, endereço, itens, observações e forma de pagamento, apenas do pedido que estão levando e enquanto a entrega está em andamento.\n- **Pagar.me (Stone):** dados necessários ao pagamento pelo app.\n- **Serviço de envio de WhatsApp e provedor de e-mail:** para mandar os avisos.\n- **Hospedagem do site e banco de dados:** onde os dados ficam guardados com segurança.\n- **Consulta de CEP (BrasilAPI e ViaCEP):** recebem apenas o CEP digitado, para preencher o endereço.\n- **Contabilidade e autoridades:** quando a lei exigir.\n- Todos recebem só o necessário para a sua função. Não vendemos nem alugamos dados pessoais.\n\n## 9. Os dados vão para fora do Brasil?\n\nAlguns serviços que usamos podem tratar dados fora do Brasil, como o WhatsApp, os mapas e provedores de nuvem. Nesses casos, exigimos as garantias previstas na LGPD (arts. 33 a 36), como cláusulas contratuais de proteção de dados.\n\n## 10. Quais cookies e dados do navegador usamos?\n\n- **Cookie de sessão:** necessário para manter você conectado com segurança.\n- **No navegador:** preferência de tema claro ou escuro, itens da sacola, a confirmação de maioridade da loja e o rascunho do agendamento. Ficam só no seu aparelho.\n- **Contagem anônima:** para saber quantas pessoas abrem o site, a loja e o agendamento, o navegador gera um código aleatório que vale só enquanto a aba está aberta e não identifica você.\n- Não usamos cookies de publicidade nem rastreamento de terceiros para anúncios.\n\n## 11. Por quanto tempo guardamos?\n\n- **Conta:** enquanto estiver ativa ou até você pedir a exclusão.\n- **Pedidos, agendamentos, pagamentos e notas:** 5 anos, pelas obrigações fiscais e pelos prazos do Código de Defesa do Consumidor. Depois da exclusão da conta, esses registros ficam anonimizados sempre que possível.\n- **Registros de acesso:** 6 meses, como exige o Marco Civil da Internet.\n- **Localização do entregador:** só durante a entrega; é apagada quando ela termina.\n- **Fotos do atendimento da estética:** enquanto forem úteis para o histórico do serviço; você pode pedir a exclusão.\n\n## 12. Como protegemos os dados?\n\n- O CPF é guardado criptografado e a senha só como código irreversível.\n- O acesso aos dados é restrito a quem precisa deles para atender você. O entregador vê apenas o pedido que está levando.\n- A comunicação com o site é protegida (HTTPS).\n- Se acontecer um incidente de segurança que possa trazer risco a você, avisaremos os titulares afetados e a Autoridade Nacional de Proteção de Dados (ANPD), como manda a lei.\n\n## 13. Quais são os seus direitos e como pedir?\n\n- Você pode pedir, de graça: confirmação de que tratamos seus dados, acesso, correção, anonimização, bloqueio ou eliminação de dados desnecessários, portabilidade, informação sobre com quem compartilhamos, eliminação dos dados e revisão de decisões automatizadas, além de se opor a tratamentos baseados em legítimo interesse (LGPD, art. 18).\n- Para pedir, fale pelo WhatsApp (51) 9219-8686 ou e-mail contato@studio85poa.com.br. Podemos confirmar a sua identidade antes de atender, para proteger os seus dados.\n- Você também pode reclamar à ANPD (gov.br/anpd).\n\n## 14. E crianças e adolescentes?\n\nO app é voltado a maiores de 18 anos. Bebida alcoólica nunca é vendida a menores. Se identificarmos uma conta de menor de idade, a compra de bebida alcoólica é bloqueada e a conta pode ser excluída.\n\n## 15. Qual é o canal de privacidade?\n\nAssuntos de privacidade e proteção de dados são atendidos pela administração do Studio 85, pelo WhatsApp (51) 9219-8686 ou e-mail contato@studio85poa.com.br.\n\n## 16. Esta Política pode mudar?\n\nSim. A versão vigente fica sempre nesta página. Se houver mudança relevante, por exemplo uma nova finalidade para os dados, avisaremos pelo app, por e-mail ou pelo WhatsApp antes de ela valer.",
    },
    {
      slug: "cancellation_policy",
      version: "1.1",
      title: "Política de Cancelamento — Estética automotiva",
      contentMarkdown: "Esta política vale para os **agendamentos da estética automotiva** (lavagem, higienização, polimento e demais serviços no veículo). Para os pedidos da conveniência, veja a Política de Trocas e Cancelamentos da Conveniência.\n\n## Pagamento no local\n\nEnquanto o pagamento for feito na retirada do veículo, você pode cancelar pelo app sem custo até o atendimento começar. O horário volta a ficar livre para outros clientes.\n\n## Pagamentos antecipados pelo app\n\n- Cancelamento com **4 horas ou mais** de antecedência: reembolso de 100% do valor pago.\n- Cancelamento com **menos de 4 horas**: reembolso de 50% do valor pago.\n- Descontos e cupons não são convertidos em dinheiro.\n- Falhas do estabelecimento e o direito de arrependimento previsto no Código de Defesa do Consumidor são analisados caso a caso.\n\n## Não comparecimento\n\nAgendamentos sem comparecimento podem ser registrados como \"não compareceu\". Se não for possível cancelar pelo app, avise pelo WhatsApp (51) 9219-8686 ou e-mail contato@studio85poa.com.br.",
    },
    {
      slug: "store_cancellation_policy",
      version: "1.0",
      title: "Trocas e Cancelamentos — Conveniência",
      contentMarkdown: "Esta política vale para os **pedidos da conveniência** do Studio 85 (bebidas, gelo, carvão, petiscos e demais produtos). Os agendamentos da estética automotiva seguem a Política de Cancelamento da Estética.\n\n## 1. Posso cancelar antes de o pedido sair?\n\nSim. Enquanto o pedido aparecer como **Pedido recebido** ou **Separando**, use o botão \"Cancelar pedido\" na tela do pedido, sem custo. Os itens voltam para a loja e, se você pagou pelo app, o estorno é automático. Depois que o pedido fica pronto ou sai para entrega, fale com a loja pelo WhatsApp.\n\n## 2. Posso recusar na hora da entrega?\n\nSim. Você pode recusar o pedido quando ele chegar. Nesse caso devolvemos o valor integral, inclusive a taxa de entrega (Código de Defesa do Consumidor, art. 49).\n\n## 3. Posso desistir depois de receber?\n\nVocê tem até 7 dias depois de receber para desistir da compra (CDC, art. 49), pelo mesmo canal da compra ou pelo WhatsApp. Confirmamos o recebimento do pedido na hora.\n\n- **Produtos lacrados e bem conservados:** aceitamos a devolução. Combinamos a busca ou você traz ao Studio 85, e devolvemos o valor pago.\n- **Gelo, itens abertos, gelados que esquentaram ou já consumidos:** avaliamos caso a caso, de acordo com a lei.\n\n## 4. E se o produto chegar com problema?\n\nSe algum item chegar avariado, vazando, vencido, com lacre violado, diferente do pedido ou faltando:\n\n- Avise pelo WhatsApp com o número do pedido e, se possível, uma foto. Quanto antes, melhor, mas o prazo legal para reclamar é de 30 dias depois da entrega (CDC, art. 26).\n- Você escolhe: troca do item, devolução do valor dele ou abatimento no preço (CDC, art. 18).\n\n## 5. E se a bebida chegar quente?\n\nBebida anunciada como gelada que chega quente pode ser trocada ou ter o valor devolvido. Conte quais itens e quantos vieram quentes.\n\n## 6. E se não tiver ninguém para receber?\n\nO entregador aguarda até 10 minutos no endereço e tenta contato por ligação e WhatsApp. Sem retorno, o pedido volta para a loja e é cancelado. Se você pagou pelo app, devolvemos o valor dos produtos. A taxa de entrega não é devolvida nesse caso, porque o entregador foi até o endereço; se houve falha nossa no contato, devolvemos tudo.\n\n## 7. E se faltar documento para a bebida alcoólica?\n\nSem documento oficial com foto, com recebedor menor de 18 anos ou com sinais claros de embriaguez, as bebidas alcoólicas não são entregues (Lei estadual 13.969/2012) e o valor delas é devolvido. Os outros itens do pedido podem ser entregues normalmente.\n\n## 8. E se a loja precisar cancelar?\n\nSe faltar produto, não houver entregador, o endereço estiver fora da área, houver risco na entrega ou indício de fraude, a loja pode cancelar o pedido. Você é avisado pelo app e pelo WhatsApp, e o valor pago pelo app é estornado automaticamente.\n\n## 9. E se o pedido atrasar muito?\n\nSe o pedido não chegar em até 30 minutos depois do fim da previsão mostrada no app, você pode cancelar sem custo pelo WhatsApp, mesmo que ele já tenha saído.\n\n## 10. O que acontece com o cupom?\n\nSe o pedido for cancelado, o uso do cupom não é contado e ele volta a valer, desde que ainda esteja dentro da validade. Cupons não são trocados por dinheiro.\n\n## 11. Como pedir e em quanto tempo recebo?\n\n- Pelo botão na tela do pedido (antes de sair) ou pelo WhatsApp (51) 9219-8686 ou e-mail contato@studio85poa.com.br. Respondemos em até 5 dias úteis, normalmente bem antes.\n- **Pix pelo app:** o estorno volta para a conta de origem, normalmente em poucos minutos.\n- **Cartão pelo app:** pedimos o estorno ao Pagar.me no mesmo dia; ele aparece na fatura conforme o prazo do seu banco, que pode levar até duas faturas.\n- **Dinheiro ou maquininha:** devolvemos pelo mesmo meio ou por Pix, como você preferir.",
    },
  ];

  for (const doc of legalDocs) {
    await prisma.legalDocument.upsert({
      where: { slug: doc.slug },
      update: { title: doc.title, version: doc.version, contentMarkdown: doc.contentMarkdown },
      create: doc,
    });
  }
  console.log('✓ Documentos legais (LGPD) sincronizados');

  // 5.1 Mensagens automáticas de WhatsApp (editáveis em Configurações)
  const messageTemplates = [
    {
      key: 'APPOINTMENT_CONFIRMED',
      title: 'Agendamento confirmado',
      body: [
        'Olá, {primeiro_nome}! Seu horário no {empresa} está confirmado para {data} às {hora}.',
        '{aviso_chegada} {retirada}',
        '',
        'Serviços: {servicos}',
        'Veículo: {veiculo} ({placa})',
        'Valor: {total}',
        'Código: {codigo}',
        '',
        'Endereço: {endereco}',
      ].join('\n'),
      isActive: true,
      attachPhotos: false,
    },
    {
      key: 'CAR_READY',
      title: 'Carro pronto para retirada',
      body: [
        'Olá, {primeiro_nome}! Seu {veiculo} ({placa}) está pronto para retirada no {empresa}.',
        '',
        'Valor: {total}',
        'Endereço: {endereco}',
        '',
        'Obrigado pela preferência!',
      ].join('\n'),
      isActive: true,
      attachPhotos: true,
    },
    {
      key: 'APPOINTMENT_CANCELLED',
      title: 'Agendamento desmarcado',
      body: [
        'Olá, {primeiro_nome}! Seu horário no {empresa} de {data} às {hora} ({servicos}) foi desmarcado.',
        '',
        'Para marcar outro horário, é só responder esta mensagem ou agendar pelo app.',
      ].join('\n'),
      isActive: true,
      attachPhotos: false,
    },
  ];
  for (const template of messageTemplates) {
    await prisma.messageTemplate.upsert({
      where: { key: template.key },
      update: {},
      create: template,
    });
  }
  console.log('✓ Mensagens automáticas de WhatsApp sincronizadas');

  // 6. Usuários do Sistema
  // Contas de teste com senha simples SÓ fora de produção. Em produção o admin vem de
  // SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD (senha forte) e nenhuma conta de teste é criada.
  const isProduction = process.env.NODE_ENV === 'production';
  const usersToSeed: { name: string; email: string; password: string; role: string; phone: string; cpf: string }[] = [];

  if (isProduction) {
    const email = process.env.SEED_ADMIN_EMAIL || 'contato@studio85poa.com.br';
    const password = process.env.SEED_ADMIN_PASSWORD || '12345678';
    if (email && password.length >= 8) {
      usersToSeed.push({
        name: process.env.SEED_ADMIN_NAME || 'Studio 85 Admin',
        email,
        password,
        role: 'ADMIN',
        phone: process.env.SEED_ADMIN_PHONE || '5192198686',
        cpf: process.env.SEED_ADMIN_CPF || '',
      });
    } else {
      console.log('! Produção: defina SEED_ADMIN_EMAIL e SEED_ADMIN_PASSWORD (8+ caracteres) para criar o admin.');
    }
  } else {
    usersToSeed.push(
      {
        name: 'Studio 85 Admin',
        email: 'contato@studio85poa.com.br',
        password: '12345678',
        role: 'ADMIN',
        phone: '5192198686',
        cpf: '',
      },
      {
        name: 'Idelcio Forest',
        email: 'idelcioforest@gmail.com',
        password: '12345678',
        role: 'CLIENT',
        phone: '51999999999',
        cpf: '11111111111',
      },
      {
        name: 'Ide (Cliente Teste)',
        email: 'ide@gmail.com',
        password: '12345678',
        role: 'CLIENT',
        phone: '51988888888',
        cpf: '22222222222',
      },
    );
  }

  for (const u of usersToSeed) {
    const passwordHash = await argon2.hash(u.password, {
      algorithm: argon2.Algorithm.Argon2id,
      memoryCost: 65536,
      timeCost: 3,
    });

    const roleRecord = await prisma.role.findUnique({ where: { name: u.role } });
    if (!roleRecord) continue;

    const existingUser = await prisma.user.findUnique({ where: { email: u.email } });

    if (existingUser) {
      await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          passwordHash,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
      console.log(`✓ Usuário atualizado: ${u.email} (Role: ${u.role})`);
    } else {
      await prisma.user.create({
        data: {
          name: u.name,
          email: u.email,
          phone: u.phone || null,
          cpfEncrypted: u.cpf ? encryptCPF(u.cpf) : null,
          cpfLookupHash: u.cpf ? hashCPF(u.cpf) : null,
          passwordHash,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          roles: {
            create: {
              roleId: roleRecord.id,
            },
          },
        },
      });
      console.log(
        isProduction
          ? `✓ Usuário criado: ${u.email} (Role: ${u.role})`
          : `✓ Usuário criado: ${u.email} (Senha: ${u.password} | Role: ${u.role})`,
      );
    }
  }

  // 7. Veículo de teste na garagem do cliente
  const testClient = await prisma.user.findUnique({ where: { email: 'ide@gmail.com' } });
  if (testClient) {
    const hasVehicle = await prisma.vehicle.findFirst({ where: { userId: testClient.id } });
    if (!hasVehicle) {
      await prisma.vehicle.create({
        data: {
          userId: testClient.id,
          plate: 'HND2B34',
          internalCode: 'VH-5EED01',
          make: 'Honda',
          model: 'Civic',
          year: 2022,
          color: 'Preto',
          sizeCategory: 'MEDIUM',
        },
      });
      console.log('✓ Veículo de teste cadastrado para ide@gmail.com');
    }
  }

  console.log('Seed concluído com êxito!');
}

main()
  .catch((e) => {
    console.error('Erro no seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
