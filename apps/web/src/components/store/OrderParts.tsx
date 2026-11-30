import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, CreditCard, QrCode, Star, Banknote, Smartphone, Phone, MessageCircle, KeyRound, PackageCheck, Bike, Store as StoreIcon, ClipboardCheck, ReceiptText } from 'lucide-react';
import { cardCharge, pixCharge } from '@autowash/shared';
import { api } from '../../lib/api';
import { formatPrice, whatsappLink } from '../../lib/format';
import { OnlinePayment, StoreOrder, clockTime } from '../../lib/store';
import { CardFields, CardInput, emptyCard, FeeBreakdown, ratesOf, tokenizeCard, useOnlinePayment } from '../PayOnlineModal';

/** Etapas do pedido com o horário de cada uma (barra que vai enchendo) */
export function OrderProgress({ order }: { order: StoreOrder }) {
  const t = order.timeline;
  const pickup = order.fulfillment === 'PICKUP';
  const steps = [
    { key: 'placed', label: 'Pedido recebido', icon: ReceiptText, at: t.placedAt },
    { key: 'accepted', label: 'Separando', icon: ClipboardCheck, at: t.acceptedAt },
    pickup
      ? { key: 'ready', label: 'Pronto para retirar', icon: StoreIcon, at: t.readyAt }
      : { key: 'dispatched', label: 'Saiu para entrega', icon: Bike, at: t.dispatchedAt },
    { key: 'delivered', label: pickup ? 'Retirado' : 'Entregue', icon: PackageCheck, at: t.deliveredAt },
  ];
  const done = steps.filter((s) => s.at).length;
  const current = order.status === 'CANCELLED' ? -1 : done;
  return (
    <ol className="relative grid grid-cols-4 gap-1" aria-label="Etapas do pedido">
      <div aria-hidden="true" className="absolute left-[12.5%] right-[12.5%] top-5 h-1 rounded-full bg-subtle">
        <div className="h-full rounded-full bg-accent transition-all duration-700" style={{ width: `${Math.max(0, ((done - 1) / (steps.length - 1)) * 100)}%` }} />
      </div>
      {steps.map((s, i) => {
        const reached = Boolean(s.at);
        const isCurrent = i === current && order.status !== 'DELIVERED';
        return (
          <li key={s.key} className="relative flex flex-col items-center gap-1.5 text-center" aria-current={isCurrent ? 'step' : undefined}>
            <span
              className={`relative z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border-2 transition ${
                reached ? 'border-accent bg-accent text-accent-ink' : isCurrent ? 'border-accent bg-surface text-accent-text' : 'border-line bg-surface text-ink-muted'
              }`}
            >
              {reached ? <Check className="h-5 w-5" strokeWidth={3} aria-hidden="true" /> : <s.icon className={`h-5 w-5 ${isCurrent ? 'animate-pulse' : ''}`} aria-hidden="true" />}
            </span>
            <span className={`text-[11px] font-semibold leading-tight sm:text-xs ${reached || isCurrent ? 'text-ink' : 'text-ink-muted'}`}>{s.label}</span>
            <span className="text-[11px] tabular-nums text-ink-muted">{s.at ? clockTime(s.at) : isCurrent ? 'agora' : ''}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Código de 4 dígitos que o cliente passa pessoalmente ao entregador */
export function DeliveryCodeCard({ code }: { code: string }) {
  return (
    <section className="flex items-center gap-4 rounded-2xl border-2 border-dashed border-accent bg-accent/10 p-4" aria-labelledby="codigo-entrega">
      <KeyRound className="h-8 w-8 flex-shrink-0 text-accent-text" aria-hidden="true" />
      <div className="flex-1">
        <h2 id="codigo-entrega" className="text-sm font-bold text-ink">
          Código de entrega
        </h2>
        <p className="text-xs text-ink-muted">Informe só pessoalmente, na hora de receber. Nunca por mensagem ou ligação.</p>
      </div>
      <p className="font-mono text-3xl font-black tracking-[0.25em] text-ink" aria-label={`Código ${code.split('').join(' ')}`}>
        {code}
      </p>
    </section>
  );
}

export function CourierCard({ order }: { order: StoreOrder }) {
  if (!order.courier) return null;
  const phone = order.courier.phone ? order.courier.phone.replace(/\D/g, '') : null;
  return (
    <section className="flex items-center gap-3 rounded-2xl bg-zinc-950 p-4 text-white" aria-label="Entregador">
      <span className="inline-flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-amber-400 text-lg font-black text-zinc-950">
        {order.courier.name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-bold">{order.courier.name} está com seu pedido</p>
        <p className="truncate text-sm text-zinc-300">{order.courier.vehicle ?? 'Entregador do Studio 85'}</p>
      </div>
      {phone && (
        <div className="flex gap-2">
          <a href={`tel:+55${phone.replace(/^55/, '')}`} className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20" aria-label={`Ligar para ${order.courier.name}`}>
            <Phone className="h-4 w-4" aria-hidden="true" />
          </a>
          <a
            href={`https://wa.me/55${phone.replace(/^55/, '')}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-emerald-600 hover:bg-emerald-500"
            aria-label={`Conversar com ${order.courier.name} no WhatsApp`}
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      )}
    </section>
  );
}

function remaining(expiresAt: string): string {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return 'expirado';
  return `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
}

/**
 * Pedido esperando o pagamento pelo app: Pix (QR, copia e cola, contagem) ou cartão; se não der certo,
 * dá para trocar para pagar na entrega sem refazer o pedido.
 */
export function PaymentPanel({ order, onChanged }: { order: StoreOrder; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const { data: config } = useOnlinePayment();
  const [payment, setPayment] = useState<OnlinePayment | null>(order.payment);
  const [copied, setCopied] = useState(false);
  const [card, setCard] = useState<CardInput>(emptyCard);
  const [installments, setInstallments] = useState(1);
  const [, tick] = useState(0);
  const rates = ratesOf(config);
  const isPix = order.paymentMethod === 'PIX_ONLINE';

  const pix = useMutation({ mutationFn: () => api<OnlinePayment>(`/store/orders/${order.id}/pay/pix`, { method: 'POST' }), onSuccess: setPayment });
  const payCard = useMutation({
    mutationFn: async () => {
      const cardToken = await tokenizeCard(config!.publicKey!, card);
      return api<OnlinePayment>(`/store/orders/${order.id}/pay/card`, { method: 'POST', body: { cardToken, installments } });
    },
    onSuccess: (p) => {
      setPayment(p);
      if (p.status === 'PAID') onChanged();
    },
  });
  const change = useMutation({
    mutationFn: (paymentMethod: 'CASH' | 'CARD_ON_DELIVERY') => api(`/store/orders/${order.id}/payment-method`, { method: 'POST', body: { paymentMethod } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['store'] });
      onChanged();
    },
  });

  // Pix: gera assim que a tela abre (ou reaproveita o que ainda vale)
  const pixValid = payment?.method === 'PIX' && payment.status === 'PENDING' && payment.pix && new Date(payment.pix.expiresAt).getTime() > Date.now();
  useEffect(() => {
    if (isPix && !pixValid && !pix.isPending && !pix.isError && !pix.data) pix.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPix]);

  const pending = payment?.method === 'PIX' && payment.status === 'PENDING';
  useEffect(() => {
    if (!pending || !payment) return;
    const poll = setInterval(async () => {
      try {
        const next = await api<OnlinePayment>(`/store/payments/${payment.id}`);
        setPayment(next);
        if (next.status === 'PAID') onChanged();
      } catch {
        // tenta de novo no próximo ciclo
      }
    }, 5000);
    const clock = setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [pending, payment?.id, onChanged]);

  const failed = payment && ['FAILED', 'EXPIRED'].includes(payment.status);
  const cardPrice = cardCharge(order.totalCents, installments, rates);
  const pixPrice = pixCharge(order.totalCents, rates);

  return (
    <section className="card space-y-4 p-5" aria-labelledby="pagar-pedido">
      <div>
        <h2 id="pagar-pedido" className="text-lg font-extrabold text-ink">
          {isPix ? 'Pague com Pix para enviar o pedido' : 'Pague com cartão para enviar o pedido'}
        </h2>
        <p className="text-sm text-ink-muted">A loja recebe o pedido assim que o pagamento for confirmado.</p>
      </div>

      {(pix.error || payCard.error || change.error) && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          {(pix.error || payCard.error || change.error)!.message}
        </p>
      )}
      {failed && (
        <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-warning" role="alert">
          {payment!.status === 'EXPIRED' ? 'O Pix expirou. Gere um novo ou troque a forma de pagamento.' : payment!.failureReason || 'Pagamento não aprovado.'}
        </p>
      )}

      {isPix ? (
        payment?.pix && pending ? (
          <div className="space-y-3 text-center">
            <img src={payment.pix.qrCodeImage} alt="QR code do Pix" width={220} height={220} className="mx-auto rounded-xl bg-white p-2" />
            <p className="text-sm text-ink-muted">
              No app do banco, escolha <strong className="text-ink">Pix → Ler QR code</strong> ou use o copia e cola.
            </p>
            <div className="flex items-stretch gap-2">
              <label htmlFor="store-pix-code" className="sr-only">
                Código Pix copia e cola
              </label>
              <input id="store-pix-code" readOnly value={payment.pix.qrCode} onFocus={(e) => e.target.select()} className="field min-w-0 flex-1 font-mono text-xs" />
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(payment.pix!.qrCode).catch(() => undefined);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2500);
                }}
                className="btn-secondary px-3"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            <p className="text-xs text-ink-muted" aria-live="polite">
              {formatPrice(payment.amountCents)} · expira em {remaining(payment.pix.expiresAt)}. Esta tela atualiza sozinha.
            </p>
          </div>
        ) : (
          <button type="button" onClick={() => pix.mutate()} disabled={pix.isPending} className="btn-primary w-full">
            <QrCode className="h-4 w-4" aria-hidden="true" />
            {pix.isPending ? 'Gerando Pix…' : `Gerar Pix de ${formatPrice(pixPrice.totalCents)}`}
          </button>
        )
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            payCard.mutate();
          }}
          className="space-y-3"
        >
          <CardFields card={card} onChange={setCard} />
          {rates.maxInstallments > 1 && (
            <div>
              <label htmlFor="store-installments" className="label">
                Parcelas
              </label>
              <select id="store-installments" value={installments} onChange={(e) => setInstallments(Number(e.target.value))} className="field">
                {Array.from({ length: rates.maxInstallments }, (_, i) => i + 1).map((n) => {
                  const option = cardCharge(order.totalCents, n, rates);
                  return (
                    <option key={n} value={n}>
                      {n}x de {formatPrice(Math.ceil(option.totalCents / n))}
                    </option>
                  );
                })}
              </select>
            </div>
          )}
          <FeeBreakdown charge={cardPrice} label="Pedido" />
          <button type="submit" disabled={payCard.isPending || !config?.publicKey} className="btn-primary w-full">
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            {payCard.isPending ? 'Processando…' : `Pagar ${formatPrice(cardPrice.totalCents)}`}
          </button>
        </form>
      )}

      <div className="border-t border-line pt-3">
        <p className="mb-2 text-xs font-semibold text-ink-muted">Prefere pagar {order.fulfillment === 'PICKUP' ? 'na retirada' : 'na entrega'}?</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => change.mutate('CASH')} disabled={change.isPending} className="btn-secondary px-2 text-xs">
            <Banknote className="h-4 w-4" aria-hidden="true" />
            Dinheiro
          </button>
          <button type="button" onClick={() => change.mutate('CARD_ON_DELIVERY')} disabled={change.isPending} className="btn-secondary px-2 text-xs">
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            Maquininha
          </button>
        </div>
      </div>
    </section>
  );
}

/** Avaliação depois de receber (1 a 5 estrelas e um comentário opcional) */
export function RatingBox({ order, onRated }: { order: StoreOrder; onRated: () => void }) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const send = useMutation({
    mutationFn: () => api(`/store/orders/${order.id}/rating`, { method: 'POST', body: { rating, comment: comment.trim() || null } }),
    onSuccess: onRated,
  });
  if (order.rating) {
    return (
      <section className="card flex items-center gap-3 p-4" aria-label="Sua avaliação">
        <div className="flex" role="img" aria-label={`${order.rating} de 5 estrelas`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Star key={n} className={`h-5 w-5 ${n <= order.rating! ? 'fill-amber-400 text-amber-400' : 'text-line-strong'}`} aria-hidden="true" />
          ))}
        </div>
        <p className="text-sm text-ink-muted">{order.ratingComment ? `“${order.ratingComment}”` : 'Obrigado pela avaliação!'}</p>
      </section>
    );
  }
  return (
    <section className="card space-y-3 p-5" aria-labelledby="avaliar">
      <h2 id="avaliar" className="font-bold text-ink">
        Como foi o seu pedido?
      </h2>
      <div className="flex gap-1" role="radiogroup" aria-label="Nota de 1 a 5" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} ${n === 1 ? 'estrela' : 'estrelas'}`}
            onMouseEnter={() => setHover(n)}
            onClick={() => setRating(n)}
            className="rounded-lg p-1 transition hover:scale-110"
          >
            <Star className={`h-8 w-8 ${n <= (hover || rating) ? 'fill-amber-400 text-amber-400' : 'text-line-strong'}`} aria-hidden="true" />
          </button>
        ))}
      </div>
      {rating > 0 && (
        <>
          <label htmlFor="rating-comment" className="sr-only">
            Comentário
          </label>
          <textarea id="rating-comment" rows={2} maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Conte o que achou (opcional)" className="field" />
          <button type="button" onClick={() => send.mutate()} disabled={send.isPending} className="btn-primary">
            {send.isPending ? 'Enviando…' : 'Enviar avaliação'}
          </button>
        </>
      )}
    </section>
  );
}

/** Ajuda pelo WhatsApp da loja já com o número do pedido */
export function HelpLink({ order }: { order: StoreOrder }) {
  return (
    <a
      href={whatsappLink(`Olá! Preciso de ajuda com o pedido ${order.code} da conveniência.`)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-muted hover:text-ink"
    >
      <MessageCircle className="h-4 w-4" aria-hidden="true" />
      Precisa de ajuda? Fale com a loja
    </a>
  );
}

export function useStoreOrder(id: string | undefined) {
  return useQuery({
    queryKey: ['store', 'order', id],
    queryFn: () => api<StoreOrder>(`/store/orders/${id}`),
    enabled: Boolean(id),
    // Ao vivo enquanto o pedido está em andamento
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      if (!status || status === 'DELIVERED' || status === 'CANCELLED') return false;
      return status === 'OUT_FOR_DELIVERY' ? 6000 : 8000;
    },
  });
}
