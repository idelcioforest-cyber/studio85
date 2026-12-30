import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, Minus, Bike, ClipboardList, PackageOpen, Star, AlertTriangle, Users } from 'lucide-react';
import { STORE_LOW_STOCK_UNITS, StoreOpenState, StoreSaleChannel, StoreSalePayment, storeChannelLabels, storePaymentLabels } from '@autowash/shared';
import { api } from '../../lib/api';
import { formatPrice } from '../../lib/format';
import { ChartCard, ColumnChart, RankedBars } from '../../components/charts';
import { StoreStateControls } from '../../components/store/AdminStoreParts';

type Period = 'today' | '7d' | '30d' | 'month';

interface Kpis {
  revenueCents: number;
  orders: number;
  averageTicketCents: number;
  grossProfitCents: number;
  deliveryFeesCents: number;
  discountCents: number;
  cancelled: number;
  cancellationRate: number;
  avgDeliveryMinutes: number | null;
  avgAcceptMinutes: number | null;
  averageRating: number | null;
  ratings: number;
}

interface Visits {
  visits: number;
  storeViews: number;
  storeAdds: number;
  storeOrders: number;
  washViews: number;
  bookingOpen: number;
  bookingDone: number;
}

interface Dashboard {
  period: Period;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  kpis: Kpis;
  previous: Kpis;
  visits: { current: Visits; previous: Visits };
  people: {
    current: { signups: number; active: number };
    previous: { signups: number; active: number };
    clients: number;
    pendingVerification: number;
    incompleteProfile: number;
  };
  series: { day: string; revenue: number; orders: number }[];
  byHour: { hour: number; revenue: number; orders: number }[];
  heat: number[][];
  topProducts: { name: string; quantity: number; revenue: number; profit: number | null }[];
  payments: { label: string; count: number; revenue: number }[];
  neighborhoods: { label: string; count: number; revenue: number }[];
  fulfillment: { label: string; count: number; revenue: number }[];
  customers: { total: number; returning: number; new: number; top: { name: string; count: number; revenue: number }[] };
  coupons: { label: string; count: number; revenue: number; discountCents: number }[];
  cancellations: { label: string; count: number }[];
  lowStock: { id: string; name: string; unitLabel: string | null; stockQty: number }[];
  stock: { valueCents: number; units: number; low: number; out: number; missingCost: number };
  live: Record<'PLACED' | 'ACCEPTED' | 'READY' | 'OUT_FOR_DELIVERY', number>;
}

const PERIODS: [Period, string][] = [
  ['today', 'Hoje'],
  ['7d', '7 dias'],
  ['30d', '30 dias'],
  ['month', 'Este mês'],
];
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const shortMoney = (cents: number) => (cents >= 100_000 ? `R$ ${(cents / 100_000).toFixed(1).replace('.', ',')} mil` : formatPrice(cents));
const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const people = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Painel de vendas da conveniência (separado da lavagem): o que está acontecendo agora, os números do período
 * comparados com o período anterior, horários de pico, produtos, clientes e estoque.
 */
