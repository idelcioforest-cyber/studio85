import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { formatKm } from '@autowash/shared';
import { api } from '../../lib/api';
import { formatPrice } from '../../lib/format';
import { minutesRange } from '../../lib/store';
import { Address } from '../../lib/types';

interface CepResult {
  found: boolean;
  located: boolean;
  served: boolean;
  distanceKm: number | null;
  maxKm: number | null;
  address: { postalCode: string; street: string | null; neighborhood: string | null; city: string | null; state: string | null } | null;
  zone: { name: string; feeCents: number; etaMinMinutes: number; etaMaxMinutes: number } | null;
}

const empty = { label: 'Casa', postalCode: '', street: '', number: '', complement: '', neighborhood: '', city: 'Porto Alegre', state: 'RS', referencePoint: '' };

/**
 * Novo endereço de entrega: o CEP preenche rua, bairro e cidade e já diz se a loja entrega ali.
 */
export function AddressForm({ onSaved, onCancel }: { onSaved: (address: Address) => void; onCancel?: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(empty);
  const [cep, setCep] = useState<CepResult | null>(null);
  const [looking, setLooking] = useState(false);

  const set = (field: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const lookup = async (digits: string) => {
    setLooking(true);
    try {
      const result = await api<CepResult>(`/store/cep/${digits}`);
      setCep(result);
      if (result.found && result.address) {
        setForm((f) => ({
          ...f,
          street: result.address!.street || f.street,
          neighborhood: result.address!.neighborhood || f.neighborhood,
          city: result.address!.city || f.city,
          state: result.address!.state || f.state,
        }));
      }
    } catch {
      setCep(null);
    } finally {
      setLooking(false);
    }
  };

  const save = useMutation({
    mutationFn: () =>
      api<{ address: Address }>('/addresses', {
        method: 'POST',
        body: {
          label: form.label.trim() || 'Casa',
          postalCode: form.postalCode,
          street: form.street.trim(),
          number: form.number.trim(),
          complement: form.complement.trim() || null,
          neighborhood: form.neighborhood.trim(),
          city: form.city.trim(),
          state: form.state.trim().toUpperCase(),
          referencePoint: form.referencePoint.trim() || null,
        },
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['addresses'] });
      onSaved(res.address);
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="space-y-3"
    >
      <div className="grid grid-cols-[minmax(0,10rem)_1fr] gap-3">
        <div>
          <label htmlFor="na-cep" className="label">
            CEP
          </label>
          <div className="relative">
            <input
              id="na-cep"
              inputMode="numeric"
              autoComplete="postal-code"
              required
              value={form.postalCode}
              onChange={(e) => {
                const d = e.target.value.replace(/\D/g, '').slice(0, 8);
                setForm((f) => ({ ...f, postalCode: d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d }));
                setCep(null);
                if (d.length === 8) lookup(d);
              }}
              placeholder="00000-000"
              className="field font-mono"
            />
            {looking && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-muted" aria-hidden="true" />}
          </div>
        </div>
        <div>
          <label htmlFor="na-label" className="label">
            Nome do endereço
          </label>
          <input id="na-label" value={form.label} onChange={set('label')} placeholder="Casa, Trabalho…" className="field" maxLength={50} />
        </div>
      </div>
      <div aria-live="polite" className="text-sm">
        {cep?.found && cep.served && cep.zone && (
          <p className="flex items-start gap-1.5 text-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            Entregamos aqui: {cep.zone.name} da loja, tele de {formatPrice(cep.zone.feeCents)} · {minutesRange(cep.zone.etaMinMinutes, cep.zone.etaMaxMinutes)}. O valor exato sai pelo número da casa.
          </p>
        )}
        {cep?.found && cep.located && !cep.served && (
          <p className="flex items-start gap-1.5 text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            {cep.distanceKm != null && cep.maxKm != null
              ? `Fica a ${formatKm(cep.distanceKm)} da loja e a tele vai até ${formatKm(cep.maxKm)}.`
              : 'A entrega está desligada agora.'}{' '}
            Você pode salvar e retirar na loja.
          </p>
        )}
        {cep && !cep.found && <p className="text-danger">CEP não encontrado. Confira ou preencha o endereço abaixo.</p>}
      </div>
      <div className="grid grid-cols-[1fr_minmax(0,7rem)] gap-3">
        <div>
          <label htmlFor="na-street" className="label">
            Rua
          </label>
          <input id="na-street" required autoComplete="address-line1" value={form.street} onChange={set('street')} className="field" />
        </div>
        <div>
          <label htmlFor="na-number" className="label">
            Número
          </label>
          <input id="na-number" required value={form.number} onChange={set('number')} className="field" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="na-complement" className="label">
            Complemento <span className="font-normal text-ink-muted">(opcional)</span>
          </label>
          <input id="na-complement" value={form.complement} onChange={set('complement')} placeholder="Apto, bloco, casa…" className="field" />
        </div>
        <div>
          <label htmlFor="na-neighborhood" className="label">
            Bairro
          </label>
          <input id="na-neighborhood" required value={form.neighborhood} onChange={set('neighborhood')} className="field" />
        </div>
      </div>
      <div className="grid grid-cols-[1fr_5rem] gap-3">
        <div>
          <label htmlFor="na-city" className="label">
            Cidade
          </label>
          <input id="na-city" required value={form.city} onChange={set('city')} className="field" />
        </div>
        <div>
          <label htmlFor="na-state" className="label">
            UF
          </label>
          <input id="na-state" required maxLength={2} value={form.state} onChange={set('state')} className="field uppercase" />
        </div>
      </div>
      <div>
        <label htmlFor="na-ref" className="label">
          Ponto de referência <span className="font-normal text-ink-muted">(ajuda o entregador)</span>
        </label>
        <input id="na-ref" value={form.referencePoint} onChange={set('referencePoint')} placeholder="Portão verde, perto da padaria…" className="field" />
      </div>
      {save.error && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          {save.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn-secondary">
            Cancelar
          </button>
        )}
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Salvando…' : 'Salvar endereço'}
        </button>
      </div>
    </form>
  );
}
