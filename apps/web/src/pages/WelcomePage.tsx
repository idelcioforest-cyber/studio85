import { ReactNode, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Car, Droplets, ShieldCheck, Gauge, ShoppingBag, Bike, Snowflake, Sparkles, Clock, Store as StoreIcon } from 'lucide-react';
import { VehicleSizeCategory } from '@autowash/shared';
import { useCatalog } from '../lib/queries';
import { formatDuration, formatPrice } from '../lib/format';
import { StoreProduct, minutesRange, useCart, useStoreCatalog, useStoreInfo } from '../lib/store';
import { CartBar, ProductCard, StoreStatusPill, useAddToCart } from '../components/store/StoreUI';
import { LocationSection } from '../components/LocationSection';

const differentials = [
  { icon: Droplets, title: 'Produtos Vonixx e Dub Boyz', text: 'Só produtos próprios para estética automotiva.' },
  { icon: ShieldCheck, title: 'Sem diesel nem químicos agressivos', text: 'Nada que possa danificar a pintura ou o interior.' },
  { icon: Gauge, title: 'Equipamentos profissionais', text: 'Resultado de estética com agilidade.' },
];

/**
 * Boas-vindas do Studio 85: as duas portas de entrada (estética automotiva e conveniência),
 * os mais pedidos da loja, os serviços com preço e onde fica.
 */
