import { create } from 'zustand';
import { useVenta } from '../store/venta';

/**
 * Recarga automática de la web cuando se instala una versión nueva en el servidor
 * (scripts\actualizar-servidor.ps1), para no tener que pulsar Ctrl + F5.
 *
 * Cada minuto compara su versión con /version.json del servidor. Si cambió, avisa y se recarga sola
 * solo cuando es seguro: sin venta en curso, sin ventana de edición abierta y con la pantalla sin usar
 * (pestaña en segundo plano o 2 minutos sin tocarla). La sesión sobrevive a la recarga.
 * Las cajas (Electron, file://) no usan esto: se actualizan con su instalador.
 */

const REVISAR_CADA_MS = 60_000;
const INACTIVA_MS = 2 * 60_000;

export const useActualizacion = create<{ disponible: boolean }>(() => ({ disponible: false }));

let ultimaActividad = Date.now();
/** Se escribió en algún campo de esta pantalla (formularios fuera de ventana, p. ej. Configuración) */
let escribio = false;

/** Hay trabajo que se perdería al recargar */
export function hayTrabajoAbierto() {
  return escribio || useVenta.getState().lineas.length > 0 || !!document.querySelector('[aria-modal="true"]');
}

export const recargarAhora = () => window.location.reload();

function intentarRecargar() {
  if (!useActualizacion.getState().disponible || hayTrabajoAbierto()) return;
  if (document.hidden || Date.now() - ultimaActividad >= INACTIVA_MS) recargarAhora();
}

async function revisar() {
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) {
      const { version } = await r.json();
      if (version && version !== __VERSION_WEB__) useActualizacion.setState({ disponible: true });
    }
  } catch {
    // Sin conexión con el servidor: se vuelve a intentar en la próxima revisión
  }
  intentarRecargar();
}

let iniciado = false;
export function iniciarAutoActualizacion() {
  if (iniciado || import.meta.env.DEV || !window.location.protocol.startsWith('http')) return;
  iniciado = true;
  const actividad = () => (ultimaActividad = Date.now());
  for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(e, actividad, { passive: true });
  // Lo escrito cuenta como trabajo abierto hasta pasar a otra pantalla
  window.addEventListener('input', () => (escribio = true), true);
  window.addEventListener('hashchange', () => (escribio = false));
  document.addEventListener('visibilitychange', () => (document.hidden ? intentarRecargar() : revisar()));
  window.setInterval(revisar, REVISAR_CADA_MS);
  window.setInterval(intentarRecargar, 15_000);
  revisar();
}
