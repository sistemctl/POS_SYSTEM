import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

/** Identifica cada compilación: la web la compara con version.json del servidor para recargarse sola */
const VERSION_WEB = new Date().toISOString();

/** Escribe dist/version.json con la versión de esta compilación */
function versionWeb(): Plugin {
  return {
    name: 'version-web',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: VERSION_WEB }) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), versionWeb()],
  define: {
    __VERSION_WEB__: JSON.stringify(VERSION_WEB),
  },
  // Rutas relativas para que funcione dentro de Electron (file://)
  base: './',
  resolve: {
    alias: {
      // Se usa el código fuente del paquete compartido (misma lógica de precios que la API)
      '@pos/shared': path.resolve(__dirname, '../../packages/shared/src/index.ts'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