export default function WelcomePage() {
  const { data: info } = useStoreInfo();
  const { data: catalog } = useStoreCatalog();
  const { data: wash = [] } = useCatalog(VehicleSizeCategory.MEDIUM);
  const cart = useCart();
  const { add, gate } = useAddToCart();

  const products = useMemo(() => catalog?.categories.flatMap((c) => c.products) ?? [], [catalog]);
  // Sem produto na vitrine, a conveniência aparece como "em breve" e abre sozinha no primeiro produto
  const storeSoon = Boolean(catalog) && products.length === 0;
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const highlights = useMemo(() => {
    const best = (catalog?.bestSellerIds ?? []).map((id) => byId.get(id)).filter(Boolean) as StoreProduct[];
    const featured = products.filter((p) => p.isFeatured);
    return [...best, ...featured].filter((p, i, all) => all.indexOf(p) === i && !p.soldOut).slice(0, 10);
  }, [catalog, byId, products]);
  const services = wash.flatMap((c) => c.services).slice(0, 4);
  const qty = (id: string) => cart.find((i) => i.productId === id)?.quantity ?? 0;
  const subtotal = cart.reduce((sum, i) => sum + (byId.get(i.productId)?.priceCents ?? 0) * i.quantity, 0);

  return (
    <div className="animate-fadeIn space-y-12 pb-24">
      {/* Boas-vindas com as duas portas */}
      <section aria-labelledby="boas-vindas" className="space-y-6">
        <div className="max-w-2xl space-y-3">
          <p className="eyebrow">Cavalhada · Zona Sul de Porto Alegre</p>
          <h1 id="boas-vindas" className="text-3xl font-black leading-tight tracking-tight text-ink sm:text-5xl">
            Seu carro brilhando e a gelada <span className="text-accent-text">chegando.</span>
          </h1>
          <p className="text-base text-ink-muted sm:text-lg">
            Estética automotiva com hora marcada e uma conveniência com tele-entrega, no mesmo lugar. Agende a lavagem ou peça agora.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Link
            to="/agenda"
            className="group relative flex min-h-[15rem] flex-col justify-between overflow-hidden rounded-3xl border border-line bg-surface p-6 transition hover:border-accent hover:shadow-xl hover:shadow-accent/10 sm:p-7"
          >
            <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-accent/15 blur-2xl transition group-hover:bg-accent/25" />
            <div className="relative space-y-3">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-ink">
                <Car className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 className="text-2xl font-black text-ink">Estética automotiva</h2>
              <p className="text-sm text-ink-muted">Lavagem, higienização e polimento com hora marcada. Veja o valor para o seu carro e acompanhe pelo app.</p>
            </div>
            <div className="relative mt-5 flex flex-wrap items-center gap-3">
              <span className="btn-primary">
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
                Agendar horário
              </span>
              <span className="inline-flex items-center gap-1 text-sm font-semibold text-ink-muted group-hover:text-ink">
                Ver serviços <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden="true" />
              </span>
            </div>
          </Link>

          <StoreDoor
            to={storeSoon ? null : '/loja'}
            className={`group relative flex min-h-[15rem] flex-col justify-between overflow-hidden rounded-3xl bg-zinc-950 p-6 text-white sm:p-7 ${storeSoon ? '' : 'transition hover:shadow-2xl hover:shadow-amber-500/20'}`}
          >
            <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full opacity-60 blur-3xl transition group-hover:opacity-80" style={{ background: 'radial-gradient(circle, #f59e0b 0%, transparent 70%)' }} />
            <div className="relative space-y-3">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400 text-zinc-950">
                <ShoppingBag className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 className="text-2xl font-black">Conveniência</h2>
              <p className="text-sm text-zinc-300">Cerveja e refri gelados, gelo, carvão e petiscos. Entrega rápida ou retire enquanto o carro é lavado.</p>
              {storeSoon ? (
                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Em breve
                </span>
              ) : (
                <StoreStatusPill info={info} className="!bg-white/10 !text-white" />
              )}
            </div>
            <div className="relative mt-5 flex flex-wrap items-center gap-3">
              {storeSoon ? (
                <span className="text-sm font-semibold text-zinc-300">Estamos preparando a loja. Logo dá para pedir por aqui.</span>
              ) : (
                <span className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-extrabold text-zinc-950 transition group-hover:bg-amber-300">
                  <Bike className="h-4 w-4" aria-hidden="true" />
                  Pedir agora
                </span>
              )}
              {!storeSoon && info?.delivery && (
                <span className="text-sm font-semibold text-zinc-300">
                  {minutesRange(info.delivery.etaMinMinutes, info.delivery.etaMaxMinutes)} · a partir de {formatPrice(info.delivery.minFeeCents)}
                </span>
              )}
            </div>
          </StoreDoor>
        </div>

        {!storeSoon && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-accent/50 bg-accent/5 p-4 text-sm text-ink">
            <Sparkles className="h-5 w-5 flex-shrink-0 text-accent-text" aria-hidden="true" />
            <p className="flex-1">
              <strong>Vai lavar o carro?</strong> Faça o pedido da conveniência com <strong>retirada no Studio 85</strong> e pegue tudo gelado no balcão.
            </p>
            <Link to="/loja" className="btn-secondary px-3 py-2 text-xs">
              <StoreIcon className="h-4 w-4" aria-hidden="true" />
              Ver a loja
            </Link>
          </div>
        )}
      </section>

      {/* Mais pedidos da conveniência */}
      {highlights.length > 0 && (
        <section aria-labelledby="mais-pedidos" className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h2 id="mais-pedidos" className="flex items-center gap-2 text-xl font-black text-ink">
                <Snowflake className="h-5 w-5 text-sky-600" aria-hidden="true" />
                Os mais pedidos da conveniência
              </h2>
              <p className="text-sm text-ink-muted">Toque no + para colocar na sacola.</p>
            </div>
            <Link to="/loja" className="inline-flex flex-shrink-0 items-center gap-1 text-sm font-bold text-accent-text hover:underline">
              Ver tudo <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
            {highlights.map((p) => (
              <ProductCard key={p.id} product={p} quantity={qty(p.id)} onAdd={add} compact />
            ))}
          </div>
        </section>
      )}

      {/* Serviços da estética */}
      {services.length > 0 && (
        <section aria-labelledby="servicos-home" className="space-y-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h2 id="servicos-home" className="text-xl font-black text-ink">
                Estética automotiva
              </h2>
              <p className="text-sm text-ink-muted">Valores para carro de porte médio. O preço muda conforme o porte.</p>
            </div>
            <Link to="/servicos" className="inline-flex flex-shrink-0 items-center gap-1 text-sm font-bold text-accent-text hover:underline">
              Todos os serviços <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {services.map((s) => (
              <li key={s.id} className="card flex flex-col justify-between gap-4 p-5">
                <div>
                  <h3 className="font-bold text-ink">{s.name}</h3>
                  <p className="mt-1 flex items-center gap-1 text-xs text-ink-muted">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    Cerca de {formatDuration(s.durationMinutes)}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xl font-black text-ink">{formatPrice(s.priceCents)}</span>
                  <Link to={`/agenda?servico=${s.id}&porte=${VehicleSizeCategory.MEDIUM}`} className="btn-secondary px-3 py-2 text-xs" aria-label={`Agendar ${s.name}`}>
                    Agendar
                  </Link>
                </div>
              </li>
            ))}
          </ul>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {differentials.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-3 rounded-2xl bg-subtle p-4">
                <Icon className="mt-0.5 h-5 w-5 flex-shrink-0 text-accent-text" aria-hidden="true" />
                <span>
                  <span className="block text-sm font-bold text-ink">{title}</span>
                  <span className="block text-xs text-ink-muted">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <LocationSection />
      <CartBar totalCents={subtotal} freeDeliveryAboveCents={info?.freeDeliveryAboveCents ?? null} />
      {gate}
    </div>
  );
}

/** Cartão da conveniência: link para a loja, ou só o cartão enquanto ela abre em breve */
function StoreDoor({ to, className, children }: { to: string | null; className: string; children: ReactNode }) {
  return to ? (
    <Link to={to} className={className}>
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );
}
