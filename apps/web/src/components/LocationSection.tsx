import { useQuery } from '@tanstack/react-query';
import { Clock, MapPin, Navigation } from 'lucide-react';
import { api } from '../lib/api';
import { SHOP_ADDRESS, SHOP_MAPS_URL } from '../lib/format';
import { OpeningHours } from '../lib/types';

// Mapa do Google sem chave: só carrega quando a pessoa chega perto da seção
const MAP_EMBED_URL = `https://www.google.com/maps?q=${encodeURIComponent(`Studio 85, ${SHOP_ADDRESS}`)}&z=16&output=embed`;
const WAZE_URL = `https://waze.com/ul?q=${encodeURIComponent(SHOP_ADDRESS)}&navigate=yes`;

const DAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
// Semana começando na segunda
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Dias seguidos com o mesmo horário viram uma linha só (ex.: "Seg a Sex") */
function groupHours(days: OpeningHours['days']) {
  const rows: { label: string; hours: string }[] = [];
  let group: { first: number; last: number; hours: string } | null = null;
  const flush = () => {
    if (!group) return;
    const label = group.first === group.last ? DAY_SHORT[group.first] : `${DAY_SHORT[group.first]} a ${DAY_SHORT[group.last]}`;
    rows.push({ label, hours: group.hours });
  };
  for (const dow of WEEK_ORDER) {
    const day = days.find((d) => d.dayOfWeek === dow);
    const hours = day?.isOpen && day.periods.length > 0 ? day.periods.map((p) => `${p.start}–${p.end}`).join(' · ') : 'Fechado';
    if (group && group.hours === hours) group.last = dow;
    else {
      flush();
      group = { first: dow, last: dow, hours };
    }
  }
  flush();
  return rows;
}

/** Onde fica a estética: mapa, endereço, horário de funcionamento e atalhos para o GPS */
export function LocationSection() {
  const { data: hours } = useQuery({
    queryKey: ['opening-hours'],
    queryFn: () => api<OpeningHours>('/schedule/hours'),
  });
  const rows = hours ? groupHours(hours.days) : [];

  return (
    <section id="localizacao" aria-labelledby="localizacao-titulo" className="scroll-mt-24 space-y-4">
      <div>
        <h2 id="localizacao-titulo" className="text-xl font-bold text-ink">
          Onde estamos
        </h2>
        <p className="text-sm text-ink-muted">Fácil de chegar, na zona sul de Porto Alegre.</p>
      </div>

      <div className="card grid overflow-hidden p-0 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="relative min-h-[260px] bg-subtle md:min-h-[380px]">
          <iframe
            title="Mapa com a localização do Studio 85"
            src={MAP_EMBED_URL}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="absolute inset-0 h-full w-full border-0 dark:[filter:invert(0.9)_hue-rotate(180deg)_saturate(0.85)_brightness(0.95)]"
            allowFullScreen
          />
        </div>

        <div className="flex flex-col gap-5 border-t border-line p-5 sm:p-6 md:border-l md:border-t-0">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink">
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="font-bold text-ink">Studio 85</p>
              <address className="text-sm not-italic text-ink-muted">{SHOP_ADDRESS}</address>
            </div>
          </div>

          {rows.length > 0 && (
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-muted">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Horário de funcionamento
              </h3>
              <dl className="mt-2 space-y-1.5 text-sm">
                {rows.map((row) => (
                  <div key={row.label} className="flex justify-between gap-3">
                    <dt className="text-ink-muted">{row.label}</dt>
                    <dd className={`text-right font-semibold ${row.hours === 'Fechado' ? 'text-ink-muted' : 'text-ink'}`}>{row.hours}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          <div className="mt-auto flex flex-col gap-2 sm:flex-row md:flex-col">
            <a href={SHOP_MAPS_URL} target="_blank" rel="noopener noreferrer" className="btn-primary flex-1">
              <Navigation className="h-4 w-4" aria-hidden="true" />
              Abrir no Google Maps
            </a>
            <a href={WAZE_URL} target="_blank" rel="noopener noreferrer" className="btn-secondary flex-1">
              Ir com o Waze
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
