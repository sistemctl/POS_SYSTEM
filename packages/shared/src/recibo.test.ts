import { describe, expect, it } from 'vitest';
import { requiereRecibo } from './recibo';

const si = { imprimirRecibo: true };
const no = { imprimirRecibo: false };

describe('requiereRecibo', () => {
  it('no imprime si ningún producto lo pide y no pasa del tope', () => {
    expect(requiereRecibo('200.00', [no], 10000)).toBe(false);
    expect(requiereRecibo('200.00', [no, no], 10000)).toBe(false);
  });
  it('imprime si al menos un producto lo pide', () => {
    expect(requiereRecibo('200.00', [no, si], 10000)).toBe(true);
  });
  it('imprime solo cuando PASA del tope', () => {
    expect(requiereRecibo('10000.00', [no], 10000)).toBe(false);
    expect(requiereRecibo('10001.00', [no], 10000)).toBe(true);
  });
  it('tope 0 = sin tope', () => {
    expect(requiereRecibo('500000', [no], 0)).toBe(false);
  });
  it('sin productos conocidos imprime (lo seguro)', () => {
    expect(requiereRecibo('200', [], 10000)).toBe(true);
  });
});
