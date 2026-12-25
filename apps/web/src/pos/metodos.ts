import type { MetodoPago } from '@pos/shared';
import { IconoBillete, IconoBilletera, IconoCelular, IconoPersonas, IconoTarjeta, IconoTransferencia, type Icono } from '../components/iconos';

/** Formas de pago con el nombre que entiende el cajero y su icono en la pantalla de cobro. */
export const METODOS_PAGO: { id: MetodoPago; nombre: string; icono: Icono }[] = [
  { id: 'EFECTIVO', nombre: 'Efectivo', icono: IconoBillete },
  { id: 'TARJETA', nombre: 'Tarjeta', icono: IconoTarjeta },
  { id: 'BILLETERA', nombre: 'Nequi / Daviplata', icono: IconoCelular },
  { id: 'TRANSFERENCIA', nombre: 'Transferencia', icono: IconoTransferencia },
  { id: 'OTRO', nombre: 'Otro', icono: IconoBilletera },
  { id: 'FIADO', nombre: 'Fiado', icono: IconoPersonas },
];

/** "EFECTIVO" → "Efectivo". Si llega algo desconocido se muestra tal cual. */
export function nombreMetodo(id: string): string {
  return METODOS_PAGO.find((m) => m.id === id)?.nombre ?? id;
}

/** Estado de una venta en palabras simples. */
export function nombreEstadoVenta(estado: string): string {
  if (estado === 'ANULADA') return 'Anulada';
  if (estado === 'COMPLETADA' || estado === 'PAGADA') return 'Pagada';
  return estado.charAt(0) + estado.slice(1).toLowerCase();
}
