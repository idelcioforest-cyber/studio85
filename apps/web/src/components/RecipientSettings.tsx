import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { RecipientForm, RecipientView } from './RecipientForm';
import { api } from '../lib/api';
import { formatDateTime, storeSplitText } from '../lib/format';

export interface RecipientState {
  configured: boolean;
  ownerEnabled: boolean;
  apiReady: boolean;
  fallbackToPlatform: boolean;
  missing: string[];
  platformFeePercent: number;
  storeFeePercent: number;
  recipient:
    | (RecipientView & {
        status: string | null;
        statusLabel: string;
        kyc: { url: string; qrCode: string | null; expiresAt: string } | null;
        kycExpired: boolean;
        lastError: string | null;
      })
    | null;
}

const RECIPIENT_KEY = ['admin', 'payments', 'recipient'];

/** Situação do recebedor da estética automotiva no Pagar.me (Configurações e Pagamentos online usam a mesma) */
export function useRecipientState() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: RECIPIENT_KEY,
    queryFn: () => api<RecipientState>('/admin/payments/recipient'),
    refetchInterval: 60_000,
  });
  const refresh = useMutation({
    mutationFn: () => api<RecipientState>('/admin/payments/recipient/refresh', { method: 'POST' }),
    onSuccess: (data) => queryClient.setQueryData(RECIPIENT_KEY, data),
  });
  return { query, refresh };
}

const MISSING_LABELS: Record<string, string> = {
  PAGARME_SECRET_KEY: 'a chave secreta do Pagar.me',
  PAGARME_PUBLIC_KEY: 'a chave pública do Pagar.me',
  PAGARME_PLATFORM_RECIPIENT_ID: 'o recebedor da plataforma',
};

/**
 * Aviso da situação do recebimento online. Em Configurações aponta para o cadastro logo abaixo;
 * nas outras telas leva até ele.
 */
export function RecipientBanner({
  state,
  onRefresh,
  refreshing,
  inSettings = false,
}: {
  state?: RecipientState;
  onRefresh: () => void;
  refreshing: boolean;
  inSettings?: boolean;
}) {
  if (!state) return null;
  const r = state.recipient;
  const where = inSettings ? 'aqui embaixo' : 'em Configurações → Recebimento dos pagamentos online';
  let tone: 'success' | 'warning' = 'warning';
  let text: string;
  let needsRegister = false;
  const missing = state.missing.map((name) => MISSING_LABELS[name] ?? name).join(', ');
  if (!state.ownerEnabled) {
    text = 'Pagamento no app desligado em Configurações: os clientes pagam só no local. Pagamentos já feitos e reembolsos continuam funcionando.';
  } else if (!state.apiReady) {
    text = `Pagamento online desligado: falta configurar no servidor ${missing}.`;
  } else if (state.fallbackToPlatform && state.configured && r?.status !== 'active') {
    needsRegister = true;
    text = r?.pagarmeRecipientId
      ? `Modo temporário: os clientes já podem pagar pelo app, mas o valor cai inteiro na conta da plataforma até a verificação de identidade da estética automotiva ser aprovada (${where}).`
      : `Modo temporário: os clientes já podem pagar pelo app, mas o valor cai inteiro na conta da plataforma. Cadastre os dados de recebimento da estética automotiva ${where} para ativar a divisão.`;
  } else if (!r?.pagarmeRecipientId) {
    needsRegister = true;
    text = `Cadastre os dados de recebimento da estética automotiva ${where} para liberar o pagamento online.`;
  } else if (r.status !== 'active') {
    needsRegister = true;
    text = `Recebedor ${r.statusLabel.toLowerCase()}: o pagamento online só abre quando ficar "Liberado". Falta a verificação de identidade (${where}).`;
  } else if (!state.configured) {
    text = `Recebedor liberado, mas o pagamento online segue desligado: falta configurar no servidor ${missing}.`;
  } else {
    tone = 'success';
    text = `Recebedor liberado: os clientes já podem pagar pelo app. Divisão na lavagem: ${100 - state.platformFeePercent}% para a estética automotiva e ${state.platformFeePercent}% de comissão da plataforma. ${storeSplitText(state.storeFeePercent)}`;
  }
  const Icon = tone === 'success' ? ShieldCheck : AlertTriangle;
  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
        tone === 'success' ? 'border-success/30 bg-success/10' : 'border-warning/30 bg-warning/10'
      }`}
      role="status"
    >
      <p className={`flex items-start gap-2 text-sm font-semibold ${tone === 'success' ? 'text-success' : 'text-warning'}`}>
        <Icon className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
        <span>{text}</span>
      </p>
      <div className="flex flex-shrink-0 flex-wrap gap-2">
        {!inSettings && needsRegister && (
          <Link to="/admin/configuracoes#recebedor" className="btn-primary px-3 py-2">
            Ir para o cadastro
          </Link>
        )}
        {state.apiReady && r?.pagarmeRecipientId && (
          <button type="button" onClick={onRefresh} disabled={refreshing} className="btn-secondary px-3 py-2">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {refreshing ? 'Consultando…' : 'Atualizar status'}
          </button>
        )}
      </div>
    </div>
  );
}

export function Alert({ tone, children }: { tone: 'danger' | 'success'; children: React.ReactNode }) {
  return (
    <p
      className={`rounded-xl border p-3 text-sm ${tone === 'danger' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-success/30 bg-success/10 text-success'}`}
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      {children}
    </p>
  );
}

