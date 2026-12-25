import { estadoCosto, unidadCosto } from '@pos/shared';
import { dinero } from './config';

/** Pide confirmar los costos que no son creíbles para su precio. Sin costo no molesta: es opcional. */
export function confirmarCostos(items: { nombre: string; costo: string | number; precio?: string | number; pesable?: boolean; unidad?: string | null }[]): boolean {
  const raros = items.filter((i) => Number(i.precio) > 0 && ['mayor', 'bajo'].includes(estadoCosto(i.costo, i.precio!)));
  if (!raros.length) return true;
  const lista = raros
    .slice(0, 5)
    .map((i) => `• ${i.nombre.trim()}: costo ${dinero(i.costo)}, precio ${dinero(i.precio!)}`)
    .join('\n');
  const debe = [...new Set(raros.map(unidadCosto))].join(' o ');
  const no = raros.every((i) => i.pesable) ? 'del bulto completo' : raros.some((i) => i.pesable) ? 'de la caja o el bulto completo' : 'de la caja completa';
  return confirm(
    `Revise el costo antes de guardar:\n\n${lista}${raros.length > 5 ? `\n… y ${raros.length - 5} más` : ''}\n\nEl costo debe ser el de ${debe.toUpperCase()}, no el ${no}. ¿Está bien así?`,
  );
}
