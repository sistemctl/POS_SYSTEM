import { describe, expect, it } from 'vitest';
import { costoPorCaja, costoPorUnidad, enCajas } from './cajas';
import { calcularVenta } from './pricing';

describe('cajas', () => {
  it('separa cajas y unidades', () => {
    expect(enCajas(77, 36)).toBe('2 cajas y 5 und');
    expect(enCajas('36.000', 36)).toBe('1 caja');
    expect(enCajas(5, 36)).toBe('5 und');
    expect(enCajas(0, 36)).toBe('0 und');
    expect(enCajas(-41, 36)).toBe('-1 caja y 5 und');
  });
  it('el costo de la caja va y vuelve sin perder pesos', () => {
    for (const n of [2, 7, 12, 24, 36, 48, 200]) for (const c of [10924, 30159, 52521, 999]) expect(Math.round(Number(costoPorCaja(costoPorUnidad(c, n), n)))).toBe(c);
  });
  it('la caja tiene su propio precio: no recibe promociones de la unidad', () => {
    const promociones = [{ id: 'x', nombre: '2x1', tipo: 'NXM' as const, productoIds: ['p'], llevar: 2, pagar: 1 }];
    const linea = { productoId: 'p', cantidad: 2, precioUnitario: 11000, tasaImpuesto: 0 };
    expect(calcularVenta([{ ...linea, porCaja: true }], { promociones, decimales: 0 }).total).toBe('22000');
    expect(calcularVenta([linea], { promociones, decimales: 0 }).total).toBe('11000');
  });
});
