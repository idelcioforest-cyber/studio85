import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ShoppingBag, Bike, Store as StoreIcon } from 'lucide-react';
import { api } from '../lib/api';
import { formatPrice, formatDateTime } from '../lib/format';
import { StoreOrder } from '../lib/store';

const tone: Record<string, string> = {
  AWAITING_PAYMENT: 'bg-warning/15 text-warning',
  PLACED: 'bg-info/15 text-info',
  ACCEPTED: 'bg-info/15 text-info',
  READY: 'bg-accent/20 text-accent-text',
  OUT_FOR_DELIVERY: 'bg-accent/20 text-accent-text',
  DELIVERED: 'bg-success/10 text-success',
  CANCELLED: 'bg-danger/10 text-danger',
};

/** Meus pedidos da conveniência: os em andamento primeiro */
export default function StoreOrdersPage() {
  const { data: orders = [], isLoading, isError } = useQuery({
    queryKey: ['store', 'orders', 'mine'],
    queryFn: () => api<StoreOrder[]>('/store/orders/my'),
    refetchInterval: 15_000,
  });
  const open = orders.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
  const past = orders.filter((o) => ['DELIVERED', 'CANCELLED'].includes(o.status));

  return (
    <div className="animate-fadeIn mx-auto max-w-3xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Meus pedidos</h1>
        </div>
        <Link to="/loja" className="btn-primary">
          <ShoppingBag className="h-4 w-4" aria-hidden="true" />
          Fazer pedido
        </Link>
      </header>
      {isLoading && <p className="py-10 text-center text-sm text-ink-muted">Carregando…</p>}
      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar seus pedidos.
        </p>
      )}
      {!isLoading && orders.length === 0 && (
        <div className="card space-y-3 p-10 text-center">
          <p className="text-sm text-ink-muted">Você ainda não fez pedidos na conveniência.</p>
          <Link to="/loja" className="btn-secondary">
            Ver produtos
          </Link>
        </div>
      )}
      {open.length > 0 && <OrderList title="Em andamento" orders={open} />}
      {past.length > 0 && <OrderList title="Anteriores" orders={past} />}
    </div>
  );
}

function OrderList({ title, orders }: { title: string; orders: StoreOrder[] }) {
  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="text-sm font-bold uppercase tracking-wider text-ink-muted">{title}</h2>
      <ul className="space-y-3">
        {orders.map((o) => {
          const when = formatDateTime(o.createdAt);
          const Icon = o.fulfillment === 'PICKUP' ? StoreIcon : Bike;
          return (
            <li key={o.id}>
              <Link to={`/loja/pedidos/${o.id}`} className="card flex items-center gap-4 p-4 transition hover:border-line-strong">
                <span className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-subtle text-ink">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-ink">{o.code}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone[o.status]}`}>{o.statusLabel}</span>
                  </p>
                  <p className="truncate text-sm text-ink-muted">
                    {o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {when.date} · {when.time}
                  </p>
                </div>
                <span className="text-sm font-extrabold text-ink">{formatPrice(o.totalCents)}</span>
                <ChevronRight className="h-5 w-5 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
