import { describe, expect, it } from 'vitest';
import { convertirPeso, costoPorPeso, unidadCosto, unidadVentaPeso } from './peso';

describe('convertirPeso', () => {
  it('convierte gramos, libras y kilos', () => {
    expect(convertirPeso(500, 'G', 'LB')).toBe(1.102);
    expect(convertirPeso(2, 'LB', 'KG')).toBe(0.907);
    expect(convertirPeso(1, 'KG', 'LB')).toBe(2.205);
    expect(convertirPeso(750, 'G', 'KG')).toBe(0.75);
    expect(convertirPeso(1.5, 'KG', 'KG')).toBe(1.5);
    expect(convertirPeso(1, 'LB', 'G')).toBe(454);
  });
  it('unidad de venta', () => {
    expect(unidadVentaPeso('lb')).toBe('LB');
    expect(unidadVentaPeso('KG')).toBe('KG');
    expect(unidadVentaPeso(undefined)).toBe('KG');
  });
});

describe('costoPorPeso', () => {
  it('divide lo pagado entre los kilos', () => expect(costoPorPeso('100000', '10')).toBe('10000.0000'));
  it('lo dañado sube el costo del resto', () => {
    expect(costoPorPeso(100000, 9.5, 0)).toBe('10526.3158');
    expect(costoPorPeso('100000', '10', '0.5')).toBe('10526.3158');
    expect(costoPorPeso('100000', '10', '')).toBe('10000.0000');
  });
  it('sin datos suficientes no inventa un costo', () => {
    for (const [t, k, d] of [['', '10', ''], ['100000', '', ''], ['100000', '0', ''], ['100000', '10', '10'], ['100000', '10', '12'], ['100000', '10', '-1'], ['.', '10', ''], ['100000', '10', '.']]) expect(costoPorPeso(t, k, d)).toBe('');
  });
  it('nombra la unidad del costo', () => {
    expect(unidadCosto({ pesable: true, unidad: 'KG' })).toBe('un kilo');
    expect(unidadCosto({ pesable: true, unidad: 'LB' })).toBe('una libra');
    expect(unidadCosto({ pesable: false, unidad: 'KG' })).toBe('una unidad');
  });
});
