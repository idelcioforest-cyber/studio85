import { BarcodeFormat, BinaryBitmap, DecodeHintType, GlobalHistogramBinarizer, MultiFormatOneDReader, NotFoundException, RGBLuminanceSource } from '@zxing/library';
import type { BarcodeDecoder } from './barcode';

/** Leitor em JavaScript puro, para os navegadores sem leitor próprio (iPhone e computador) */
export function createZxingDecoder(): BarcodeDecoder {
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  const reader = new MultiFormatOneDReader(hints);
  return async (canvas) => {
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height);
    const gray = new Uint8ClampedArray(width * height);
    for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) >> 2;
    try {
      return reader.decode(new BinaryBitmap(new GlobalHistogramBinarizer(new RGBLuminanceSource(gray, width, height))), hints).getText();
    } catch (error) {
      // Quadro sem código legível é o normal enquanto a pessoa aponta a câmera
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  };
}
