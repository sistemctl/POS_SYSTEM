/** Solo lo que usa src/lib/lectorCamara.ts */
export function prepareZXingModule(opciones: { overrides: { locateFile: (archivo: string, prefijo: string) => string }; fireImmediately: true }): Promise<unknown>;
export function readBarcodes(
  imagen: ImageData,
  opciones: { formats: string[]; tryHarder?: boolean; maxNumberOfSymbols?: number },
): Promise<{ text: string; format: string; isValid: boolean }[]>;
