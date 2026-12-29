import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Search, MapPin, Bike, Store as StoreIcon, Tag, Flame, Clock, X, CheckCircle2, AlertTriangle, ClipboardList, ShoppingBag, CalendarDays, Car } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { formatKm } from '@autowash/shared';
import { api } from '../lib/api';
import { formatPrice } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { StoreProduct, categoryIcon, minutesRange, storeHoursSummary, useCart, useStoreCatalog, useStoreInfo } from '../lib/store';
import { CartBar, ProductCard, StoreStatusPill, useAddToCart } from '../components/store/StoreUI';

interface CepCheck {
  found: boolean;
  /** false quando o CEP existe, mas o mapa não deu a posição agora */
  located: boolean;
  served: boolean;
  distanceKm: number | null;
  maxKm: number | null;
  address: { neighborhood: string | null; city: string | null } | null;
  zone: { name: string; feeCents: number; etaMinMinutes: number; etaMaxMinutes: number } | null;
}

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/**
 * Vitrine da conveniência: a loja (aberta, tempo e taxa), "entregamos no seu CEP?", busca, categorias,
 * ofertas e mais pedidos, e a sacola sempre à mão.
 */
export default function StorePage() {
  const { isLoggedIn } = useAuth();
  const { hash } = useLocation();
  const { data: info } = useStoreInfo();
  const { data: catalog, isLoading, isError } = useStoreCatalog();
  const cart = useCart();
  const { add, gate } = useAddToCart();
  const [term, setTerm] = useState('');
  const [active, setActive] = useState<string>('');
  const sectionRefs = useRef(new Map<string, HTMLElement>());

  const { data: orders = [] } = useQuery({
    queryKey: ['store', 'orders', 'mine'],
    queryFn: () => api<{ id: string; code: string; status: string; statusLabel: string }[]>('/store/orders/my'),
    enabled: isLoggedIn,
    refetchInterval: 20_000,
  });
  const ongoing = orders.find((o) => ['AWAITING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY'].includes(o.status));

  const products = useMemo(() => catalog?.categories.flatMap((c) => c.products) ?? [], [catalog]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const qty = (id: string) => cart.find((i) => i.productId === id)?.quantity ?? 0;
  const subtotal = cart.reduce((sum, i) => sum + (byId.get(i.productId)?.priceCents ?? 0) * i.quantity, 0);

  const offers = products.filter((p) => p.listPriceCents && !p.soldOut);
  const bestSellers = (catalog?.bestSellerIds ?? []).map((id) => byId.get(id)).filter((p): p is StoreProduct => Boolean(p && !p.soldOut));
  const results = term.trim().length >= 2 ? products.filter((p) => normalize(`${p.name} ${p.unitLabel ?? ''} ${p.description ?? ''}`).includes(normalize(term.trim()))) : null;

  // Categoria em destaque na faixa conforme a rolagem
  useEffect(() => {
    if (!catalog || results) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActive(visible.target.id.replace('cat-', ''));
      },
      { rootMargin: '-140px 0px -60% 0px' },
    );
    sectionRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [catalog, results]);

  const goTo = (slug: string) => {
    setTerm('');
    requestAnimationFrame(() => document.getElementById(`cat-${slug}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  // Veio de uma categoria da página inicial (/loja#cat-cervejas): rola até ela quando os produtos chegam
  useEffect(() => {
    if (!catalog || !hash.startsWith('#cat-')) return;
    const slug = decodeURIComponent(hash.slice(5));
    if (catalog.categories.some((c) => c.slug === slug)) requestAnimationFrame(() => document.getElementById(`cat-${slug}`)?.scrollIntoView({ block: 'start' }));
  }, [catalog, hash]);

  // Nenhum produto na vitrine ainda: a loja aparece como "em breve" e abre sozinha no primeiro produto
  if (catalog && products.length === 0) return <StoreComingSoon />;

  return (
    <div className="animate-fadeIn space-y-6 pb-28">
      <StoreHero info={info} />

      {info && !info.ordersEnabled && (
        <p className="flex items-start gap-3 rounded-2xl border border-accent/40 bg-accent/10 p-4 text-sm text-ink" role="status">
          <Clock className="mt-0.5 h-5 w-5 flex-shrink-0 text-accent-text" aria-hidden="true" />
          <span>
            <strong>Vitrine aberta!</strong> Os pedidos pelo app começam em breve. Já dá para conhecer os produtos e montar a sacola.
          </span>
        </p>
      )}

      {ongoing && (
        <Link
          to={`/loja/pedidos/${ongoing.id}`}
          className="flex items-center gap-3 rounded-2xl border border-accent/40 bg-accent/10 p-4 transition hover:bg-accent/15"
        >
          <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink">
            <ClipboardList className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="flex-1">
            <span className="block text-sm font-extrabold text-ink">Pedido {ongoing.code}</span>
            <span className="block text-sm text-ink-muted">{ongoing.statusLabel} · toque para acompanhar</span>
          </span>
        </Link>
      )}

      <div className="sticky top-16 z-20 -mx-4 space-y-3 border-b border-line bg-canvas/95 px-4 pb-3 pt-3 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="relative">
          <label htmlFor="store-search" className="sr-only">
            Buscar produtos
          </label>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
          <input
            id="store-search"
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Buscar cerveja, gelo, carvão, energético…"
            className="field rounded-2xl py-3 pl-10 pr-10 text-base"
            autoComplete="off"
          />
          {term && (
            <button
              type="button"
              onClick={() => setTerm('')}
              className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted hover:bg-subtle hover:text-ink"
              aria-label="Limpar busca"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {catalog && (
          <nav aria-label="Categorias" className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
            {catalog.categories.map((c) => {
              const Icon = categoryIcon(c.icon);
              const on = active === c.slug && !results;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => goTo(c.slug)}
                  aria-current={on ? 'true' : undefined}
                  className={`inline-flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-2 text-sm font-semibold transition ${
                    on ? 'border-ink bg-ink text-canvas' : 'border-line-strong bg-surface text-ink hover:border-accent'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {c.name}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {isLoading && <ProductSkeleton />}
      {isError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger" role="alert">
          Não foi possível carregar os produtos agora. Tente de novo em instantes.
        </p>
      )}

      {results ? (
        <section aria-labelledby="busca-titulo" className="space-y-3">
          <h2 id="busca-titulo" className="text-lg font-extrabold text-ink">
            {results.length ? `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'} para “${term.trim()}”` : `Nada encontrado para “${term.trim()}”`}
          </h2>
          <Grid products={results} qty={qty} onAdd={add} />
        </section>
      ) : (
        catalog && (
          <>
            {offers.length > 0 && (
              <Rail title="Ofertas da semana" icon={<Tag className="h-5 w-5 text-red-600" aria-hidden="true" />} products={offers} qty={qty} onAdd={add} />
            )}
            {bestSellers.length > 0 && (
              <Rail title="Mais pedidos" icon={<Flame className="h-5 w-5 text-orange-600" aria-hidden="true" />} products={bestSellers} qty={qty} onAdd={add} />
            )}
            {catalog.categories.map((c) => {
              const Icon = categoryIcon(c.icon);
              return (
                <section
                  key={c.id}
                  id={`cat-${c.slug}`}
                  ref={(el) => {
                    if (el) sectionRefs.current.set(c.slug, el);
                    else sectionRefs.current.delete(c.slug);
                  }}
                  aria-labelledby={`h-${c.slug}`}
                  className="scroll-mt-44 space-y-3"
                >
                  <h2 id={`h-${c.slug}`} className="flex items-center gap-2 text-lg font-extrabold text-ink">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    {c.name}
                  </h2>
                  <Grid products={c.products} qty={qty} onAdd={add} />
                </section>
              );
            })}
          </>
        )
      )}

      <StoreFooterNote info={info} photoCredit={Boolean(catalog?.openFoodFactsPhotos)} />
      <CartBar totalCents={subtotal} freeDeliveryAboveCents={info?.freeDeliveryAboveCents ?? null} />
      {gate}
    </div>
  );
}

function StoreComingSoon() {
  return (
    <div className="animate-fadeIn mx-auto max-w-xl py-6 sm:py-10">
      <section aria-labelledby="loja-em-breve" className="space-y-4 rounded-3xl bg-zinc-950 p-6 text-white sm:p-8">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400 text-zinc-950">
          <ShoppingBag className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 id="loja-em-breve" className="text-2xl font-black sm:text-3xl">
          A conveniência abre em breve
        </h1>
        <p className="text-sm text-zinc-300 sm:text-base">
          Estamos preparando a loja: cerveja e refri gelados, gelo, carvão e petiscos, com tele-entrega ou retirada no Studio 85.
        </p>
        <Link to="/agenda" className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-extrabold text-zinc-950 transition hover:bg-amber-300">
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
          Agendar a estética automotiva
        </Link>
      </section>
    </div>
  );
}

function Grid({ products, qty, onAdd }: { products: StoreProduct[]; qty: (id: string) => number; onAdd: (p: StoreProduct) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
      {products.map((p) => (
        <ProductCard key={p.id} product={p} quantity={qty(p.id)} onAdd={onAdd} />
      ))}
    </div>
  );
}

function Rail({ title, icon, products, qty, onAdd }: { title: string; icon: React.ReactNode; products: StoreProduct[]; qty: (id: string) => number; onAdd: (p: StoreProduct) => void }) {
  return (
    <section aria-label={title} className="space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
        {icon}
        {title}
      </h2>
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
        {products.map((p) => (
          <ProductCard key={p.id} product={p} quantity={qty(p.id)} onAdd={onAdd} compact />
        ))}
      </div>
    </section>
  );
}

function ProductSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="aspect-square animate-pulse bg-subtle" />
          <div className="space-y-2 p-3">
            <div className="h-4 w-16 animate-pulse rounded bg-subtle" />
            <div className="h-3 w-full animate-pulse rounded bg-subtle" />
          </div>
        </div>
      ))}
      <span className="sr-only">Carregando produtos…</span>
    </div>
  );
}

