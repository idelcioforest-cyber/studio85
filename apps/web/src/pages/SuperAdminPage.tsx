import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChartCard, ColumnChart, LineChart, RankedBars } from '../components/charts';
import { api } from '../lib/api';
import { formatDateShort, formatPhone, formatPrice } from '../lib/format';

interface AreaSteps {
  views: number;
  interested: number;
  done: number;
}

interface Overview {
  period: { from: string; to: string; days: number };
  users: {
    clients: number;
    signups: number;
    activeInPeriod: number;
    activeToday: number;
    pendingVerification: number;
    incompleteProfile: number;
    neverBooked: number;
  };
  funnel: { visits: number; bookingOpen: number; bookingSlot: number; bookingDone: number; abandoned: number };
  attention: { store: AreaSteps; wash: AreaSteps };
  store: {
    appOrders: number;
    counterSales: number;
    revenueCents: number;
    averageTicketCents: number;
    buyers: number;
    deliveries: number;
    pickups: number;
    cancelled: number;
  };
  topProducts: { name: string; quantity: number }[];
  bookings: { total: number; app: number; staff: number; cancelled: number; noShow: number; delivered: number };
  catalog: { servicesActive: number; servicesInactive: number; categories: number };
  subscriptionsActive: number;
  online: {
    count: number;
    netCents: number;
    platformFeeCents: number;
    store: { count: number; netCents: number };
    wash: { count: number; netCents: number };
  };
  whatsappSent: number;
  topServices: { name: string; count: number }[];
  unfinishedSignups: { name: string; email: string | null; phone: string | null; createdAt: string; reason: string }[];
  series: {
    day: string;
    visits: number;
    activeUsers: number;
    signups: number;
    bookingsApp: number;
    bookingsStaff: number;
    storeViews: number;
    washViews: number;
    storeSales: number;
  }[];
}

const PERIODS = [
  [7, 'Últimos 7 dias'],
  [30, 'Últimos 30 dias'],
  [90, 'Últimos 90 dias'],
] as const;

// Dia em que a conta por área (conveniência x estética automotiva) começou
const AREAS_SINCE = '29/12/2026';
const STORE_COLOR = 'var(--viz-1)';
const WASH_COLOR = 'var(--viz-2)';

const n = (v: number) => v.toLocaleString('pt-BR');
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');
const brDate = (iso: string) => iso.split('-').reverse().join('/');
const shortDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const axisCount = (v: number) => (Number.isInteger(v) ? n(v) : '');

type Tile = [label: string, value: string, hint: string];

function Tiles({ items, columns = 'lg:grid-cols-4' }: { items: Tile[]; columns?: string }) {
  return (
    <dl className={`grid grid-cols-2 gap-3 ${columns}`}>
      {items.map(([label, value, hint]) => (
        <div key={label} className="card min-w-0 p-4">
          <dt className="text-xs font-semibold leading-snug text-ink-muted">{label}</dt>
          <dd className="mt-1 truncate text-xl font-extrabold text-ink" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {value}
          </dd>
          <dd className="text-xs leading-snug text-ink-muted">{hint}</dd>
        </div>
      ))}
    </dl>
  );
}

function SectionTitle({ id, title, text }: { id: string; title: string; text: string }) {
  return (
    <div>
      <h2 id={id} className="text-lg font-extrabold tracking-tight text-ink">
        {title}
      </h2>
      <p className="text-sm text-ink-muted">{text}</p>
    </div>
  );
}

