import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bike,
  Store as StoreIcon,
  QrCode,
  CreditCard,
  Banknote,
  Smartphone,
  Ticket,
  MapPin,
  Plus,
  AlertTriangle,
  ShieldCheck,
  ShoppingBag,
  Clock,
  Sparkles,
} from 'lucide-react';
import { StoreFulfillment, StorePaymentMethod, isValidCPF, storePaymentLabels } from '@autowash/shared';
import { api } from '../lib/api';
import { track } from '../lib/analytics';
import { formatPrice, shopDateISO } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useMyAddresses } from '../lib/queries';
import { Address } from '../lib/types';
import { StoreOrder, StoreProduct, StoreQuote, cartActions, minutesRange, useCart, useStoreCatalog, useStoreInfo } from '../lib/store';
import { ProductCard, ProductVisual, QuantityStepper, useAddToCart } from '../components/store/StoreUI';
import { AddressForm } from '../components/store/AddressForm';

const PAYMENT_ICONS: Record<StorePaymentMethod, typeof QrCode> = {
  PIX_ONLINE: QrCode,
  CARD_ONLINE: CreditCard,
  CASH: Banknote,
  CARD_ON_DELIVERY: Smartphone,
};

function paymentHint(method: StorePaymentMethod, fulfillment: StoreFulfillment): string {
  const where = fulfillment === 'PICKUP' ? 'na retirada' : 'na entrega';
  switch (method) {
    case 'PIX_ONLINE':
      return 'Aprovado na hora, sem taxa';
    case 'CARD_ONLINE':
      return 'Crédito pelo app (taxa do cartão por sua conta)';
    case 'CASH':
      return `Paga ${where} · dá para pedir troco`;
    case 'CARD_ON_DELIVERY':
      return `Débito ou crédito ${where}`;
  }
}

/**
 * Sacola e fechamento: itens, "leve também", entrega ou retirada, endereço, cupom, pagamento,
 * maioridade (bebida alcoólica) e o resumo com o total antes de confirmar.
 */
