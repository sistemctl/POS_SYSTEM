/** Unidades de peso que el cajero puede escribir; los productos pesables se venden por KG o LB. */
export type UnidadPeso = 'KG' | 'LB' | 'G';
export const KG_POR_LIBRA = 0.45359237;

const enKg: Record<UnidadPeso, number> = { KG: 1, LB: KG_POR_LIBRA, G: 0.001 };

/** Unidad de venta de un producto pesable (todo lo que no sea LB se trata como KG). */
export function unidadVentaPeso(unidad: string | null | undefined): 'KG' | 'LB' {
  return String(unidad ?? '').toUpperCase() === 'LB' ? 'LB' : 'KG';
}

/** Convierte un peso entre unidades, redondeado a 3 decimales (gramos se redondean a entero). */
export function convertirPeso(valor: number, de: UnidadPeso, a: UnidadPeso): number {
  if (!Number.isFinite(valor)) return 0;
  const r = (valor * enKg[de]) / enKg[a];
  return a === 'G' ? Math.round(r) : Math.round(r * 1000) / 1000;
}

/**
 * Costo de un kilo (o libra) a partir de lo pagado por el bulto. Lo dañado no se vende, así que encarece el resto.
 * `peso` y `danado` van en la unidad de venta. Devuelve '' si con esos datos no se puede calcular.
 */
export function costoPorPeso(pagado: number | string, peso: number | string, danado: number | string = 0): string {
  const util = Number(peso) - Number(danado);
  return Number(pagado) > 0 && Number(danado) >= 0 && util > 0 ? (Number(pagado) / util).toFixed(4) : '';
}

/** Cómo se nombra aquello a lo que se refiere el costo: «un kilo», «una libra» o «una unidad» */
export function unidadCosto(p: { pesable?: boolean; unidad?: string | null }): string {
  if (!p.pesable) return 'una unidad';
  return unidadVentaPeso(p.unidad) === 'LB' ? 'una libra' : 'un kilo';
}
