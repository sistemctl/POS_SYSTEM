import Decimal from 'decimal.js';

/**
 * ¿Se imprime el recibo de una venta?
 * - Sí, si al menos un producto tiene marcado «Imprimir recibo al venderlo».
 * - Sí, si el total PASA del tope (tope 0 = sin tope), aunque ningún producto lo pida.
 */
export function requiereRecibo(total: string | number, productos: { imprimirRecibo: boolean }[], tope: number): boolean {
  if (!productos.length || productos.some((p) => p.imprimirRecibo)) return true;
  return tope > 0 && new Decimal(total).gt(tope);
}
