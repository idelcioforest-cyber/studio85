import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { pickupShortLabel } from '@autowash/shared';
import { Modal } from './Modal';
import { api } from '../lib/api';
import { dayOfWeekISO, formatDateTime, formatDuration, formatPlate, shopDateISO } from '../lib/format';
import { Appointment, OpeningHours } from '../lib/types';

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Liberar o horário: o cliente deixa o carro e busca mais tarde, então o dono escolhe quando o carro
 * fica pronto. A lavagem passa para esse período e a vaga do horário marcado fica livre na agenda.
 * O cliente continua chegando no horário marcado.
 */
export function ReleaseSlotModal({
  appointment,
  onClose,
  onSaved,
}: {
  appointment: Appointment | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [finishTime, setFinishTime] = useState('');
  const { data: hours } = useQuery({
    queryKey: ['opening-hours'],
    queryFn: () => api<OpeningHours>('/schedule/hours'),
    enabled: Boolean(appointment),
  });

  const arrival = appointment ? formatDateTime(appointment.startsAt).time : '';
  const originalEnd = appointment ? formatDateTime(appointment.endsAt).time : '';
  const pickupTime = appointment?.pickup?.at ? formatDateTime(appointment.pickup.at).time : null;
  const day = appointment ? shopDateISO(appointment.startsAt) : null;
  const dayInfo =
    hours && day ? hours.specialDays?.find((d) => d.date === day) ?? hours.days.find((d) => d.dayOfWeek === dayOfWeekISO(day)) : undefined;
  const closingTime = dayInfo?.isOpen ? dayInfo.periods[dayInfo.periods.length - 1]?.end ?? null : null;
  const currentEnd = appointment?.workWindow ? formatDateTime(appointment.workWindow.endsAt).time : null;

  // Sugestão: o que já está valendo, a hora em que o cliente busca ou o fechamento
  useEffect(() => {
    setFinishTime(currentEnd ?? (appointment?.pickup?.preference === 'LATER' ? pickupTime : null) ?? '');
  }, [appointment?.id, currentEnd, pickupTime, appointment?.pickup?.preference]);
  useEffect(() => {
    if (!finishTime && appointment?.pickup?.preference === 'END_OF_DAY' && closingTime) setFinishTime(closingTime);
  }, [closingTime, appointment?.pickup?.preference, finishTime]);

  const save = useMutation({
    mutationFn: (time: string) =>
      api<{ message: string }>(`/admin/appointments/${appointment!.id}/finish-time`, { method: 'PATCH', body: { finishTime: time } }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin'] });
      queryClient.invalidateQueries({ queryKey: ['availability'] });
      onSaved(res.message);
      onClose();
    },
  });

  useEffect(() => save.reset(), [appointment?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!appointment) return null;

  const duration = Math.round((new Date(appointment.endsAt).getTime() - new Date(appointment.startsAt).getTime()) / 60000);
  const valid = /^\d{2}:\d{2}$/.test(finishTime);
  const tooEarly = valid && toMinutes(finishTime) < toMinutes(originalEnd);
  const unchanged = valid && (finishTime === (currentEnd ?? originalEnd));
  const workStart = valid ? toTime(Math.max(0, toMinutes(finishTime) - duration)) : null;
  const afterPickup = valid && pickupTime && appointment.pickup?.preference === 'LATER' && finishTime > pickupTime;
  const afterClosing = valid && closingTime && finishTime > closingTime;
  const pickupText = appointment.pickup ? pickupShortLabel(appointment.pickup.preference, pickupTime) : 'Não informada';
  const quick = [
    pickupTime && appointment.pickup?.preference === 'LATER' ? { label: `Quando o cliente busca (${pickupTime})`, time: pickupTime } : null,
    closingTime ? { label: `No fechamento (${closingTime})`, time: closingTime } : null,
  ].filter((q): q is { label: string; time: string } => Boolean(q) && q!.time >= originalEnd);

  return (
    <Modal
      open
      onClose={onClose}
      title={appointment.workWindow ? 'Horário do carro' : 'Liberar horário'}
      description="O cliente chega no horário marcado. Você escolhe quando o carro fica pronto e a vaga marcada fica livre para outro carro."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !tooEarly && !unchanged) save.mutate(finishTime);
        }}
        className="space-y-4"
      >
        <dl className="space-y-1.5 rounded-xl bg-subtle p-4 text-sm">
          <Row label="Cliente" value={appointment.customerName} />
          <Row label="Veículo" value={`${appointment.vehicleLabel} · ${formatPlate(appointment.vehiclePlate)}`} />
          <Row label="Chega às" value={arrival} />
          <Row label="Serviço" value={`cerca de ${formatDuration(duration)} (pronto às ${originalEnd} no horário marcado)`} />
          <Row label="Retirada" value={pickupText} />
          {appointment.workWindow && (
            <Row
              label="Agora"
              value={`lavagem das ${formatDateTime(appointment.workWindow.startsAt).time} às ${currentEnd}`}
            />
          )}
        </dl>

        <div>
          <label htmlFor="release-finish" className="label">
            O carro fica pronto às
          </label>
          <input
            id="release-finish"
            type="time"
            required
            value={finishTime}
            onChange={(e) => setFinishTime(e.target.value)}
            className="field max-w-[180px] font-mono"
            aria-describedby="release-preview"
          />
          {quick.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {quick.map((q) => (
                <button key={q.time} type="button" onClick={() => setFinishTime(q.time)} className="btn-secondary px-2.5 py-1.5 text-xs">
                  {q.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div id="release-preview" aria-live="polite" className="space-y-2 text-sm">
          {tooEarly && (
            <p className="text-danger">O serviço leva cerca de {formatDuration(duration)}: o carro só fica pronto a partir das {originalEnd}.</p>
          )}
          {valid && !tooEarly && !unchanged && finishTime !== originalEnd && (
            <p className="rounded-xl border border-info/30 bg-info/10 p-3 text-info">
              A lavagem fica das <strong>{workStart}</strong> às <strong>{finishTime}</strong> e a vaga das {arrival} às {originalEnd} fica
              livre para outro carro.
            </p>
          )}
          {valid && !tooEarly && !unchanged && finishTime === originalEnd && (
            <p className="rounded-xl bg-subtle p-3 text-ink">O carro volta para o horário marcado ({arrival} às {originalEnd}).</p>
          )}
          {afterPickup && (
            <p className="flex items-start gap-2 text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />O cliente vem buscar às {pickupTime}: com esse horário o carro
              ainda não estaria pronto.
            </p>
          )}
          {afterClosing && (
            <p className="flex items-start gap-2 text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />A estética fecha às {closingTime} nesse dia.
            </p>
          )}
        </div>

        {save.error && (
          <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
            {save.error.message}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="btn-secondary">
            Fechar
          </button>
          {appointment.workWindow && (
            <button type="button" disabled={save.isPending} onClick={() => save.mutate(originalEnd)} className="btn-secondary">
              Voltar ao horário marcado
            </button>
          )}
          <button type="submit" disabled={!valid || tooEarly || unchanged || save.isPending} className="btn-primary">
            {save.isPending ? 'Salvando…' : appointment.workWindow ? 'Salvar novo horário' : 'Liberar horário'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-right font-semibold text-ink">{value}</dd>
    </div>
  );
}