/** Conveniência x estética automotiva em cada etapa: tabela com barras (serve de gráfico e de tabela) */
function AttentionTable({ store, wash }: { store: AreaSteps; wash: AreaSteps }) {
  const rows: [string, string, number, number][] = [
    ['Viram', 'abriram a página', store.views, wash.views],
    ['Se interessaram', 'sacola · agendamento aberto', store.interested, wash.interested],
    ['Fecharam', 'pedido feito · horário confirmado', store.done, wash.done],
  ];
  const cell = (value: number, max: number, color: string, base: number) => (
    <td className="px-2 py-2.5 align-top">
      <span className="block text-base font-extrabold text-ink" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {n(value)}
        {base > 0 && value !== base && <span className="ml-1 text-xs font-semibold text-ink-muted">{pct(value, base)}</span>}
      </span>
      <span className="mt-1 block h-2 rounded-full bg-subtle" aria-hidden="true">
        <span className="block h-2 rounded-full" style={{ width: `${max > 0 ? Math.max(value > 0 ? 4 : 0, (value / max) * 100) : 0}%`, background: color }} />
      </span>
    </td>
  );
  const max = Math.max(...rows.flatMap(([, , a, b]) => [a, b]), 0);
  return (
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">Conveniência e estética automotiva em cada etapa; a porcentagem é sobre quem viu</caption>
      <thead>
        <tr className="text-left text-xs text-ink-muted">
          <th scope="col" className="w-[34%] px-2 pb-1 font-semibold">
            Etapa
          </th>
          {[
            ['Conveniência', STORE_COLOR],
            ['Estética automotiva', WASH_COLOR],
          ].map(([name, color]) => (
            <th key={name} scope="col" className="px-2 pb-1 font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 flex-shrink-0 rounded-sm" style={{ background: color }} aria-hidden="true" />
                {name}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rows.map(([label, hint, a, b]) => (
          <tr key={label}>
            <th scope="row" className="px-2 py-2.5 text-left align-top font-semibold text-ink">
              {label}
              <span className="block text-xs font-normal text-ink-muted">{hint}</span>
            </th>
            {cell(a, max, STORE_COLOR, store.views)}
            {cell(b, max, WASH_COLOR, wash.views)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function verdict({ store, wash }: Overview['attention']): string {
  if (store.views + wash.views === 0) return `Ainda sem visitas contadas por área neste período (a conta começou em ${AREAS_SINCE}).`;
  if (store.views === wash.views) return `Conveniência e estética automotiva empataram: ${n(store.views)} visitas cada.`;
  const [lead, other] = store.views > wash.views ? ['A conveniência', 'a estética automotiva'] : ['A estética automotiva', 'a conveniência'];
  return `${lead} chamou mais atenção: ${n(Math.max(store.views, wash.views))} visitas contra ${n(Math.min(store.views, wash.views))} de ${other}.`;
}

/**
 * Área do dono da plataforma: quem entra, o que mais chama atenção, as vendas da conveniência e a estética automotiva.
 * Os números da equipe não entram.
 */
export default function SuperAdminPage() {
  const [days, setDays] = useState<number>(30);
  const { data, isLoading, isError, isPlaceholderData } = useQuery({
    queryKey: ['super', 'overview', days],
    queryFn: () => api<Overview>(`/super/overview?days=${days}`),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });

  const points = (data?.series ?? []).map((p) => ({ ...p, label: shortDay(p.day), title: brDate(p.day) }));

  return (
    <div className="animate-fadeIn mx-auto max-w-6xl space-y-6">
      <header>
        <p className="eyebrow">Plataforma</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Como o app está sendo usado</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Quem entra, o que mais chama atenção (conveniência ou estética automotiva), as vendas e os agendamentos. A equipe não entra nos números.
        </p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="super-period" className="label">
            Período
          </label>
          <select id="super-period" value={days} onChange={(e) => setDays(Number(e.target.value))} className="field">
            {PERIODS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {data && (
          <p className="pb-2.5 text-sm text-ink-muted">
            {brDate(data.period.from)} a {brDate(data.period.to)}
          </p>
        )}
      </div>

      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar os indicadores.
        </p>
      )}
      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando indicadores…</p>}

      {data && (
        <div className={`space-y-8 transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={isPlaceholderData}>
          {/* ------------------------------------------------ quem entra e o que olha */}
          <section className="space-y-4" aria-labelledby="super-attention">
            <SectionTitle id="super-attention" title="Quem entra e o que mais chama atenção" text={verdict(data.attention)} />
            <Tiles
              items={[
                ['Visitas ao app', n(data.funnel.visits), 'abriram o site ou o app'],
                ['Clientes que entraram', n(data.users.activeInPeriod), `logados · ${n(data.users.activeToday)} hoje`],
                ['Viram a conveniência', n(data.attention.store.views), `${pct(data.attention.store.views, data.funnel.visits)} das visitas`],
                ['Viram a estética automotiva', n(data.attention.wash.views), `${pct(data.attention.wash.views, data.funnel.visits)} das visitas`],
              ]}
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <ChartCard title="Conveniência x estética automotiva" subtitle={`Pessoas em cada etapa no período (contando desde ${AREAS_SINCE}). Quem entra logado cai direto na conveniência, então compare também o interesse.`}>
                <AttentionTable store={data.attention.store} wash={data.attention.wash} />
              </ChartCard>
              <ChartCard title="O que viram por dia" subtitle="Visitas à conveniência e à estética automotiva (a mesma pessoa pode ver as duas)">
                <ColumnChart
                  points={points.map((p) => ({ label: p.label, title: p.title, values: [p.storeViews, p.washViews] }))}
                  series={[
                    { name: 'Conveniência', color: STORE_COLOR },
                    { name: 'Estética automotiva', color: WASH_COLOR },
                  ]}
                  format={n}
                  axisFormat={axisCount}
                  ariaLabel="Visitas por dia à conveniência e à estética automotiva"
                />
              </ChartCard>
            </div>
          </section>

          {/* ------------------------------------------------ conveniência */}
          <section className="space-y-4" aria-labelledby="super-store">
            <SectionTitle id="super-store" title="Conveniência" text="Pedidos pelo app, vendas no balcão e o que mais sai. Cancelados não entram no faturado." />
            <Tiles
              columns="lg:grid-cols-3"
              items={[
                ['Faturado', formatPrice(data.store.revenueCents), `${n(data.store.appOrders + data.store.counterSales)} vendas · ticket médio ${formatPrice(data.store.averageTicketCents)}`],
                ['Pedidos pelo app', n(data.store.appOrders), `${n(data.store.deliveries)} entrega(s) · ${n(data.store.pickups)} retirada(s)`],
                ['Vendas no balcão', n(data.store.counterSales), 'pelo caixa da loja'],
                ['Clientes que compraram pelo app', n(data.store.buyers), 'pessoas diferentes'],
                ['Pagos online', n(data.online.store.count), `${formatPrice(data.online.store.netCents)} · sem comissão da plataforma`],
                ['Cancelados', n(data.store.cancelled), 'pedidos e vendas do período'],
              ]}
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <ChartCard title="Do site até o pedido" subtitle="Pessoas em cada etapa no período">
                <RankedBars
                  color={STORE_COLOR}
                  format={n}
                  rows={[
                    { label: 'Entraram no app', value: data.funnel.visits },
                    { label: 'Viram a conveniência', value: data.attention.store.views, detail: pct(data.attention.store.views, data.funnel.visits) },
                    { label: 'Puseram produto na sacola', value: data.attention.store.interested, detail: pct(data.attention.store.interested, data.funnel.visits) },
                    { label: 'Fizeram o pedido', value: data.attention.store.done, detail: pct(data.attention.store.done, data.funnel.visits) },
                  ]}
                />
              </ChartCard>
              <ChartCard title="Mais vendidos" subtitle="Unidades no período (app e balcão)">
                {data.topProducts.length ? (
                  <RankedBars color={STORE_COLOR} format={n} rows={data.topProducts.map((p) => ({ label: p.name, value: p.quantity }))} />
                ) : (
                  <p className="py-6 text-center text-sm text-ink-muted">Nenhuma venda no período.</p>
                )}
              </ChartCard>
            </div>
          </section>

          {/* ------------------------------------------------ estética automotiva */}
          <section className="space-y-4" aria-labelledby="super-wash">
            <SectionTitle id="super-wash" title="Estética automotiva" text="Agendamentos, serviços e pagamentos da lavagem." />
            <Tiles
              columns="lg:grid-cols-3"
              items={[
                ['Agendamentos', n(data.bookings.total), `${n(data.bookings.app)} pelo app · ${n(data.bookings.staff)} pela equipe`],
                ['Cancelados / não vieram', `${n(data.bookings.cancelled)} / ${n(data.bookings.noShow)}`, 'agendamentos do período'],
                ['Serviços ativos', n(data.catalog.servicesActive), `${n(data.catalog.categories)} categoria(s)`],
                ['Pagos online', n(data.online.wash.count), formatPrice(data.online.wash.netCents)],
                ['Comissão da plataforma', formatPrice(data.online.platformFeeCents), 'só na lavagem paga online'],
                ['Assinaturas ativas', n(data.subscriptionsActive), 'hoje'],
              ]}
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <ChartCard title="Do site até o agendamento" subtitle="Pessoas em cada etapa no período">
                <RankedBars
                  color={WASH_COLOR}
                  format={n}
                  rows={[
                    { label: 'Entraram no app', value: data.funnel.visits },
                    { label: 'Viram a estética automotiva', value: data.attention.wash.views, detail: pct(data.attention.wash.views, data.funnel.visits) },
                    { label: 'Abriram o agendamento', value: data.funnel.bookingOpen, detail: pct(data.funnel.bookingOpen, data.funnel.visits) },
                    { label: 'Escolheram serviço e horário', value: data.funnel.bookingSlot, detail: pct(data.funnel.bookingSlot, data.funnel.visits) },
                    { label: 'Confirmaram o agendamento', value: data.funnel.bookingDone, detail: pct(data.funnel.bookingDone, data.funnel.visits) },
                  ]}
                />
              </ChartCard>
              <ChartCard title="Agendamentos por dia" subtitle="Feitos pelo cliente no app e lançados pela equipe">
                <ColumnChart
                  points={points.map((p) => ({ label: p.label, title: p.title, values: [p.bookingsApp, p.bookingsStaff] }))}
                  series={[
                    { name: 'Pelo app', color: 'var(--viz-1)' },
                    { name: 'Pela equipe', color: 'var(--viz-2)' },
                  ]}
                  format={n}
                  axisFormat={axisCount}
                  ariaLabel="Agendamentos por dia, pelo app e pela equipe"
                />
              </ChartCard>
            </div>
            <ChartCard
              title="Serviços mais agendados"
              subtitle={`No período · ${n(data.catalog.servicesActive)} serviço(s) ativo(s)${data.catalog.servicesInactive ? `, ${n(data.catalog.servicesInactive)} desativado(s)` : ''}`}
            >
              <RankedBars color={WASH_COLOR} format={n} rows={data.topServices.map((s) => ({ label: s.name, value: s.count }))} />
            </ChartCard>
          </section>

          {/* ------------------------------------------------ cadastros e clientes */}
          <section className="space-y-4" aria-labelledby="super-people">
            <SectionTitle id="super-people" title="Cadastros e clientes" text="Quem se cadastrou, quem entra e quem parou no meio." />
            <Tiles
              items={[
                ['Novos cadastros', n(data.users.signups), `${n(data.users.clients)} clientes no total`],
                ['Clientes que entraram', n(data.users.activeInPeriod), `${n(data.users.activeToday)} hoje`],
                ['Cadastros pela metade', n(data.users.pendingVerification + data.users.incompleteProfile), 'e-mail ou cadastro sem terminar'],
                ['Mensagens no WhatsApp', n(data.whatsappSent), 'enviadas no período'],
              ]}
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="super-unfinished">
                <h3 id="super-unfinished" className="text-sm font-bold text-ink">
                  Quem não finalizou
                </h3>
                <dl className="divide-y divide-line text-sm">
                  {[
                    ['Abriram o agendamento e não confirmaram', data.funnel.abandoned, `${pct(data.funnel.abandoned, data.funnel.bookingOpen)} de quem abriu, no período`],
                    ['Puseram na sacola e não pediram', Math.max(0, data.attention.store.interested - data.attention.store.done), `${pct(Math.max(0, data.attention.store.interested - data.attention.store.done), data.attention.store.interested)} de quem pôs, no período`],
                    ['Cadastraram e não confirmaram o e-mail', data.users.pendingVerification, 'até hoje'],
                    ['Cadastro incompleto (CPF, celular ou senha)', data.users.incompleteProfile, 'até hoje'],
                    ['Cadastrados que nunca agendaram', data.users.neverBooked, 'até hoje'],
                  ].map(([label, value, hint]) => (
                    <div key={label as string} className="flex items-baseline justify-between gap-3 py-2.5">
                      <dt className="min-w-0 text-ink">
                        {label}
                        <span className="block text-xs text-ink-muted">{hint}</span>
                      </dt>
                      <dd className="flex-shrink-0 text-xl font-extrabold text-ink" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {n(value as number)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
              <ChartCard title="Clientes que entraram por dia" subtitle="Clientes logados que usaram o app no dia">
                <LineChart
                  points={points.map((p) => ({ label: p.label, title: p.title, value: p.activeUsers }))}
                  color="var(--viz-1)"
                  format={n}
                  axisFormat={axisCount}
                  ariaLabel="Clientes que entraram por dia"
                  seriesName="clientes"
                />
              </ChartCard>
              <ChartCard title="Visitas por dia" subtitle="Abas do site ou do app abertas (uma por dia)">
                <LineChart
                  points={points.map((p) => ({ label: p.label, title: p.title, value: p.visits }))}
                  color="var(--viz-1)"
                  format={n}
                  axisFormat={axisCount}
                  ariaLabel="Visitas por dia"
                  seriesName="visitas"
                />
              </ChartCard>
              <ChartCard title="Novos cadastros por dia">
                <ColumnChart
                  points={points.map((p) => ({ label: p.label, title: p.title, values: [p.signups] }))}
                  series={[{ name: 'cadastros', color: 'var(--viz-1)' }]}
                  format={n}
                  axisFormat={axisCount}
                  ariaLabel="Novos cadastros por dia"
                />
              </ChartCard>
            </div>

            <section className="card overflow-hidden" aria-labelledby="super-signups">
              <h3 id="super-signups" className="border-b border-line px-4 py-3 text-sm font-bold text-ink">
                Cadastros não finalizados (mais recentes)
              </h3>
              {data.unfinishedSignups.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-ink-muted">Ninguém com cadastro pela metade.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {data.unfinishedSignups.map((u, i) => (
                    <li key={`${u.email}-${i}`} className="flex flex-col gap-0.5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-ink">{u.name}</span>
                        <span className="block truncate text-ink-muted">{[u.email, u.phone ? formatPhone(u.phone) : null].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="flex-shrink-0 text-xs text-ink-muted">
                        {u.reason} · {formatDateShort(u.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </section>

          <details className="card overflow-hidden">
            <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-ink">Números por dia (tabela)</summary>
            {/* Rola para o lado no celular: focável para quem usa o teclado */}
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Números por dia">
              <table className="w-full text-sm">
                <thead className="border-y border-line bg-subtle text-left text-xs text-ink-muted">
                  <tr>
                    {['Dia', 'Visitas', 'Viram a conveniência', 'Viram a estética', 'Vendas da conveniência', 'Clientes que entraram', 'Cadastros', 'Agend. app', 'Agend. equipe'].map((h) => (
                      <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {[...points].reverse().map((p) => (
                    <tr key={p.day}>
                      <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-semibold text-ink">
                        {p.title}
                      </th>
                      {[p.visits, p.storeViews, p.washViews, p.storeSales, p.activeUsers, p.signups, p.bookingsApp, p.bookingsStaff].map((v, k) => (
                        <td key={k} className="px-3 py-2 text-ink">
                          {n(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
