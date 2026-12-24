Lector de códigos de barras [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) 3.1.9 (licencia MIT; incluye zxing-cpp, licencia Apache-2.0).

Copia sin modificar de `dist/es/share.js`, `dist/es/reader/index.js` y `dist/reader/zxing_reader.wasm` del paquete de npm.
Se usa desde `src/lib/lectorCamara.ts` cuando el navegador no trae `BarcodeDetector` (iPhone y iPad).
