import ExcelJS from 'exceljs';
import { PRESETS_PAIS } from '@pos/shared';
import { buscarProducto, decodificarTexto, filaCaja, leerArchivo, normalizarFilas, normalizarNombre, parsearCsv } from './importacion.parser';

const ctxCO = {
  separadorDecimal: ',' as const,
  decimales: 0 as const,
  impuestos: PRESETS_PAIS.CO.impuestos,
  sucursales: ['S01', 'S02'],
};

describe('parsearCsv', () => {
  it('detecta ; y respeta comillas', () => {
    const t = parsearCsv('codigo;nombre;precio\r\n770;"Arroz; 500 g";"3.500"\r\n771;"Dice ""hola""";1200\r\n');
    expect(t).toEqual([
      ['codigo', 'nombre', 'precio'],
      ['770', 'Arroz; 500 g', '3.500'],
      ['771', 'Dice "hola"', '1200'],
    ]);
  });
  it('detecta , como separador', () => {
    expect(parsearCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('lee CSV de Excel en Windows-1252 (acentos)', () => {
    const buf = Buffer.from([0x50, 0x61, 0xf1, 0x61, 0x6c]); // "Pañal" en cp1252
    expect(decodificarTexto(buf)).toBe('Pañal');
  });
});

describe('normalizarFilas', () => {
  const enc = ['Código de barras', 'Descripción', 'Categoria', 'Precio venta', 'IVA', 'Pesable', 'precio_S02'];

  it('acepta sinónimos, números locales e impuestos por tasa', () => {
    const r = normalizarFilas(enc, [['7702001000017|7702001000024', 'Gaseosa', 'Bebidas', '3.500', '19%', 'no', '3.800']], ctxCO);
    expect(r.problemas.filter((p) => p.tipo === 'error')).toEqual([]);
    expect(r.filas[0]).toMatchObject({
      codigos: ['7702001000017', '7702001000024'],
      nombre: 'Gaseosa',
      categoria: 'Bebidas',
      precio: '3500.00',
      impuestoCodigo: 'IVA19',
      tasaImpuesto: '19.00',
      pesable: false,
      preciosSucursal: { S02: '3800.00' },
    });
  });

  it('marca errores por fila sin detener el resto', () => {
    const r = normalizarFilas(
      enc,
      [
        ['111', 'Bueno', '', '1000', 'IVA5', '', ''],
        ['222', 'Precio malo', '', 'abc', '', '', ''],
        ['333', 'Impuesto raro', '', '1000', '7', '', ''],
        ['', 'Sin código', '', '1000', '', '', ''],
        ['111', 'Duplicado', '', '1000', '', '', ''],
      ],
      ctxCO,
    );
    const errores = r.problemas.filter((p) => p.tipo === 'error');
    expect(errores.map((e) => e.fila)).toEqual(expect.arrayContaining([3, 4, 6]));
    // Sin código pero con nombre: no es error, recibirá un código interno
    expect(errores.some((e) => e.fila === 5)).toBe(false);
    expect(r.filas.find((f) => f.fila === 5)).toMatchObject({ skuAuto: true, sku: null, codigos: [] });
    expect(errores.find((e) => e.fila === 6)?.mensaje).toMatch(/repetido/);
    expect(r.filas.find((f) => f.fila === 2)?.precio).toBe('1000.00');
  });

  it('avisa de dígito verificador EAN inválido y notación científica', () => {
    const r = normalizarFilas(['codigo_barras', 'nombre', 'precio'], [['7702001000018', 'X', '1'], ['7.70201E+12', 'Y', '1']], ctxCO);
    expect(r.problemas.find((p) => p.fila === 2)?.tipo).toBe('aviso');
    expect(r.problemas.find((p) => p.fila === 3)?.tipo).toBe('error');
  });

  it('exige una columna de identificación', () => {
    const r = normalizarFilas(['precio', 'costo'], [['1', '1']], ctxCO);
    expect(r.problemas[0].mensaje).toMatch(/codigo_barras/);
  });

  it('redondea precios con decimales cuando la moneda no usa decimales', () => {
    const r = normalizarFilas(['sku', 'precio'], [['A', '1250,6']], ctxCO);
    expect(r.filas[0].precio).toBe('1251.00');
    expect(r.problemas[0].tipo).toBe('aviso');
  });

  it('acepta stock negativo del catálogo exportado sin marcar error (se reimporta tal cual)', () => {
    const r = normalizarFilas(['codigo_barras', 'nombre', 'precio', 'stock'], [['7702006203746', 'GEL EGO 25ML', 1300, -4]], ctxCO);
    expect(r.problemas.filter((p) => p.tipo === 'error')).toEqual([]);
    expect(r.filas[0]).toMatchObject({ stock: '-4.000' });
  });

  describe('formato de inventario de tienda (NOMBRE PRODUCTO, UNID CANTIDAD, VALOR CAJA…)', () => {
    const encTienda = ['NOMBRE PRODUCTO', 'UNID CANTIDAD ', 'PRECIO', 'CODIGO', 'Numero de caja ', 'VALOR CAJA'];
    const r = normalizarFilas(
      encTienda,
      [
        ['GEL EGO 25ML', 45, 1300, 7702006203746, null, null],
        ['Don sabor caja x 50 sobre', 600, 100, 7709995000950, 12, 5000],
        ['Panela el triunfo 250gramo', 40, 2600, null, null, null],
        ['Platos # 23', null, null, 7808304268101, 10, 6500],
        ['Salsita color', null, null, null, 5, 2500],
        ['panela  el Triunfo 250gramo', 3, 2600, null, null, null],
      ],
      ctxCO,
    );

    it('reconoce todas las columnas', () => {
      expect(r.columnasIgnoradas).toEqual([]);
      expect(r.filas[0]).toMatchObject({ nombre: 'GEL EGO 25ML', codigos: ['7702006203746'], precio: '1300.00', stock: '45.000', skuAuto: false });
      expect(r.filas[1]).toMatchObject({ precioCaja: '5000.00', stockCajas: '12.000' });
    });

    it('crea la fila del producto caja', () => {
      expect(filaCaja(r.filas[0])).toBeNull();
      expect(filaCaja(r.filas[1])).toMatchObject({
        sku: '7709995000950-CJA', codigos: [], nombre: 'Don sabor caja x 50 sobre (caja)', precio: '5000.00', unidad: 'CJA', stock: '12.000', esCaja: true, skuAuto: false,
      });
      // Sin código: la caja también se identifica por nombre
      expect(filaCaja(r.filas[4])).toMatchObject({ sku: null, skuAuto: true, nombre: 'Salsita color (caja)', precio: '2500.00' });
    });

    it('filas sin código: aviso, y error si el nombre se repite', () => {
      const p3 = r.problemas.filter((p) => p.fila === 4);
      expect(p3.map((p) => p.tipo).sort()).toEqual(['aviso', 'error']);
expect(r.problemas.some((p) => p.fila === 2 && p.tipo === 'error')).toBe(false);
      expect(r.problemas.find((p) => p.fila === 7 && p.tipo === 'error')?.mensaje).toMatch(/mismo nombre que la fila 4/);
    });

    it('busca por SKU, código y, solo sin código, por nombre', () => {
      const a = { id: 'a' };
      const b = { id: 'b' };
      const idx = { porSku: new Map([['p00001', a]]), porCodigo: new Map([['7702006203746', b]]), porNombre: new Map([[normalizarNombre('Panela el Triunfo 250gramo'), a]]) };
      expect(buscarProducto(r.filas[0], idx)).toBe(b);
      expect(buscarProducto(r.filas[2], idx)).toBe(a);
      expect(buscarProducto({ sku: null, codigos: ['999'], nombre: 'Panela el triunfo 250gramo', skuAuto: false }, idx)).toBeUndefined();
    });
  });

  describe('formato con cant_unidades y vr_caja', () => {
    const encCant = ['codigo_barras', 'sku', 'nombre', 'precio', 'costo', 'impuesto', 'unidad', 'pesable', 'activo', 'marca', 'cant_unidades', 'vr_total', 'vr_caja'];
    const r = normalizarFilas(
      encCant,
      [
        ['7808304268231', null, 'FKH (C1) KANGUPOR', 350, 229, null, 'UND', 'NO', 'SI', 'KANGUPOR', 400, 109000, null],
        ['7608354930330', null, 'PLATO KANGUPOR 18 CM X 20 FK-P180', 0, 143, null, 'UND', 'NO', 'SI', 'KANGUPOR', 200, 34000, 4500],
      ],
      ctxCO,
    );

    it('cant_unidades es la existencia y vr_caja el precio de la caja', () => {
      expect(r.columnasIgnoradas.sort()).toEqual(['marca', 'vr_total']);
      expect(r.filas[0]).toMatchObject({ stock: '400.000', precioCaja: null, precio: '350.00' });
      expect(r.filas[1]).toMatchObject({ stock: '200.000', precioCaja: '4500.00', precio: '0.00' });
      expect(filaCaja(r.filas[0])).toBeNull();
      expect(filaCaja(r.filas[1])).toMatchObject({ sku: '7608354930330-CJA', precio: '4500.00', stock: null, esCaja: true });
    });
  });
});

describe('leerArchivo xlsx', () => {
  it('lee la primera hoja con números, textos y fórmulas', async () => {
    const wb = new ExcelJS.Workbook();
    const h = wb.addWorksheet('Hoja1');
    h.addRow(['codigo_barras', 'nombre', 'precio']);
    h.addRow([7702001000017, 'Leche', 4200]);
    h.addRow(['0012345678905', 'Importado', { formula: '1000*2', result: 2000 }]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await leerArchivo('productos.xlsx', buf);
    expect(r.encabezados).toEqual(['codigo_barras', 'nombre', 'precio']);
    const n = normalizarFilas(r.encabezados, r.filas, ctxCO);
    expect(n.filas.map((f) => [f.codigos[0], f.precio])).toEqual([
      ['7702001000017', '4200.00'],
      ['0012345678905', '2000.00'],
    ]);
  });

  it('rechaza .xls antiguo', async () => {
    await expect(leerArchivo('viejo.xls', Buffer.from('x'))).rejects.toThrow(/xlsx/);
  });
});
