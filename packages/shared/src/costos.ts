/** Un costo por debajo de esta parte del precio casi siempre es un error (p. ej. el de otra unidad) */
export const COSTO_MINIMO_CREIBLE = 0.2;

export type EstadoCosto = 'ok' | 'sin' | 'mayor' | 'bajo';

/** ¿El costo de una unidad es creíble para su precio de venta? */
export function estadoCosto(costo: number | string, precio: number | string): EstadoCosto {
  const c = Number(costo);
  const p = Number(precio);
  if (!(c > 0)) return 'sin';
  if (c > p) return 'mayor';
  return c < p * COSTO_MINIMO_CREIBLE ? 'bajo' : 'ok';
}
