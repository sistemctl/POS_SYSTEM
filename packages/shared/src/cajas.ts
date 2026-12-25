/** 77 unidades en cajas de 36 → «2 cajas y 5 und» */
export function enCajas(cantidad: number | string, unidadesPorCaja: number): string {
  const n = Math.round(Number(cantidad) * 1000) / 1000;
  const abs = Math.abs(n);
  const cajas = Math.floor(abs / unidadesPorCaja);
  const sueltas = Math.round((abs - cajas * unidadesPorCaja) * 1000) / 1000;
  const partes = [cajas ? `${cajas} ${cajas === 1 ? 'caja' : 'cajas'}` : '', sueltas || !cajas ? `${sueltas} und` : ''].filter(Boolean);
  return (n < 0 ? '-' : '') + partes.join(' y ');
}

/** Costo de una unidad a partir de lo pagado por la caja (4 decimales, como se guarda) */
export const costoPorUnidad = (costoCaja: number | string, unidadesPorCaja: number): string => (Number(costoCaja) / unidadesPorCaja).toFixed(4);

/** Lo contrario: costo de la caja completa, sin los decimales que deja la división */
export const costoPorCaja = (costoUnidad: number | string, unidadesPorCaja: number): string => String(Math.round(Number(costoUnidad) * unidadesPorCaja * 100) / 100);
