import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Camera } from 'lucide-react';
import { hasCamera, loadBarcodeDecoder } from '../../lib/barcode';
import { Modal } from '../Modal';

const READ_EVERY_MS = 120;
/** O mesmo código só conta de novo depois de sair da frente da câmera por este tempo */
const SAME_CODE_GAP_MS = 2000;

const cameraProblem = (error: unknown) => {
  const name = (error as DOMException)?.name;
  if (name === 'NotAllowedError') return 'A câmera está bloqueada para este site. Libere a câmera nas permissões do navegador e tente de novo.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Este aparelho não tem câmera. Use o leitor ou digite o código.';
  if (name === 'NotReadableError') return 'A câmera está em uso por outro aplicativo. Feche-o e tente de novo.';
  return 'Não deu para abrir a câmera. Use o leitor ou digite o código.';
};

/** Aviso de que leu: bipe curto e vibração, como no leitor de mercado */
function signal(audio: AudioContext | null) {
  navigator.vibrate?.(60);
  if (!audio) return;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = 1400;
  volume.gain.value = 0.08;
  tone.connect(volume).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + 0.09);
}

/** Botão que abre a câmera; não aparece onde o navegador não a oferece */
export function BarcodeCameraButton({ onClick }: { onClick: () => void }) {
  if (!hasCamera()) return null;
  return (
    <button type="button" onClick={onClick} aria-label="Ler o código com a câmera" className="btn-secondary flex-shrink-0 px-3.5">
      <Camera className="h-5 w-5" aria-hidden="true" />
      <span className="hidden sm:inline">Câmera</span>
    </button>
  );
}

/**
 * Leitor de código de barras pela câmera. Cada leitura válida chama `onCode`; quem abre decide se fecha
 * (cadastro, um código) ou se continua lendo (caixa, um produto atrás do outro).
 */
export function BarcodeCamera({ onCode, onClose, hint, children }: { onCode: (code: string) => void; onClose: () => void; hint: string; children?: ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let stream: MediaStream | null = null;
    let audio: AudioContext | null = null;
    try {
      audio = new AudioContext();
    } catch {
      // sem som: a leitura aparece na tela do mesmo jeito
    }

    const start = async () => {
      const [decode, media] = await Promise.all([
        loadBarcodeDecoder(),
        navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } }).then((s) => {
          stream = s;
          // Fechou a janela enquanto o navegador pedia a permissão
          if (stopped) s.getTracks().forEach((t) => t.stop());
          return s;
        }),
      ]);
      const video = videoRef.current;
      if (stopped || !video) return;
      video.srcObject = media;
      await video.play();
      if (stopped) return;
      setReady(true);

      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      let previous = '';
      let accepted = { code: '', seenAt: 0 };
      const read = async () => {
        if (stopped) return;
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth) {
          // A mesma faixa do meio que a moldura mostra
          const bandHeight = Math.round(video.videoHeight * 0.6);
          const scale = Math.min(1, 1280 / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(bandHeight * scale);
          context.drawImage(video, 0, (video.videoHeight - bandHeight) / 2, video.videoWidth, bandHeight, 0, 0, canvas.width, canvas.height);
          const code = await decode(canvas).catch(() => null);
          if (stopped) return;
          if (code && /^\d{8,14}$/.test(code)) {
            const now = Date.now();
            if (code === accepted.code && now - accepted.seenAt < SAME_CODE_GAP_MS) {
              accepted.seenAt = now;
            } else if (code === previous) {
              // Duas leituras iguais seguidas: evita aceitar um código lido torto
              accepted = { code, seenAt: now };
              signal(audio);
              onCodeRef.current(code);
            }
            previous = code;
          }
        }
        timer = window.setTimeout(read, READ_EVERY_MS);
      };
      read();
    };
    start().catch((error) => {
      if (!stopped) setProblem(cameraProblem(error));
    });

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      audio?.close().catch(() => undefined);
    };
  }, []);

  return (
    <Modal open onClose={onClose} title="Ler código de barras" description={hint}>
      {problem ? (
        <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : (
        <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-zinc-950">
          <video ref={videoRef} muted playsInline aria-label="Imagem da câmera" className="h-full w-full object-cover" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-6 inset-y-[22%] rounded-xl border-2 border-white/90">
            <span className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 bg-amber-400" />
          </div>
          {!ready && (
            <p className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white" role="status">
              Abrindo a câmera…
            </p>
          )}
        </div>
      )}
      {children}
      <button type="button" onClick={onClose} className="btn-secondary mt-4 w-full">
        Fechar câmera
      </button>
    </Modal>
  );
}