export default function StoreCartPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isLoggedIn, openAuthModal } = useAuth();
  const cart = useCart();
  const { data: info } = useStoreInfo();
  const { data: catalog } = useStoreCatalog();
  const { add, gate } = useAddToCart();
  const { data: addresses = [], isLoading: loadingAddresses } = useMyAddresses(isLoggedIn);

  const [fulfillment, setFulfillment] = useState<StoreFulfillment>('DELIVERY');
  const [addressId, setAddressId] = useState<string | null>(null);
  const [addingAddress, setAddingAddress] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState<string | null>(null);
  const [payment, setPayment] = useState<StorePaymentMethod | null>(null);
  const [changeFor, setChangeFor] = useState('');
  // Dinheiro: o cliente responde se precisa de troco (null = ainda não respondeu)
  const [needsChange, setNeedsChange] = useState<boolean | null>(null);
  const [notes, setNotes] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [birthDate, setBirthDate] = useState('');
  const [cpf, setCpf] = useState('');
  const [phone, setPhone] = useState('');

  useEffect(() => {
    if (info && !info.deliveryEnabled && info.pickupEnabled) setFulfillment('PICKUP');
  }, [info]);
  useEffect(() => {
    if (!addressId && addresses.length > 0) setAddressId((addresses.find((a) => a.isDefault) ?? addresses[0]).id);
  }, [addresses, addressId]);

  const products = useMemo(() => catalog?.categories.flatMap((c) => c.products) ?? [], [catalog]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const payload = { items: cart, fulfillment, addressId: fulfillment === 'DELIVERY' ? addressId : null, couponCode: coupon };
  const quoteQuery = useQuery({
    queryKey: ['store', 'quote', payload],
    queryFn: () => api<StoreQuote>('/store/quote', { method: 'POST', body: payload }),
    enabled: isLoggedIn && cart.length > 0,
    placeholderData: keepPreviousData,
  });
  const quote = quoteQuery.data;

  // Forma de pagamento escolhida que deixou de valer (ex.: trocou para retirada): escolhe de novo
  useEffect(() => {
    if (quote && payment && !quote.paymentMethods.includes(payment)) setPayment(null);
  }, [quote, payment]);

  const suggestions = useMemo(() => {
    const inCart = new Set(cart.map((i) => i.productId));
    const ranked = (catalog?.bestSellerIds ?? []).map((id) => byId.get(id)).filter(Boolean) as StoreProduct[];
    const pool = [...ranked, ...products].filter((p, i, all) => all.indexOf(p) === i);
    return pool.filter((p) => !inCart.has(p.id) && !p.soldOut && ['gelo-carvao', 'petiscos', 'aguas-energeticos', 'utilidades'].includes(p.categorySlug)).slice(0, 8);
  }, [catalog, byId, products, cart]);

  // Pix e cartão pelo app precisam de CPF e celular: pede aqui só o que falta no cadastro
  const payingOnline = payment === 'PIX_ONLINE' || payment === 'CARD_ONLINE';
  const askCpf = payingOnline && Boolean(quote?.needsCpf);
  const askPhone = payingOnline && Boolean(quote?.needsPhone);
  const phoneDigits = phone.replace(/\D/g, '').replace(/^0+/, '');
  const cpfOk = isValidCPF(cpf);
  const phoneOk = /^[1-9]\d{9,10}$/.test(phoneDigits);

  const changeCents = Math.round(Number(changeFor.replace(/\./g, '').replace(',', '.')) * 100) || 0;
  const placeOrder = useMutation({
    mutationFn: () =>
      api<{ order: StoreOrder }>('/store/orders', {
        method: 'POST',
        body: {
          ...payload,
          paymentMethod: payment,
          changeForCents: payment === 'CASH' && needsChange && changeCents > 0 ? changeCents : null,
          notes: notes.trim() || null,
          ageConfirmed: quote?.hasAgeRestricted ? ageConfirmed : undefined,
          birthDate: quote?.needsBirthDate ? birthDate || null : undefined,
          cpf: askCpf ? cpf : undefined,
          phone: askPhone ? phoneDigits : undefined,
        },
      }),
    onSuccess: ({ order }) => {
      track('store_order');
      cartActions.clear();
      queryClient.invalidateQueries({ queryKey: ['store'] });
      navigate(`/loja/pedidos/${order.id}`, { replace: true });
    },
    onError: () => quoteQuery.refetch(),
  });

  if (cart.length === 0) {
    return (
      <div className="animate-fadeIn mx-auto max-w-md space-y-4 py-10 text-center">
        <span className="mx-auto inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/15 text-accent-text">
          <ShoppingBag className="h-8 w-8" aria-hidden="true" />
        </span>
        <h1 className="text-2xl font-extrabold text-ink">Sua sacola está vazia</h1>
        <p className="text-sm text-ink-muted">Bebida gelada, gelo, carvão e petiscos em minutos.</p>
        <Link to="/loja" className="btn-primary">
          Ver produtos
        </Link>
      </div>
    );
  }

  // Sem login: mostra a sacola pelo catálogo e pede para entrar
  const guestSubtotal = cart.reduce((sum, i) => sum + (byId.get(i.productId)?.priceCents ?? 0) * i.quantity, 0);
  const lines = quote?.lines ?? [];
  // Vitrine aberta sem pedidos: o aviso fica no lugar do botão, não na lista
  const ordersOff = Boolean(info && !info.ordersEnabled);
  const blocking = quote?.issues.filter((i) => i.code !== 'ITEMS_CHANGED' && i.code !== 'ORDERS_DISABLED') ?? [];
  const itemsChanged = quote?.issues.some((i) => i.code === 'ITEMS_CHANGED');
  const ageOk = !quote?.hasAgeRestricted || (ageConfirmed && (!quote.needsBirthDate || /^\d{4}-\d{2}-\d{2}$/.test(birthDate)));
  const changeOk = payment !== 'CASH' || needsChange === false || (needsChange === true && changeCents > (quote?.totalCents ?? 0));
  // Notas comuns acima do total para escolher num toque
  const total = quote?.totalCents ?? 0;
  const quickChange = [...new Set([Math.ceil((total + 1) / 1000) * 1000, Math.ceil((total + 1) / 5000) * 5000, 10000, 20000])]
    .filter((v) => v > total)
    .sort((a, b) => a - b)
    .slice(0, 4);
  const payerOk = (!askCpf || cpfOk) && (!askPhone || phoneOk);
  const canPlace = Boolean(quote?.canOrder && payment && ageOk && payerOk && changeOk && !itemsChanged && !placeOrder.isPending);
  const selectedAddress = addresses.find((a) => a.id === addressId) ?? null;

  return (
    <div className="animate-fadeIn space-y-5 pb-10">
      <header className="flex items-center gap-3">
        <Link to="/loja" className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong text-ink hover:bg-subtle" aria-label="Voltar para a loja">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Link>
        <div>
          <p className="eyebrow">Conveniência</p>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">Sua sacola</h1>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="min-w-0 space-y-5">
          {/* Itens */}
          <section className="card p-4 sm:p-5" aria-labelledby="sacola-itens">
            <h2 id="sacola-itens" className="mb-3 font-bold text-ink">
              Itens
            </h2>
            {itemsChanged && (
              <div className="mb-3 flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-warning sm:flex-row sm:items-center sm:justify-between">
                <span className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  Alguns itens acabaram ou têm menos unidades. Ajuste para continuar.
                </span>
                <button
                  type="button"
                  className="btn-secondary px-3 py-1.5 text-xs"
                  onClick={() => cartActions.replace(lines.filter((l) => l.quantity > 0).map((l) => ({ productId: l.productId, quantity: l.quantity })))}
                >
                  Ajustar sacola
                </button>
              </div>
            )}
            <ul className="divide-y divide-line">
              {(isLoggedIn && lines.length ? lines : cart.map((i) => ({ i, p: byId.get(i.productId) })).filter((x) => x.p).map(({ i, p }) => ({
                productId: p!.id,
                name: p!.name,
                unitLabel: p!.unitLabel,
                imageUrl: p!.imageUrl,
                icon: p!.icon,
                tint: p!.tint,
                unitPriceCents: p!.priceCents,
                listPriceCents: p!.listPriceCents,
                requested: i.quantity,
                quantity: i.quantity,
                totalCents: p!.priceCents * i.quantity,
                isAgeRestricted: p!.isAgeRestricted,
                isCold: p!.isCold,
                issue: null,
              }))).map((l) => {
                const max = byId.get(l.productId)?.maxQuantity ?? l.quantity;
                return (
                  <li key={l.productId} className="flex items-center gap-3 py-3">
                    <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-xl">
                      <ProductVisual imageUrl={l.imageUrl} tint={l.tint} icon={l.icon} name={l.name} iconClassName="h-7 w-7" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{l.name}</p>
                      <p className="text-xs text-ink-muted">
                        {l.unitLabel}
                        {l.isAgeRestricted ? ' · +18' : ''}
                      </p>
                      <p className="text-sm font-bold text-ink">
                        {formatPrice(l.totalCents)}
                        {l.issue && (
                          <span className="ml-2 text-xs font-semibold text-warning">
                            {l.issue === 'SOLD_OUT' ? 'Esgotado' : l.issue === 'UNAVAILABLE' ? 'Indisponível' : `Só ${l.quantity} disponíveis`}
                          </span>
                        )}
                      </p>
                    </div>
                    <QuantityStepper value={l.requested} max={Math.max(max, 1)} label={l.name} size="sm" onChange={(v) => cartActions.set(l.productId, v)} />
                  </li>
                );
              })}
            </ul>
          </section>

          {suggestions.length > 0 && (
            <section aria-labelledby="leve-tambem" className="space-y-3">
              <h2 id="leve-tambem" className="flex items-center gap-2 font-bold text-ink">
                <Sparkles className="h-4 w-4 text-accent-text" aria-hidden="true" />
                Leve também
              </h2>
              <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
                {suggestions.map((p) => (
                  <ProductCard key={p.id} product={p} quantity={0} onAdd={add} compact />
                ))}
              </div>
            </section>
          )}

          {!isLoggedIn ? (
            <section className="card space-y-3 p-5 text-center">
              <p className="text-sm text-ink">
                {ordersOff
                  ? 'Entre na sua conta para ver a taxa de entrega do seu endereço.'
                  : 'Entre na sua conta para ver a taxa de entrega, escolher o pagamento e finalizar o pedido.'}
              </p>
              {info && (
                <div className="mx-auto max-w-md rounded-xl bg-subtle p-3 text-left">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-muted">Formas de pagamento</p>
                  <ul className="grid grid-cols-1 gap-1.5 text-sm text-ink sm:grid-cols-2">
                    {info.payments.pixOnline && (
                      <li className="flex items-center gap-2">
                        <QrCode className="h-4 w-4 text-accent-text" aria-hidden="true" />
                        Pix pelo app
                      </li>
                    )}
                    {info.payments.cardOnline && (
                      <li className="flex items-center gap-2">
                        <CreditCard className="h-4 w-4 text-accent-text" aria-hidden="true" />
                        Cartão pelo app
                      </li>
                    )}
                    {info.payments.cash && (
                      <li className="flex items-center gap-2">
                        <Banknote className="h-4 w-4 text-accent-text" aria-hidden="true" />
                        Dinheiro (com troco)
                      </li>
                    )}
                    {info.payments.cardOnDelivery && (
                      <li className="flex items-center gap-2">
                        <Smartphone className="h-4 w-4 text-accent-text" aria-hidden="true" />
                        Maquininha na entrega
                      </li>
                    )}
                  </ul>
                </div>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
                <button type="button" onClick={() => openAuthModal('register', 'Crie sua conta para finalizar o pedido.')} className="btn-primary">
                  Criar conta
                </button>
                <button type="button" onClick={() => openAuthModal('login', 'Entre para finalizar o pedido.')} className="btn-secondary">
                  Já tenho conta
                </button>
              </div>
            </section>
          ) : (
            <>
              {/* Entrega ou retirada */}
              <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="sacola-entrega">
                <h2 id="sacola-entrega" className="font-bold text-ink">
                  Como você quer receber?
                </h2>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Entrega ou retirada">
                  {(
                    [
                      ['DELIVERY', 'Entrega', Bike, info?.deliveryEnabled ?? true, quote?.zone ? minutesRange(quote.etaMinMinutes, quote.etaMaxMinutes) : 'na sua porta'],
                      ['PICKUP', 'Retirar no Studio 85', StoreIcon, info?.pickupEnabled ?? true, `pronto em ~${info?.preparationMinutes ?? 10} min`],
                    ] as const
                  ).map(([key, label, Icon, enabled, hint]) => (
                    <label
                      key={key}
                      className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-accent ${
                        !enabled ? 'cursor-not-allowed opacity-50' : fulfillment === key ? 'border-accent bg-accent/10' : 'border-line-strong hover:border-accent'
                      }`}
                    >
                      <input type="radio" name="fulfillment" className="sr-only" checked={fulfillment === key} disabled={!enabled} onChange={() => setFulfillment(key)} />
                      <Icon className="h-5 w-5 text-accent-text" aria-hidden="true" />
                      <span className="text-sm font-bold text-ink">{label}</span>
                      <span className="text-xs text-ink-muted">{hint}</span>
                    </label>
                  ))}
                </div>

                {fulfillment === 'DELIVERY' &&
                  (addingAddress || (!loadingAddresses && addresses.length === 0) ? (
                    <div className="rounded-xl border border-line p-4">
                      <p className="mb-3 text-sm font-semibold text-ink">Novo endereço de entrega</p>
                      <AddressForm
                        onCancel={addresses.length > 0 ? () => setAddingAddress(false) : undefined}
                        onSaved={(a: Address) => {
                          setAddressId(a.id);
                          setAddingAddress(false);
                        }}
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Endereço de entrega">
                        {addresses.map((a) => (
                          <label
                            key={a.id}
                            className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-accent ${
                              addressId === a.id ? 'border-accent bg-accent/10' : 'border-line-strong hover:border-accent'
                            }`}
                          >
                            <input type="radio" name="address" className="sr-only" checked={addressId === a.id} onChange={() => setAddressId(a.id)} />
                            <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent-text" aria-hidden="true" />
                            <span className="min-w-0 text-sm">
                              <span className="block font-semibold text-ink">{a.label}</span>
                              <span className="block truncate text-ink-muted">
                                {a.street}, {a.number}
                              </span>
                              <span className="block text-ink-muted">{a.neighborhood}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                      <button type="button" onClick={() => setAddingAddress(true)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline">
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Novo endereço
                      </button>
                    </div>
                  ))}
                {fulfillment === 'PICKUP' && (
                  <p className="rounded-xl bg-subtle p-3 text-sm text-ink">
                    Retire no balcão do Studio 85 (R. Amapá, 16 - Cavalhada). Ótimo para levar enquanto o carro é lavado.
                  </p>
                )}
              </section>

              {/* Pagamento */}
              <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="sacola-pagamento">
                <h2 id="sacola-pagamento" className="font-bold text-ink">
                  Pagamento
                </h2>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Forma de pagamento">
                  {(quote?.paymentMethods ?? []).map((m) => {
                    const Icon = PAYMENT_ICONS[m];
                    return (
                      <label
                        key={m}
                        className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-accent ${
                          payment === m ? 'border-accent bg-accent/10' : 'border-line-strong hover:border-accent'
                        }`}
                      >
                        <input
                          type="radio"
                          name="payment"
                          className="sr-only"
                          checked={payment === m}
                          onChange={() => {
                            setPayment(m);
                            if (m !== 'CASH') setNeedsChange(null);
                          }}
                        />
                        <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-subtle text-ink">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="text-sm">
                          <span className="block font-semibold text-ink">
                            {m === 'CASH' || m === 'CARD_ON_DELIVERY' ? `${storePaymentLabels[m]} ${fulfillment === 'PICKUP' ? 'na retirada' : 'na entrega'}` : storePaymentLabels[m]}
                          </span>
                          <span className="block text-xs text-ink-muted">{paymentHint(m, fulfillment)}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {payment === 'CASH' && (
                  <fieldset className="space-y-3 rounded-xl bg-subtle p-3">
                    <legend className="float-left w-full text-sm font-bold text-ink">Precisa de troco?</legend>
                    <div className="clear-left grid grid-cols-2 gap-2">
                      {(
                        [
                          [false, 'Não, tenho o valor certo'],
                          [true, 'Sim, preciso de troco'],
                        ] as const
                      ).map(([value, label]) => (
                        <label
                          key={String(value)}
                          className={`flex cursor-pointer items-center justify-center rounded-xl border px-3 py-2.5 text-center text-sm font-semibold transition focus-within:ring-2 focus-within:ring-accent ${
                            needsChange === value ? 'border-accent bg-accent/10 text-ink' : 'border-line-strong bg-surface text-ink hover:border-accent'
                          }`}
                        >
                          <input type="radio" name="needs-change" className="sr-only" checked={needsChange === value} onChange={() => setNeedsChange(value)} />
                          {label}
                        </label>
                      ))}
                    </div>
                    {needsChange && (
                      <div className="space-y-2">
                        <p className="label" id="change-label">
                          Vai pagar com quanto?
                        </p>
                        <div className="flex flex-wrap gap-2" role="group" aria-labelledby="change-label">
                          {quickChange.map((v) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => setChangeFor((v / 100).toFixed(2).replace('.', ','))}
                              aria-pressed={changeCents === v}
                              className={`rounded-full border px-3 py-1.5 text-sm font-bold transition ${changeCents === v ? 'border-ink bg-ink text-canvas' : 'border-line-strong bg-surface text-ink hover:border-accent'}`}
                            >
                              {formatPrice(v)}
                            </button>
                          ))}
                        </div>
                        <div className="relative max-w-[12rem]">
                          <label htmlFor="change-for" className="sr-only">
                            Outro valor
                          </label>
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-muted">R$</span>
                          <input
                            id="change-for"
                            inputMode="decimal"
                            value={changeFor}
                            onChange={(e) => setChangeFor(e.target.value.replace(/[^0-9,.]/g, '').slice(0, 9))}
                            placeholder="outro valor"
                            className="field pl-9 font-mono"
                            aria-describedby="change-help"
                          />
                        </div>
                        <p id="change-help" className={`text-xs font-semibold ${changeOk || !changeFor ? 'text-ink' : 'text-danger'}`} aria-live="polite">
                          {changeCents > total && quote
                            ? `O entregador leva ${formatPrice(changeCents - total)} de troco.`
                            : changeFor
                              ? `Precisa ser mais que o total (${formatPrice(total)}).`
                              : 'Escolha a nota ou digite o valor.'}
                        </p>
                      </div>
                    )}
                    {needsChange === false && <p className="text-xs text-ink-muted">Combinado: separe {formatPrice(total)} para pagar ao receber.</p>}
                  </fieldset>
                )}
                {(askCpf || askPhone) && (
                  <div className="space-y-3 rounded-xl bg-subtle p-3">
                    <p className="text-sm font-bold text-ink">Seus dados para o pagamento</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {askCpf && (
                        <div>
                          <label htmlFor="payer-cpf" className="label">
                            CPF
                          </label>
                          <input
                            id="payer-cpf"
                            inputMode="numeric"
                            maxLength={14}
                            value={cpf}
                            onChange={(e) => setCpf(e.target.value)}
                            placeholder="000.000.000-00"
                            className="field"
                            aria-invalid={cpf.replace(/\D/g, '').length >= 11 && !cpfOk}
                            aria-describedby="payer-cpf-error"
                          />
                          <p id="payer-cpf-error" className="mt-1 text-xs font-medium text-danger" aria-live="polite">
                            {cpf.replace(/\D/g, '').length >= 11 && !cpfOk ? 'CPF inválido. Confira os números.' : ''}
                          </p>
                        </div>
                      )}
                      {askPhone && (
                        <div>
                          <label htmlFor="payer-phone" className="label">
                            Celular com DDD
                          </label>
                          <input
                            id="payer-phone"
                            type="tel"
                            autoComplete="tel-national"
                            maxLength={16}
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="(51) 99999-9999"
                            className="field"
                          />
                        </div>
                      )}
                    </div>
                    <p className="text-xs text-ink-muted">Exigido para pagar pelo app. Fica salvo na sua conta para as próximas compras.</p>
                  </div>
                )}
                {quote && quote.paymentMethods.length === 0 && <p className="text-sm text-danger">Nenhuma forma de pagamento disponível agora.</p>}
              </section>

              {/* Maioridade */}
              {quote?.hasAgeRestricted && (
                <section className="card space-y-3 border-zinc-900/20 p-4 sm:p-5" aria-labelledby="sacola-idade">
                  <h2 id="sacola-idade" className="flex items-center gap-2 font-bold text-ink">
                    <ShieldCheck className="h-5 w-5 text-accent-text" aria-hidden="true" />
                    Bebida alcoólica no pedido
                  </h2>
                  {quote.needsBirthDate && (
                    <div className="max-w-xs">
                      <label htmlFor="birth-date" className="label">
                        Sua data de nascimento
                      </label>
                      <input id="birth-date" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} className="field" max={shopDateISO(new Date().toISOString())} />
                    </div>
                  )}
                  <label className="flex items-start gap-2.5 text-sm text-ink">
                    <input type="checkbox" checked={ageConfirmed} onChange={(e) => setAgeConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-500" />
                    <span>Declaro que tenho 18 anos ou mais e vou mostrar um documento oficial com foto ao receber.</span>
                  </label>
                  <p className="text-xs font-semibold text-ink-muted">Venda proibida para menores de 18 anos. Se beber, não dirija.</p>
                </section>
              )}

              <section className="card p-4 sm:p-5">
                <label htmlFor="order-notes" className="label">
                  Observações para a loja ou o entregador <span className="font-normal text-ink-muted">(opcional)</span>
                </label>
                <textarea
                  id="order-notes"
                  rows={2}
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex.: interfone 12, deixar com o porteiro, sem gelo no saco…"
                  className="field"
                />
              </section>
            </>
          )}
        </div>

        {/* Resumo */}
        <aside className="card space-y-4 p-5 lg:sticky lg:top-24" aria-labelledby="resumo-pedido">
          <h2 id="resumo-pedido" className="font-bold text-ink">
            Resumo
          </h2>
          {isLoggedIn && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setCoupon(couponInput.trim().toUpperCase() || null);
              }}
              className="space-y-1.5"
            >
              <label htmlFor="coupon" className="label flex items-center gap-1.5">
                <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
                Cupom de desconto
              </label>
              <div className="flex gap-2">
                <input id="coupon" value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} placeholder="CÓDIGO" className="field min-w-0 flex-1 font-mono uppercase" />
                {coupon ? (
                  <button
                    type="button"
                    className="btn-secondary px-3"
                    onClick={() => {
                      setCoupon(null);
                      setCouponInput('');
                    }}
                  >
                    Tirar
                  </button>
                ) : (
                  <button type="submit" className="btn-secondary px-3">
                    Aplicar
                  </button>
                )}
              </div>
              {quote?.coupon && <p className={`text-xs font-semibold ${quote.coupon.valid ? 'text-success' : 'text-danger'}`}>{quote.coupon.message}</p>}
            </form>
          )}

          <dl className="space-y-2 text-sm">
            <Row label="Produtos" value={formatPrice(isLoggedIn && quote ? quote.subtotalCents : guestSubtotal)} />
            {quote && quote.discountCents > 0 && <Row label="Desconto" value={`- ${formatPrice(quote.discountCents)}`} accent />}
            {isLoggedIn && quote && fulfillment === 'DELIVERY' && (
              <Row
                label="Entrega"
                value={quote.zone ? (quote.deliveryFeeCents === 0 ? 'Grátis' : formatPrice(quote.deliveryFeeCents)) : '—'}
                accent={Boolean(quote.zone && quote.deliveryFeeCents === 0)}
              />
            )}
          </dl>
          {quote?.missingForFreeDeliveryCents != null && quote.missingForFreeDeliveryCents > 0 && quote.freeDeliveryAboveCents && (
            <div className="space-y-1.5">
              <div className="h-2 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.min(100, (quote.subtotalCents / quote.freeDeliveryAboveCents) * 100)}%` }} />
              </div>
              <p className="text-xs text-ink-muted">
                Faltam <strong className="text-ink">{formatPrice(quote.missingForFreeDeliveryCents)}</strong> para a entrega grátis.
              </p>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t border-line pt-3">
            <span className="text-sm font-semibold text-ink">Total</span>
            <span className="text-2xl font-extrabold text-ink">{formatPrice(isLoggedIn && quote ? quote.totalCents : guestSubtotal)}</span>
          </div>
          {quote?.canOrder && (
            <p className="flex items-center gap-1.5 text-xs text-ink-muted">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {fulfillment === 'DELIVERY' ? `Chega em ${minutesRange(quote.etaMinMinutes, quote.etaMaxMinutes)}` : `Pronto em cerca de ${quote.etaMinMinutes} min`}
              {fulfillment === 'DELIVERY' && selectedAddress ? ` · ${selectedAddress.neighborhood}` : ''}
            </p>
          )}

          {blocking.length > 0 && (
            <ul className="space-y-1.5" aria-live="polite">
              {blocking.map((i) => (
                <li key={i.code} className="flex items-start gap-1.5 rounded-lg bg-warning/10 p-2 text-xs font-semibold text-warning">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                  {i.message}
                </li>
              ))}
            </ul>
          )}
          {placeOrder.error && (
            <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
              {placeOrder.error.message}
            </p>
          )}

          {ordersOff ? (
            <div className="space-y-1.5 text-center" role="status">
              <button type="button" disabled className="btn-primary w-full py-3 text-base">
                Pedidos pelo app em breve
              </button>
              <p className="text-xs text-ink-muted">A vitrine já está aberta. Monte a sacola à vontade: logo liberamos os pedidos por aqui.</p>
            </div>
          ) : isLoggedIn ? (
            <>
              <button type="button" disabled={!canPlace} onClick={() => placeOrder.mutate()} className="btn-primary w-full py-3 text-base">
                {placeOrder.isPending
                  ? 'Enviando…'
                  : payment === 'PIX_ONLINE' || payment === 'CARD_ONLINE'
                    ? `Continuar para pagar ${quote ? formatPrice(quote.totalCents) : ''}`
                    : `Fazer pedido${quote ? ` · ${formatPrice(quote.totalCents)}` : ''}`}
              </button>
              {!payment && quote?.canOrder && <p className="text-center text-xs text-ink-muted">Escolha a forma de pagamento.</p>}
              {!payerOk && <p className="text-center text-xs text-ink-muted">Preencha {askCpf && askPhone ? 'CPF e celular' : askCpf ? 'o CPF' : 'o celular'} em Pagamento para continuar.</p>}
              {payment === 'CASH' && needsChange === null && <p className="text-center text-xs text-ink-muted">Diga se precisa de troco.</p>}
              {quote?.hasAgeRestricted && !ageOk && payment && <p className="text-center text-xs text-ink-muted">Confirme a maioridade para continuar.</p>}
            </>
          ) : (
            <button type="button" onClick={() => openAuthModal('login', 'Entre para finalizar o pedido.')} className="btn-primary w-full py-3">
              Entrar para finalizar
            </button>
          )}
          <p className="text-center text-[11px] text-ink-muted">
            Cancelamento grátis até o pedido ser separado.{' '}
            <Link to="/trocas-e-cancelamentos" className="underline">
              Trocas e cancelamentos
            </Link>
          </p>
        </aside>
      </div>
      {gate}
    </div>
  );
}

function Row({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className={`font-semibold ${accent ? 'text-success' : 'text-ink'}`}>{value}</dd>
    </div>
  );
}
