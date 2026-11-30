import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

interface Point {
  lat: number;
  lng: number;
}

const pin = (html: string, size: number) => L.divIcon({ html, className: 'store-map-pin', iconSize: [size, size], iconAnchor: [size / 2, size / 2] });

const STORE_PIN = pin(
  `<div style="width:38px;height:38px;border-radius:12px;background:#f59e0b;color:#020617;display:flex;align-items:center;justify-content:center;font:800 12px 'Plus Jakarta Sans',sans-serif;box-shadow:0 6px 16px rgba(0,0,0,.35);border:3px solid #fff">S85</div>`,
  38,
);
const COURIER_PIN = pin(
  `<div class="store-map-courier"><svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg></div>`,
  44,
);

/**
 * Mapa do acompanhamento: a loja e o entregador ao vivo (posição enviada pelo celular dele enquanto o pedido
 * está a caminho). Tiles do OpenStreetMap, com a atribuição exigida.
 */
export function LiveMap({ store, courier, label }: { store: Point | null; courier: Point | null; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef<{ store?: L.Marker; courier?: L.Marker }>({});
  const fitted = useRef(false);

  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      // O OpenStreetMap exige saber o site de origem; vai só o domínio, nunca o endereço com o código do pedido
      referrerPolicy: 'strict-origin-when-cross-origin',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m);
    m.setView([store?.lat ?? courier?.lat ?? -30.1068, store?.lng ?? courier?.lng ?? -51.2214], 15);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      markers.current = {};
      fitted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (store) {
      if (!markers.current.store) markers.current.store = L.marker([store.lat, store.lng], { icon: STORE_PIN, title: 'Studio 85', keyboard: false }).addTo(m);
      else markers.current.store.setLatLng([store.lat, store.lng]);
    }
    if (courier) {
      if (!markers.current.courier) markers.current.courier = L.marker([courier.lat, courier.lng], { icon: COURIER_PIN, title: 'Entregador', keyboard: false, zIndexOffset: 1000 }).addTo(m);
      else markers.current.courier.setLatLng([courier.lat, courier.lng]);
    }
    const points = [store, courier].filter((p): p is Point => Boolean(p));
    if (points.length === 2 && !fitted.current) {
      m.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), { padding: [48, 48], maxZoom: 16 });
      fitted.current = true;
    } else if (courier && fitted.current) {
      // Segue o entregador sem mexer no zoom que a pessoa escolheu
      if (!m.getBounds().pad(-0.15).contains([courier.lat, courier.lng])) m.panTo([courier.lat, courier.lng]);
    }
  }, [store?.lat, store?.lng, courier?.lat, courier?.lng]);

  return (
    <div role="region" aria-label={label}>
      <div ref={box} className="store-map h-64 w-full overflow-hidden rounded-2xl sm:h-80" />
    </div>
  );
}
