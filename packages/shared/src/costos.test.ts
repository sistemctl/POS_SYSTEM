import { describe, expect, it } from 'vitest';
import { estadoCosto } from './costos';

describe('estadoCosto', () => {
  it('detecta el costo de la caja completa guardado como el de una unidad', () => expect(estadoCosto('10794', '350')).toBe('mayor'));
  it('sin costo', () => {
    expect(estadoCosto(0, 1000)).toBe('sin');
    expect(estadoCosto('', 1000)).toBe('sin');
  });
  it('costo demasiado bajo', () => expect(estadoCosto(5166, 80000)).toBe('bajo'));
  it('costos normales, incluso igual al precio', () => {
    expect(estadoCosto(800, 1000)).toBe('ok');
    expect(estadoCosto(1000, 1000)).toBe('ok');
    expect(estadoCosto(200, 1000)).toBe('ok');
  });
});
