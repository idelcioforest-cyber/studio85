/** Lê os códigos de produto (EAN-13, EAN-8 e UPC) de uma imagem já desenhada no canvas */
export type BarcodeDecoder = (canvas: HTMLCanvasElement) => Promise<string | null>;

interface NativeDetector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a'];

/** Câmera só existe em página segura (https) e em aparelho que a libera para o navegador */
export const hasCamera = () => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';

/** O Android já traz um leitor no navegador; iPhone e computador usam a biblioteca, baixada só ao abrir a câmera */
export async function loadBarcodeDecoder(): Promise<BarcodeDecoder> {
  const Native = (window as unknown as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (Native) {
    const supported = await Native.getSupportedFormats().catch(() => [] as string[]);
    if (supported.includes('ean_13')) {
      const detector = new Native({ formats: NATIVE_FORMATS.filter((f) => supported.includes(f)) });
      return async (canvas) => (await detector.detect(canvas))[0]?.rawValue ?? null;
    }
  }
  return (await import('./barcode-zxing')).createZxingDecoder();
}