export default function AdminStoreDashboardPage() {
  const [period, setPeriod] = useState<Period>('7d');
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'store', 'dashboard', period],
    queryFn: () => api<Dashboard>(`/admin/store/dashboard?period=${period}`),
    refetchInterval: 30_000,
  });
  const { data: settings } = useQuery({
    queryKey: ['admin', 'store', 'settings'],
    queryFn: () => api<{ state: StoreOpenState }>('/admin/store/settings'),
    refetchInterval: 30_000,
  });

  return (
    <div className="animate-fadeIn space-y-6">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Painel de vendas</h1>
          {data && (
            <p className="mt-1 text-sm text-ink-muted">
              {period === 'today' ? 'Hoje' : `${dayLabel(data.from)} a ${dayLabel(data.to)}`} · comparado com {period === 'today' ? 'ontem' : `${dayLabel(data.previousFrom)} a ${dayLabel(data.previousTo)}`}
            </p>
          )}
        </div>
        <div className="inline-grid grid-cols-4 gap-1 rounded-xl bg-subtle p-1" role="group" aria-label="Período">
          {PERIODS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={period === key}
              onClick={() => setPeriod(key)}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${period === key ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <StoreStateControls state={settings?.state} />

      {data && (
        <Link to="/admin/loja/pedidos" className="grid grid-cols-2 gap-2 rounded-2xl bg-zinc-950 p-3 text-white transition hover:opacity-95 sm:grid-cols-4">
          {(
            [
              ['PLACED', 'Novos', ClipboardList],
              ['ACCEPTED', 'Separando', PackageOpen],
              ['READY', 'Prontos', PackageOpen],
              ['OUT_FOR_DELIVERY', 'Na rua', Bike],
            ] as const
          ).map(([key, label, Icon]) => (
            <div key={key} className={`flex items-center gap-3 rounded-xl p-3 ${key === 'PLACED' && data.live.PLACED ? 'bg-red-600' : 'bg-white/5'}`}>
              <Icon className="h-5 w-5 text-amber-400" aria-hidden="true" />
              <div>
                <p className="text-2xl font-black leading-none">{data.live[key]}</p>
                <p className="text-xs text-zinc-300">{label} agora</p>
              </div>
            </div>
          ))}
        </Link>
      )}

      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando números…</p>}
      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar o painel.
        </p>
      )}

      {data && (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Kpi label="Faturamento" value={formatPrice(data.kpis.revenueCents)} now={data.kpis.revenueCents} before={data.previous.revenueCents} />
            <Kpi label="Pedidos" value={String(data.kpis.orders)} now={data.kpis.orders} before={data.previous.orders} />
            <Kpi label="Ticket médio" value={formatPrice(data.kpis.averageTicketCents)} now={data.kpis.averageTicketCents} before={data.previous.averageTicketCents} />
            <Kpi
              label="Lucro bruto"
              value={formatPrice(data.kpis.grossProfitCents)}
              now={data.kpis.grossProfitCents}
              before={data.previous.grossProfitCents}
              hint={data.kpis.revenueCents ? `${Math.round((data.kpis.grossProfitCents / Math.max(1, data.kpis.revenueCents - data.kpis.deliveryFeesCents)) * 100)}% de margem` : undefined}
            />
            <Kpi
              label="Entrega média"
              value={data.kpis.avgDeliveryMinutes != null ? `${data.kpis.avgDeliveryMinutes} min` : '—'}
              now={data.kpis.avgDeliveryMinutes ?? 0}
              before={data.previous.avgDeliveryMinutes ?? 0}
              lowerIsBetter
              hint={data.kpis.avgAcceptMinutes != null ? `aceite em ${data.kpis.avgAcceptMinutes} min` : undefined}
            />
            <Kpi label="Cancelamentos" value={`${String(data.kpis.cancellationRate).replace('.', ',')}%`} now={data.kpis.cancellationRate} before={data.previous.cancellationRate} lowerIsBetter hint={`${data.kpis.cancelled} no período`} />
          </dl>

          <section aria-labelledby="visitas-titulo" className="space-y-3">
            <div>
              <h2 id="visitas-titulo" className="text-sm font-bold text-ink">
                Visitas
              </h2>
              <p className="text-xs text-ink-muted">Cada pessoa conta uma vez por dia. A conta por área começou em 29/12/2026.</p>
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Kpi label="Visitas ao app" value={String(data.visits.current.visits)} now={data.visits.current.visits} before={data.visits.previous.visits} hint="pessoas que abriram o site ou o app" />
              <Kpi
                label="Viram a conveniência"
                value={String(data.visits.current.storeViews)}
                now={data.visits.current.storeViews}
                before={data.visits.previous.storeViews}
                hint={`${people(data.visits.current.storeAdds, 'pôs na sacola', 'puseram na sacola')} · ${people(data.visits.current.storeOrders, 'pediu', 'pediram')} pelo app`}
              />
              <Kpi
                label="Viram a estética automotiva"
                value={String(data.visits.current.washViews)}
                now={data.visits.current.washViews}
                before={data.visits.previous.washViews}
                hint={`${people(data.visits.current.bookingOpen, 'abriu', 'abriram')} o agendamento · ${people(data.visits.current.bookingDone, 'agendou', 'agendaram')}`}
              />
            </dl>
          </section>

          <section aria-labelledby="cadastros-titulo" className="space-y-3">
            <div>
              <h2 id="cadastros-titulo" className="text-sm font-bold text-ink">
                Cadastros
              </h2>
              <p className="text-xs text-ink-muted">Quem criou conta no app, quem entrou logado e quem parou no meio do cadastro.</p>
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Kpi
                label="Novos cadastros"
                value={String(data.people.current.signups)}
                now={data.people.current.signups}
                before={data.people.previous.signups}
                hint={people(data.people.clients, 'cliente com conta', 'clientes com conta')}
              />
              <Kpi
                label="Clientes que entraram"
                value={String(data.people.current.active)}
                now={data.people.current.active}
                before={data.people.previous.active}
                hint="logados no app no período"
              />
              <Kpi
                label="Cadastros pela metade"
                value={String(data.people.pendingVerification + data.people.incompleteProfile)}
                hint={`${data.people.pendingVerification} sem confirmar o e-mail · ${data.people.incompleteProfile} sem terminar o cadastro (até hoje)`}
              />
            </dl>
          </section>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <ChartCard title={period === 'today' ? 'Vendas por hora (hoje)' : 'Vendas por dia'} subtitle="Faturamento dos pedidos recebidos (sem os cancelados)">
              <ColumnChart
                points={
                  period === 'today'
                    ? data.byHour.filter((h) => h.hour >= 8).map((h) => ({ label: `${h.hour}h`, title: `${h.hour}h · ${h.orders} pedidos`, values: [h.revenue] }))
                    : data.series.map((d) => ({ label: dayLabel(d.day), title: `${dayLabel(d.day)} · ${d.orders} pedidos`, values: [d.revenue] }))
                }
                series={[{ name: 'Faturamento', color: 'var(--viz-1)' }]}
                format={formatPrice}
                axisFormat={shortMoney}
                ariaLabel="Faturamento por dia"
              />
            </ChartCard>
            <ChartCard title="Avaliações" subtitle={`${data.kpis.ratings} avaliações no período`}>
              <div className="flex items-center gap-3">
                <p className="text-4xl font-black text-ink">{data.kpis.averageRating?.toString().replace('.', ',') ?? '—'}</p>
                <div className="flex" role="img" aria-label={`Nota média ${data.kpis.averageRating ?? 0} de 5`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star key={n} className={`h-5 w-5 ${data.kpis.averageRating && n <= Math.round(data.kpis.averageRating) ? 'fill-amber-400 text-amber-400' : 'text-line-strong'}`} aria-hidden="true" />
                  ))}
                </div>
              </div>
              <div className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
                <p className="flex items-center gap-2 font-semibold text-ink">
                  <Users className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                  {data.customers.total} clientes · {data.customers.new} novos · {data.customers.returning} voltaram
                </p>
                <ul className="space-y-1">
                  {data.customers.top.map((c) => (
                    <li key={c.name} className="flex justify-between gap-2 text-ink-muted">
                      <span className="truncate">{c.name.replace(' (EXEMPLO)', '')}</span>
                      <span className="font-semibold text-ink">
                        {c.count}× · {formatPrice(c.revenue)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </ChartCard>
          </div>

          <ChartCard title="Horários de pico" subtitle="Pedidos por dia da semana e hora, nas últimas 4 semanas">
            <Heatmap heat={data.heat} />
          </ChartCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="Mais vendidos" subtitle="Unidades no período e lucro bruto">
              {data.topProducts.length === 0 ? (
                <p className="text-sm text-ink-muted">Sem vendas no período.</p>
              ) : (
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela dos mais vendidos">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-ink-muted">
                        <th className="py-1 font-semibold">Produto</th>
                        <th className="py-1 text-right font-semibold">Unid.</th>
                        <th className="py-1 text-right font-semibold">Vendido</th>
                        <th className="py-1 text-right font-semibold">Lucro</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.topProducts.map((p) => (
                        <tr key={p.name}>
                          <td className="py-1.5 text-ink">{p.name}</td>
                          <td className="py-1.5 text-right font-semibold tabular-nums text-ink">{p.quantity}</td>
                          <td className="py-1.5 text-right tabular-nums text-ink">{formatPrice(p.revenue)}</td>
                          <td className="py-1.5 text-right tabular-nums text-ink-muted">{p.profit != null ? formatPrice(p.profit) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </ChartCard>
            <ChartCard title="Bairros que mais pedem" subtitle="Faturamento das entregas">
              <RankedBars rows={data.neighborhoods.map((n) => ({ label: n.label, value: n.revenue, detail: `${n.count} pedidos` }))} color="var(--viz-1)" format={formatPrice} />
            </ChartCard>
            <ChartCard title="Formas de pagamento" subtitle="Faturamento por forma de pagamento">
              <RankedBars
                rows={data.payments.map((p) => ({ label: storePaymentLabels[p.label as StoreSalePayment] ?? p.label, value: p.revenue, detail: `${p.count} pedidos` }))}
                color="var(--viz-1)"
                format={formatPrice}
              />
              <p className="mt-3 text-xs text-ink-muted">
                Por onde vendeu: {data.fulfillment.map((f) => `${storeChannelLabels[f.label as StoreSaleChannel] ?? f.label} ${f.count}`).join(' · ') || '—'}
              </p>
            </ChartCard>
            <ChartCard title="Estoque" subtitle={`${data.stock.units} unidades · ${formatPrice(data.stock.valueCents)} parados em estoque (pelo custo)`}>
              {data.lowStock.length === 0 ? (
                <p className="text-sm text-success">Nenhum produto com {STORE_LOW_STOCK_UNITS} unidades ou menos.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {data.lowStock.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-ink">
                        <AlertTriangle className={`h-3.5 w-3.5 ${p.stockQty <= 0 ? 'text-danger' : 'text-warning'}`} aria-hidden="true" />
                        {p.name}
                        {p.unitLabel && <span className="text-ink-muted"> · {p.unitLabel}</span>}
                      </span>
                      <span className={`font-bold tabular-nums ${p.stockQty <= 0 ? 'text-danger' : 'text-warning'}`}>
                        {p.stockQty <= 0 ? 'Esgotado' : `Só ${p.stockQty} · repor`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Link to="/admin/loja/estoque" className="mt-3 inline-block text-sm font-bold text-accent-text hover:underline">
                Lançar entrada de mercadoria →
              </Link>
            </ChartCard>
            <ChartCard title="Cupons usados" subtitle={`${formatPrice(data.kpis.discountCents)} em descontos no período`}>
              {data.coupons.length === 0 ? (
                <p className="text-sm text-ink-muted">Nenhum cupom usado.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {data.coupons.map((c) => (
                    <li key={c.label} className="flex justify-between gap-2">
                      <span className="font-mono font-bold text-ink">{c.label}</span>
                      <span className="text-ink-muted">
                        {c.count} pedidos · {formatPrice(c.discountCents)} de desconto
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </ChartCard>
            <ChartCard title="Por que cancelaram" subtitle={`${data.kpis.cancelled} cancelamentos`}>
              <RankedBars rows={data.cancellations.map((c) => ({ label: c.label, value: c.count }))} color="var(--viz-2)" format={(v) => `${v}`} />
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({ label, value, now = 0, before, lowerIsBetter = false, hint }: { label: string; value: string; now?: number; before?: number; lowerIsBetter?: boolean; hint?: string }) {
  if (before === undefined) {
    // Número de "até hoje": sem comparação com o período anterior
    return (
      <div className="card p-4">
        <dt className="text-xs font-semibold uppercase tracking-wider text-ink-muted">{label}</dt>
        <dd className="mt-1 text-2xl font-black tabular-nums text-ink">{value}</dd>
        {hint && <dd className="mt-1 text-xs text-ink-muted">{hint}</dd>}
      </div>
    );
  }
  const change = before > 0 ? Math.round(((now - before) / before) * 100) : now > 0 ? null : 0;
  const good = change == null ? true : lowerIsBetter ? change <= 0 : change >= 0;
  const Icon = change == null || change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : Minus;
  return (
    <div className="card p-4">
      <dt className="text-xs font-semibold uppercase tracking-wider text-ink-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-black tabular-nums text-ink">{value}</dd>
      <dd className={`mt-1 inline-flex items-center gap-0.5 text-xs font-bold ${change === 0 ? 'text-ink-muted' : good ? 'text-success' : 'text-danger'}`}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {change == null ? 'novo' : `${change > 0 ? '+' : ''}${change}%`}
        <span className="font-normal text-ink-muted">&nbsp;vs. anterior</span>
      </dd>
      {hint && <dd className="text-xs text-ink-muted">{hint}</dd>}
    </div>
  );
}

/** Mapa de calor dia × hora (uma cor, do claro ao forte) com a tabela para leitor de tela */
function Heatmap({ heat }: { heat: number[][] }) {
  const hours = Array.from({ length: 16 }, (_, i) => i + 8); // 8h às 23h
  const max = Math.max(1, ...heat.flatMap((row) => hours.map((h) => row[h] ?? 0)));
  const order = [1, 2, 3, 4, 5, 6, 0];
  return (
    <div>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Mapa de calor de pedidos (role para o lado)">
        <div className="min-w-[560px]" aria-hidden="true">
          <div className="grid grid-cols-[2.5rem_repeat(16,minmax(0,1fr))] gap-[2px] text-[10px] text-ink-muted">
            <span />
            {hours.map((h) => (
              <span key={h} className="text-center">
                {h}h
              </span>
            ))}
            {order.map((d) => (
              <Row key={d} day={DAYS[d]} cells={hours.map((h) => heat[d]?.[h] ?? 0)} max={max} hours={hours} />
            ))}
          </div>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-muted" aria-hidden="true">
        menos
        {[0.12, 0.35, 0.6, 0.85, 1].map((a) => (
          <span key={a} className="h-3 w-5 rounded-sm" style={{ background: `rgb(var(--accent) / ${a})` }} />
        ))}
        mais
      </div>
      <div className="sr-only">
      <table>
        <caption>Pedidos por dia da semana e hora</caption>
        <thead>
          <tr>
            <th>Dia</th>
            {hours.map((h) => (
              <th key={h}>{h}h</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {order.map((d) => (
            <tr key={d}>
              <th>{DAYS[d]}</th>
              {hours.map((h) => (
                <td key={h}>{heat[d]?.[h] ?? 0}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function Row({ day, cells, max, hours }: { day: string; cells: number[]; max: number; hours: number[] }) {
  return (
    <>
      <span className="flex items-center text-[11px] font-semibold text-ink-muted">{day}</span>
      {cells.map((v, i) => (
        <span
          key={i}
          title={`${day} ${hours[i]}h: ${v} ${v === 1 ? 'pedido' : 'pedidos'}`}
          className="h-6 rounded-[4px]"
          style={{ background: v ? `rgb(var(--accent) / ${0.12 + (v / max) * 0.88})` : 'rgb(var(--subtle))' }}
        />
      ))}
    </>
  );
}