/**
 * Cadastro de quem recebe os pagamentos online (recebedor da estética automotiva no Pagar.me), em Configurações:
 * situação, verificação de identidade e os dados com a conta bancária.
 */
export function RecipientSettings() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const sectionRef = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { query, refresh } = useRecipientState();
  const kyc = useMutation({
    mutationFn: () => api<RecipientState>('/admin/payments/recipient/kyc-link', { method: 'POST' }),
    onSuccess: (data) => queryClient.setQueryData(RECIPIENT_KEY, data),
  });
  const state = query.data;
  const r = state?.recipient ?? null;

  // Quem chega pelo botão "Ir para o cadastro" cai direto aqui
  useEffect(() => {
    if (location.hash === '#recebedor' && state) sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [location.hash, state]);

  return (
    <section ref={sectionRef} id="recebedor" className="scroll-mt-24 space-y-4" aria-labelledby="sec-recebedor">
      <div>
        <h2 id="sec-recebedor" className="text-xl font-extrabold tracking-tight text-ink">Recebimento dos pagamentos online</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Para receber o que os clientes pagam pelo app, cadastre aqui quem recebe e a conta bancária. O Pagar.me separa a parte da
          estética automotiva na hora e deposita nessa conta.
        </p>
      </div>

      {query.isLoading && <p className="text-sm text-ink-muted">Carregando…</p>}
      {query.isError && <Alert tone="danger">Não foi possível carregar os dados de recebimento.</Alert>}
      <RecipientBanner state={state} onRefresh={() => refresh.mutate()} refreshing={refresh.isPending} inSettings />
      {refresh.error && <Alert tone="danger">{refresh.error.message}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      {state && r?.pagarmeRecipientId && r.status !== 'active' && (
        <div className="card space-y-3 p-5">
          <h3 className="text-lg font-bold text-ink">Verificação de identidade</h3>
          <p className="text-sm text-ink">
            Falta a verificação de identidade (documento com foto e selfie) para liberar os recebimentos. O Pagar.me também manda esse
            pedido por e-mail para <strong>{r.email}</strong>: confira a caixa de entrada e o spam.
          </p>
          <p className="text-xs text-ink-muted">A situação é conferida sozinha no Pagar.me a cada 10 minutos.</p>
          {r.kyc ? (
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
              {r.kyc.qrCode && (
                <img
                  src={r.kyc.qrCode.startsWith('data:') ? r.kyc.qrCode : `data:image/png;base64,${r.kyc.qrCode}`}
                  alt="QR code da verificação de identidade"
                  width={160}
                  height={160}
                  className="rounded-xl bg-white p-2"
                />
              )}
              <div className="space-y-2">
                <a href={r.kyc.url} target="_blank" rel="noopener noreferrer" className="btn-primary">
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  Abrir verificação
                </a>
                <p className="text-xs text-ink-muted">
                  Válido até {formatDateTime(r.kyc.expiresAt).date} às {formatDateTime(r.kyc.expiresAt).time}.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-muted">{r.kycExpired ? 'O link expirou.' : 'Ainda não há link de verificação.'}</p>
          )}
          <button type="button" onClick={() => kyc.mutate()} disabled={kyc.isPending} className="btn-secondary">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {kyc.isPending ? 'Gerando…' : 'Gerar novo link'}
          </button>
          {kyc.error && <Alert tone="danger">{kyc.error.message}</Alert>}
        </div>
      )}
      {r?.lastError && <Alert tone="danger">Último erro do Pagar.me: {r.lastError}</Alert>}
      {state && (
        <div className="card p-5 sm:p-6">
          <RecipientForm
            key={r?.pagarmeRecipientId ?? 'novo'}
            recipient={r}
            platformFeePercent={state.platformFeePercent}
            storeFeePercent={state.storeFeePercent}
            onSaved={(message) => {
              setNotice(message);
              queryClient.invalidateQueries({ queryKey: RECIPIENT_KEY });
            }}
          />
        </div>
      )}
    </section>
  );
}