/** Topo da loja: nome, situação, tempo e taxa de entrega, retirada e "entregamos no seu CEP?" */
function StoreHero({ info }: { info: ReturnType<typeof useStoreInfo>['data'] }) {
  const [cep, setCep] = useState('');
  const [check, setCheck] = useState<CepCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCheck = async () => {
    const digits = cep.replace(/\D/g, '');
    if (digits.length !== 8) {
      setError('Digite os 8 números do CEP.');
      return;
    }
    setChecking(true);
    setError(null);
    try {
      setCheck(await api<CepCheck>(`/store/cep/${digits}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="relative overflow-hidden rounded-3xl bg-zinc-950 p-5 text-white sm:p-8" aria-labelledby="loja-titulo">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full opacity-60 blur-3xl"
        style={{ background: 'radial-gradient(circle, #f59e0b 0%, transparent 70%)' }}
      />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 h-72 w-72 rounded-full opacity-25 blur-3xl" style={{ background: 'radial-gradient(circle, #fbbf24 0%, transparent 70%)' }} />
      <div className="relative grid gap-6 md:grid-cols-[1fr_minmax(0,22rem)] md:items-end">
        <div className="space-y-3">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">Conveniência · Studio 85</p>
          <h1 id="loja-titulo" className="text-3xl font-black leading-tight tracking-tight sm:text-4xl">
            Gelada na sua porta
            <span className="block text-amber-400">em minutos.</span>
          </h1>
          <p className="max-w-lg text-sm text-zinc-300 sm:text-base">{info?.tagline ?? 'Bebidas, gelo, carvão e petiscos com entrega rápida na zona sul de Porto Alegre.'}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <StoreStatusPill info={info} className="!bg-white/10 !text-white" />
            {info?.delivery && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
                <Bike className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Tele {[...info.delivery.bands.map((b) => `${formatPrice(b.feeCents)} até ${formatKm(b.upToKm)}`), `${formatPrice(info.delivery.beyondFeeCents)} acima`].join(' · ')}
              </span>
            )}
            {info?.freeDeliveryAboveCents && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-1 text-xs font-extrabold text-zinc-950">
                Grátis acima de {formatPrice(info.freeDeliveryAboveCents)}
              </span>
            )}
            {info?.pickupEnabled && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
                <StoreIcon className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Retire no Studio 85
              </span>
            )}
          </div>
          {/* A conveniência vem primeiro; a estética automotiva fica a um toque */}
          <Link
            to="/agenda"
            className="mt-1 inline-flex items-center gap-2 rounded-xl bg-white/10 px-3.5 py-2 text-sm font-bold text-white ring-1 ring-white/25 transition hover:bg-white/20"
          >
            <Car className="h-4 w-4 text-amber-400" aria-hidden="true" />
            Agendar lavagem do carro
          </Link>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runCheck();
          }}
          className="rounded-2xl bg-white/[0.07] p-4 ring-1 ring-white/15 backdrop-blur"
        >
          <label htmlFor="cep-check" className="flex items-center gap-1.5 text-sm font-bold">
            <MapPin className="h-4 w-4 text-amber-400" aria-hidden="true" />
            Entregamos no seu endereço?
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="cep-check"
              inputMode="numeric"
              autoComplete="postal-code"
              placeholder="Seu CEP"
              value={cep}
              onChange={(e) => {
                const d = e.target.value.replace(/\D/g, '').slice(0, 8);
                setCep(d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d);
                setCheck(null);
              }}
              className="min-w-0 flex-1 rounded-xl border border-white/25 bg-white px-3 py-2 font-mono text-sm text-zinc-900 outline-none placeholder:font-sans placeholder:text-zinc-600 placeholder:opacity-100 focus:ring-2 focus:ring-amber-400"
            />
            <button type="submit" disabled={checking} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-extrabold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-60">
              {checking ? '…' : 'Ver'}
            </button>
          </div>
          <div aria-live="polite" className="mt-2 min-h-[1.25rem] text-sm">
            {error && <p className="text-red-300">{error}</p>}
            {check && !check.found && <p className="text-red-300">Não achamos esse CEP. Confira os números.</p>}
            {check?.found && check.served && check.zone && (
              <p className="flex items-start gap-1.5 text-emerald-300">
                <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                <span>
                  Entregamos aí! Fica a {check.zone.name} da loja: tele de {formatPrice(check.zone.feeCents)} · {minutesRange(check.zone.etaMinMinutes, check.zone.etaMaxMinutes)}
                </span>
              </p>
            )}
            {check?.found && check.located && !check.served && (
              <p className="flex items-start gap-1.5 text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                <span>
                  {check.distanceKm != null && check.maxKm != null
                    ? `Fica a ${formatKm(check.distanceKm)} da loja e a tele vai até ${formatKm(check.maxKm)}.`
                    : 'A entrega está desligada agora.'}{' '}
                  Você pode retirar no Studio 85.
                </span>
              </p>
            )}
            {check?.found && !check.located && (
              <p className="text-zinc-300">Achamos o CEP{check.address?.neighborhood ? ` (${check.address.neighborhood})` : ''}. O valor da tele aparece na sacola, pelo endereço completo.</p>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}

/** Rodapé da loja: avisos de bebida alcoólica, horário e dados exigidos para loja online */
function StoreFooterNote({ info, photoCredit }: { info: ReturnType<typeof useStoreInfo>['data']; photoCredit: boolean }) {
  return (
    <section aria-label="Informações da loja" className="card space-y-3 p-5 text-sm text-ink-muted">
      <p className="font-bold text-ink">Venda de bebida alcoólica proibida para menores de 18 anos. Se beber, não dirija.</p>
      <p>Na entrega de bebida alcoólica o entregador confere um documento oficial com foto (Lei estadual 13.969/2012).</p>
      {info && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Clock className="h-4 w-4" aria-hidden="true" />
          {storeHoursSummary(info.hours)}
        </p>
      )}
      <p>
        {info?.legalName ?? 'Studio 85'}
        {info?.document ? ` · CNPJ ${info.document.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}` : ''} · R. Amapá, 16 - Cavalhada, Porto Alegre/RS ·{' '}
        <Link to="/trocas-e-cancelamentos" className="underline hover:text-ink">
          Trocas e cancelamentos
        </Link>
      </p>
      {photoCredit && (
        <p className="text-xs">
          Algumas fotos de produtos:{' '}
          <a href="https://world.openfoodfacts.org/" target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">
            Open Food Facts
          </a>{' '}
          e colaboradores, licença{' '}
          <a href="https://creativecommons.org/licenses/by-sa/3.0/deed.pt_BR" target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">
            CC BY-SA 3.0
          </a>
          .
        </p>
      )}
    </section>
  );
}
