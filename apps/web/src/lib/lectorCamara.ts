/** Devuelve el código que se ve en el video, o null si todavía no hay ninguno */
export type LectorCamara = (video: HTMLVideoElement) => Promise<string | null>;

const FORMATOS_NAVEGADOR = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
const FORMATOS_ZXING = ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'ITF'];

/** Lector del propio navegador: Chrome/Edge en Android */
async function lectorNavegador(): Promise<LectorCamara | null> {
  const BD = (window as any).BarcodeDetector;
  if (!BD) return null;
  try {
    // En algunos equipos existe pero no sabe leer códigos de barras
    const admite: string[] = (await BD.getSupportedFormats?.()) ?? FORMATOS_NAVEGADOR;
    const formats = FORMATOS_NAVEGADOR.filter((f) => admite.includes(f));
    if (!formats.includes('ean_13')) return null;
    const detector = new BD({ formats });
    return async (video) => (await detector.detect(video))[0]?.rawValue || null;
  } catch {
    return null;
  }
}

/** Lector incluido en la web, para iPhone y iPad (todos sus navegadores usan el motor de Safari). Se descarga solo al usarlo. */
async function lectorIncluido(): Promise<LectorCamara> {
  const [{ prepareZXingModule, readBarcodes }, { default: wasm }] = await Promise.all([
    import('../vendor/zxing-wasm/reader/index.js'),
    import('../vendor/zxing-wasm/zxing_reader.wasm?url'),
  ]);
  await prepareZXingModule({ overrides: { locateFile: () => wasm }, fireImmediately: true });
  const lienzo = document.createElement('canvas');
  const ctx = lienzo.getContext('2d', { willReadFrequently: true })!;
  let anterior: string | null = null;
  return async (video) => {
    lienzo.width = video.videoWidth;
    lienzo.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);
    const [r] = await readBarcodes(ctx.getImageData(0, 0, lienzo.width, lienzo.height), { formats: FORMATOS_ZXING, tryHarder: true, maxNumberOfSymbols: 1 });
    // UPC-A (12 dígitos) llega como EAN-13 con un 0 adelante; se deja como lo entregan los lectores USB
    const codigo = r?.isValid ? r.text.replace(/^0(\d{12})$/, '$1') : null;
    // Dos lecturas iguales seguidas: evita códigos a medias con la imagen movida
    const seguro = codigo !== null && codigo === anterior;
    anterior = codigo;
    return seguro ? codigo : null;
  };
}

export const crearLectorCamara = async (): Promise<LectorCamara> => (await lectorNavegador()) ?? lectorIncluido();
