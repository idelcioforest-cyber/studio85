import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Car, Droplets, ShieldCheck, Gauge, ShoppingBag, Bike, Snowflake, Clock, Store as StoreIcon, Wallet, Flame, Tag, type LucideIcon } from 'lucide-react';
import { VehicleSizeCategory } from '@autowash/shared';
import { useCatalog } from '../lib/queries';
import { formatDuration, formatPrice } from '../lib/format';
import { StoreInfo, StoreProduct, categoryIcon, closesAtMidnight, minutesRange, storeHoursSummary, useCart, useStoreCatalog, useStoreInfo } from '../lib/store';
import { CartBar, ProductCard, StoreStatusPill, useAddToCart } from '../components/store/StoreUI';
import { LocationSection } from '../components/LocationSection';

const differentials = [
  { icon: Droplets, title: 'Produtos Vonixx e Dub Boyz', text: 'Só produtos próprios para estética automotiva.' },
  { icon: ShieldCheck, title: 'Sem diesel nem químicos agressivos', text: 'Nada que possa danificar a pintura ou o interior.' },
  { icon: Gauge, title: 'Equipamentos profissionais', text: 'Resultado de estética com agilidade.' },
];

/**
 * Página inicial de quem ainda não entrou: a conveniência em primeiro lugar (pedido em minutos, até a
 * meia-noite, categorias e mais pedidos) e, logo depois, a estética automotiva com hora marcada.
 * Quem já entrou vai direto para a loja.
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
    return [...best, ...featured].filter((p, i, all) => all.indexOf(p) === i && !p.soldOut).slice(0, 12);
  }, [catalog, byId, products]);
  // Vitrine do topo: um produto com foto de cada categoria, começando pelas geladas
  const showcase = useMemo(() => {
    const picks: StoreProduct[] = [];
    for (const c of catalog?.categories ?? []) {
      const p = c.products.find((x) => x.imageUrl && !x.soldOut && x.isFeatured) ?? c.products.find((x) => x.imageUrl && !x.soldOut);
      if (p) picks.push(p);
    }
    return picks.slice(0, 4);
  }, [catalog]);
  const categories = (catalog?.categories ?? []).filter((c) => c.products.length > 0);
  const offers = products.filter((p) => p.listPriceCents && !p.soldOut);
  const services = wash.flatMap((c) => c.services).slice(0, 4);
  const qty = (id: string) => cart.find((i) => i.productId === id)?.quantity ?? 0;
  const subtotal = cart.reduce((sum, i) => sum + (byId.get(i.productId)?.priceCents ?? 0) * i.quantity, 0);

  return (
    <div className="animate-fadeIn space-y-10 pb-24 sm:space-y-14">
      <StoreSpotlight info={info} soon={storeSoon} showcase={showcase} productCount={products.length} />

      {!storeSoon && info && <Perks info={info} />}

      {/* Categorias com foto: cada uma abre a loja já na seção certa */}
      {categories.length > 0 && (
        <section aria-labelledby="categorias-home" className="space-y-4">
          <div className="flex items-end justify-between gap-3">
            <h2 id="categorias-home" className="text-2xl font-black tracking-tight text-ink">
              O que vai ser hoje?
            </h2>
            <Link to="/loja" className="inline-flex flex-shrink-0 items-center gap-1 text-sm font-bold text-accent-text hover:underline">
              Ver a loja <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {categories.map((c) => {
              const Icon = categoryIcon(c.icon);
              const photo = c.products.find((p) => p.imageUrl && p.isFeatured) ?? c.products.find((p) => p.imageUrl);
              return (
                <li key={c.id}>
                  <Link
                    to={`/loja#cat-${c.slug}`}
                    className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface transition hover:-translate-y-0.5 hover:border-accent hover:shadow-lg hover:shadow-accent/10"
                  >
                    <span className="relative block aspect-[4/3] bg-white">
                      {photo?.imageUrl ? (
                        <img src={photo.imageUrl} alt="" loading="lazy" className="absolute inset-0 m-auto h-[82%] w-[82%] object-contain transition duration-300 group-hover:scale-105" />
                      ) : (
                        <Icon className="absolute inset-0 m-auto h-10 w-10 text-amber-500" aria-hidden="true" />
                      )}
                      <span className="absolute left-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-950 text-amber-400 shadow-md">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </span>
                    <span className="flex flex-1 items-center justify-between gap-2 border-t border-line p-3">
                      <span className="text-sm font-extrabold leading-tight text-ink">{c.name}</span>
                      <span className="flex-shrink-0 text-xs font-semibold text-ink-muted">
                        {c.products.length} {c.products.length === 1 ? 'item' : 'itens'}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
            {/* Fecha a grade com um atalho para a loja inteira */}
            <li className={categories.length % 2 === 0 ? 'col-span-2 sm:col-span-1' : ''}>
              <Link
                to="/loja"
                className="group flex h-full min-h-[8rem] flex-col justify-between rounded-2xl bg-zinc-950 p-4 text-white transition hover:-translate-y-0.5 hover:shadow-xl hover:shadow-amber-500/20"
              >
                <ShoppingBag className="h-7 w-7 text-amber-400" aria-hidden="true" />
                <span>
                  <span className="block text-base font-black">Ver a loja toda</span>
                  <span className="inline-flex items-center gap-1 text-sm font-semibold text-amber-300">
                    {products.length} produtos <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden="true" />
                  </span>
                </span>
              </Link>
            </li>
          </ul>
        </section>
      )}

      {/* Mais pedidos e destaques: já dá para pôr na sacola daqui */}
      {highlights.length > 0 && (
        <ProductRail
          id="mais-pedidos"
          title="Os mais pedidos"
          subtitle="Toque no + para colocar na sacola."
          icon={<Flame className="h-5 w-5 text-orange-600" aria-hidden="true" />}
          products={highlights}
          qty={qty}
          onAdd={add}
        />
      )}
      {offers.length > 0 && (
        <ProductRail id="ofertas" title="Ofertas da semana" icon={<Tag className="h-5 w-5 text-red-600" aria-hidden="true" />} products={offers} qty={qty} onAdd={add} />
      )}

      {/* Estética automotiva: logo depois da conveniência */}
      <section aria-labelledby="estetica-home" className="overflow-hidden rounded-3xl border border-line bg-surface">
        <div className="grid gap-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:items-center">
          <div className="space-y-3">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-ink">
              <Car className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="eyebrow">Também no Studio 85</p>
            <h2 id="estetica-home" className="text-2xl font-black tracking-tight text-ink sm:text-3xl">
              Estética automotiva com hora marcada
            </h2>
            <p className="text-sm text-ink-muted sm:text-base">
              Lavagem, higienização e polimento. Veja o valor para o seu carro, agende pelo app e{' '}
              <strong className="text-ink">peça a conveniência com retirada</strong>: pega tudo gelado no balcão enquanto o carro fica pronto.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link to="/agenda" className="btn-primary">
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
                Agendar lavagem
              </Link>
              <Link to="/servicos" className="btn-secondary">
                Serviços e valores
              </Link>
            </div>
          </div>
          {services.length > 0 && (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Alguns serviços (carro de porte médio)">
              {services.map((s) => (
                <li key={s.id} className="flex flex-col justify-between gap-4 rounded-2xl bg-subtle p-4">
                  <div>
                    <h3 className="font-bold text-ink">{s.name}</h3>
                    <p className="mt-1 flex items-center gap-1 text-xs text-ink-muted">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      Cerca de {formatDuration(s.durationMinutes)}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-lg font-black text-ink">{formatPrice(s.priceCents)}</span>
                    <Link to={`/agenda?servico=${s.id}&porte=${VehicleSizeCategory.MEDIUM}`} className="btn-secondary px-3 py-2 text-xs" aria-label={`Agendar ${s.name}`}>
                      Agendar
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ul className="grid grid-cols-1 gap-px border-t border-line bg-line sm:grid-cols-3">
          {differentials.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3 bg-surface p-4">
              <Icon className="mt-0.5 h-5 w-5 flex-shrink-0 text-accent-text" aria-hidden="true" />
              <span>
                <span className="block text-sm font-bold text-ink">{title}</span>
                <span className="block text-xs text-ink-muted">{text}</span>
              </span>
            </li>
          ))}
        </ul>
        {services.length > 0 && <p className="border-t border-line px-6 py-3 text-xs text-ink-muted sm:px-8">Valores para carro de porte médio. O preço muda conforme o porte.</p>}
      </section>

      <LocationSection />
      <CartBar totalCents={subtotal} freeDeliveryAboveCents={info?.freeDeliveryAboveCents ?? null} />
      {gate}
    </div>
  );
}

/** Topo da página: a conveniência em destaque, com a situação da loja e o botão de pedir */
function StoreSpotlight({ info, soon, showcase, productCount }: { info: StoreInfo | undefined; soon: boolean; showcase: StoreProduct[]; productCount: number }) {
  const eta = info?.delivery ? minutesRange(info.delivery.etaMinMinutes, info.delivery.etaMaxMinutes) : null;
  const midnight = info ? closesAtMidnight(info.hours) : false;
  const allWeek = info ? info.hours.length === 7 && info.hours.every((h) => h.isOpen) : false;
  const canOrderNow = Boolean(info?.state.open && info.ordersEnabled);
  return (
    <section aria-labelledby="boas-vindas" className="relative overflow-hidden rounded-3xl bg-zinc-950 px-5 py-8 text-white sm:px-8 sm:py-10 lg:px-12 lg:py-14">
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full opacity-60 blur-3xl" style={{ background: 'radial-gradient(circle, #f59e0b 0%, transparent 70%)' }} />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full opacity-30 blur-3xl" style={{ background: 'radial-gradient(circle, #f97316 0%, transparent 70%)' }} />
      <div className="relative grid items-center gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <p className="inline-flex items-center gap-2 rounded-full bg-amber-400/15 px-3 py-1 text-xs font-extrabold uppercase tracking-[0.16em] text-amber-300 ring-1 ring-amber-400/30">
            <Bike className="h-3.5 w-3.5" aria-hidden="true" />
            Conveniência Studio 85
          </p>
          {soon ? (
            <h1 id="boas-vindas" className="text-4xl font-black leading-[1.05] tracking-tight sm:text-5xl">
              A conveniência <span className="text-amber-400">abre em breve.</span>
            </h1>
          ) : (
            <h1 id="boas-vindas" className="text-[2.6rem] font-black leading-[1.02] tracking-tight sm:text-6xl">
              Bateu a sede?
              <span className="block text-amber-400">A gelada vai até você.</span>
            </h1>
          )}
          <p className="max-w-xl text-base text-zinc-300 sm:text-lg">
            Cerveja, refri, gelo, carvão e petiscos{eta && !soon ? ` com entrega em ${eta}` : ''} na Zona Sul de Porto Alegre.
            {midnight && !soon && (
              <>
                {' '}
                <strong className="font-extrabold text-white">{allWeek ? 'Todo dia até a meia-noite.' : 'Até a meia-noite.'}</strong>
              </>
            )}
          </p>
          {!soon && <StoreStatusPill info={info} className="!bg-white/10 !text-white" />}
          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
            {soon ? (
              <Link
                to="/agenda"
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-400 px-6 py-4 text-base font-black text-zinc-950 shadow-lg shadow-amber-500/30 transition hover:bg-amber-300 active:scale-[0.98]"
              >
                <CalendarDays className="h-5 w-5" aria-hidden="true" />
                Agendar a estética automotiva
              </Link>
            ) : (
              <Link
                to="/loja"
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-400 px-7 py-4 text-lg font-black text-zinc-950 shadow-lg shadow-amber-500/30 transition hover:bg-amber-300 active:scale-[0.98]"
              >
                <ShoppingBag className="h-5 w-5" aria-hidden="true" />
                {canOrderNow ? 'Pedir agora' : 'Ver a loja'}
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            )}
            {!soon && info?.pickupEnabled && (
              <span className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-zinc-300 sm:justify-start">
                <StoreIcon className="h-4 w-4 text-amber-400" aria-hidden="true" />
                ou retire no balcão
              </span>
            )}
          </div>
        </div>

        {/* Fotos dos produtos: só enfeite (a lista com preço e botão vem logo abaixo) */}
        {showcase.length >= 3 && (
          <div aria-hidden="true" className="relative">
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:grid-cols-2 lg:gap-4">
              {showcase.map((p, i) => (
                <div
                  key={p.id}
                  className={`relative rounded-2xl bg-white p-2 shadow-2xl shadow-black/40 sm:p-3 ${i === 3 ? 'hidden lg:block' : ''} ${
                    ['lg:-rotate-3', 'lg:translate-y-6 lg:rotate-2', 'lg:rotate-2', 'lg:translate-y-6 lg:-rotate-2'][i]
                  }`}
                >
                  <img src={p.imageUrl ?? ''} alt="" className="aspect-square w-full object-contain" />
                  <span className="absolute -bottom-2 left-2 rounded-full bg-amber-400 px-2 py-0.5 text-xs font-black text-zinc-950 shadow-md sm:text-sm">
                    {formatPrice(p.priceCents)}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-5 flex items-center justify-center gap-1.5 text-sm font-semibold text-zinc-300 lg:mt-10">
              <Snowflake className="h-4 w-4 text-sky-300" />
              {productCount} produtos, gelados e prontos para sair
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

/** Por que pedir: entrega, horário, pagamento e retirada (só o que está ligado na loja) */
function Perks({ info }: { info: StoreInfo }) {
  const midnight = closesAtMidnight(info.hours);
  const allWeek = info.hours.length === 7 && info.hours.every((h) => h.isOpen);
  const online = [info.payments.pixOnline && 'Pix', info.payments.cardOnline && 'cartão'].filter(Boolean).join(' ou ');
  const onDelivery = [info.payments.cash && 'dinheiro', info.payments.cardOnDelivery && 'cartão'].filter(Boolean).join(' ou ');
  const perks: { icon: LucideIcon; title: string; text: string }[] = [];
  if (info.deliveryEnabled && info.delivery) {
    perks.push({ icon: Bike, title: `Entrega em ${minutesRange(info.delivery.etaMinMinutes, info.delivery.etaMaxMinutes)}`, text: `Tele a partir de ${formatPrice(info.delivery.minFeeCents)}` });
  }
  perks.push(
    midnight
      ? { icon: Clock, title: 'Até a meia-noite', text: allWeek ? 'Aberta todos os dias, inclusive domingo' : storeHoursSummary(info.hours) }
      : { icon: Clock, title: 'Horário', text: storeHoursSummary(info.hours) },
  );
  if (online || onDelivery) {
    perks.push({
      icon: Wallet,
      title: online ? `${online[0].toUpperCase()}${online.slice(1)} pelo app` : 'Pague na entrega',
      text: online && onDelivery ? `ou ${onDelivery} na entrega` : online ? 'Pagamento seguro pelo app' : `${onDelivery[0].toUpperCase()}${onDelivery.slice(1)}`,
    });
  }
  if (info.pickupEnabled) perks.push({ icon: StoreIcon, title: 'Retire no balcão', text: `Pronto em cerca de ${info.preparationMinutes} min` });
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Como funciona a conveniência">
      {perks.map(({ icon: Icon, title, text }) => (
        <li key={title} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 sm:flex-row sm:items-center">
          <span className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-amber-400 text-zinc-950">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-sm font-extrabold leading-tight text-ink sm:text-base">{title}</span>
            <span className="mt-0.5 block text-xs text-ink-muted sm:text-sm">{text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function ProductRail({
  id,
  title,
  subtitle,
  icon,
  products,
  qty,
  onAdd,
}: {
  id: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  products: StoreProduct[];
  qty: (id: string) => number;
  onAdd: (p: StoreProduct) => void;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 id={id} className="flex items-center gap-2 text-2xl font-black tracking-tight text-ink">
            {icon}
            {title}
          </h2>
          {subtitle && <p className="text-sm text-ink-muted">{subtitle}</p>}
        </div>
        <Link to="/loja" className="inline-flex flex-shrink-0 items-center gap-1 text-sm font-bold text-accent-text hover:underline">
          Ver tudo <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
        {products.map((p) => (
          <ProductCard key={p.id} product={p} quantity={qty(p.id)} onAdd={onAdd} compact />
        ))}
      </div>
    </section>
  );
}
