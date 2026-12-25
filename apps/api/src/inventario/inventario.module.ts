import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, OnModuleInit, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { newId, PERMISOS } from '@pos/shared';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CentralOnly, CurrentUser, JwtUser, RequirePermission, StoreOperation } from '../common/decorators';
import { decimal, decimalNoNegativo, decimalPositivo } from '../common/schemas';
import { ZodPipe } from '../common/zod.pipe';
import { AppConfig } from '../config/app-config';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../sync/outbox.service';
import { SyncStoreService } from '../sync/sync-store.service';
import { buscarProducto, filaCaja, leerArchivo, normalizarFilas, normalizarNombre, type Problema } from '../catalogo/importacion.parser';
import { ParametrosService } from '../parametros/parametros.module';

/**
 * Inventario como libro mayor (ledger): el stock = suma de movimientos.
 * Las tiendas solo agregan movimientos, nunca sobrescriben el stock → no hay conflictos al sincronizar.
 */
@Injectable()
export class InventarioService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly outbox: OutboxService,
    private readonly auditoria: AuditoriaService,
    private readonly parametros: ParametrosService,
    private readonly syncStore: SyncStoreService,
  ) {}

  onModuleInit() {
    if (this.config.isStore) this.syncStore.despuesDelPull = () => this.aplicarAjustesRemotos();
  }

  // ───────── Existencia fijada desde el central (Editar producto) ─────────

  /** Pendiente = no hay auditoría "inventario.conteo" con entidadId = id del ajuste */
  private async ajustesPendientes(where: Prisma.AjusteRemotoWhereInput) {
    const ajustes = await this.prisma.ajusteRemoto.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (!ajustes.length) return [];
    const hechos = await this.prisma.auditoria.findMany({
      where: { accion: 'inventario.conteo', entidadId: { in: ajustes.map((a) => a.id) } },
      select: { entidadId: true },
    });
    const aplicados = new Set(hechos.map((h) => h.entidadId));
    return ajustes.filter((a) => !aplicados.has(a.id));
  }

  /** TIENDA: aplica, en orden, las existencias que el central fijó para esta sucursal (se llama tras cada pull) */
  async aplicarAjustesRemotos() {
    const sucursalId = this.config.sucursalId;
    if (!sucursalId) return;
    const pendientes = await this.ajustesPendientes({ sucursalId });
    for (const a of pendientes) {
      const existe = await this.prisma.producto.findUnique({ where: { id: a.productoId }, select: { id: true } });
      if (!existe) continue; // el producto aún no llegó: se reintenta en el próximo ciclo
      await this.conteo({ sub: a.usuarioId } as JwtUser, [{ productoId: a.productoId, contado: a.contado.toString() }], a.motivo || 'Existencia fijada desde el central', a.id);
    }
  }

  /** CENTRAL: existencia por sucursal de un producto (según lo sincronizado) y el ajuste pendiente, si hay */
  async existenciasProducto(productoId: string) {
    const [sucursales, saldos, pendientes] = await Promise.all([
      this.prisma.sucursal.findMany({ where: { deletedAt: null }, orderBy: { codigo: 'asc' }, select: { id: true, codigo: true, nombre: true } }),
      this.prisma.movimientoInventario.groupBy({ by: ['sucursalId'], where: { productoId }, _sum: { cantidad: true } }),
      this.ajustesPendientes({ productoId }),
    ]);
    const stock = new Map(saldos.map((s) => [s.sucursalId, new Decimal(s._sum.cantidad?.toString() ?? 0)]));
    return sucursales.map((s) => ({
      ...s,
      stock: (stock.get(s.id) ?? new Decimal(0)).toFixed(3),
      pendiente: pendientes.filter((p) => p.sucursalId === s.id).at(-1)?.contado.toFixed(3) ?? null,
    }));
  }

  /** CENTRAL: fija la existencia de un producto en una o varias tiendas (se aplica al sincronizar) */
  async fijarExistencia(user: JwtUser, productoId: string, items: { sucursalId: string; contado: string }[], motivo: string | null) {
    const producto = await this.prisma.producto.findFirst({ where: { id: productoId, deletedAt: null }, select: { id: true, nombre: true } });
    if (!producto) throw new NotFoundException('Producto no encontrado');
    const sucursales = await this.prisma.sucursal.findMany({ where: { id: { in: items.map((i) => i.sucursalId) }, deletedAt: null }, select: { id: true } });
    if (sucursales.length !== new Set(items.map((i) => i.sucursalId)).size) throw new BadRequestException('Sucursal no válida');
    return this.prisma.$transaction(async (tx) => {
      const creados = [];
      for (const it of items) {
        const a = await tx.ajusteRemoto.create({
          data: { id: newId(), sucursalId: it.sucursalId, productoId, contado: new Decimal(it.contado).toFixed(3), motivo: motivo || 'Existencia fijada en Editar producto', usuarioId: user.sub },
        });
        creados.push(a);
      }
      await this.auditoria.registrar(
        { usuarioId: user.sub, accion: 'inventario.fijar_existencia', entidad: 'producto', entidadId: productoId, motivo, detalle: { producto: producto.nombre, items } },
        tx,
      );
      return { ajustes: creados.map((a) => a.id) };
    });
  }

  /**
   * Vista previa de un conteo desde Excel (columnas stock / "UNID CANTIDAD" y stock_cajas / "Numero de caja").
   * No guarda nada: la pantalla confirma y envía los ítems a POST inventario/conteo, que fija la cantidad absoluta.
   */
  async previsualizarConteoExcel(archivo: { originalname: string; buffer: Buffer }) {
    const sucursalId = this.config.sucursalId!;
    const params = await this.parametros.obtener();
    let leido;
    try {
      leido = await leerArchivo(archivo.originalname, archivo.buffer);
    } catch (e: any) {
      throw new BadRequestException(e.message ?? 'No se pudo leer el archivo');
    }
    if (leido.filas.length > 100_000) throw new BadRequestException('Máximo 100.000 filas por archivo');
    const norm = normalizarFilas(leido.encabezados, leido.filas, {
      separadorDecimal: params.regional.separadorDecimal,
      decimales: params.regional.decimales,
      impuestos: params.regional.impuestos,
      sucursales: [],
    });
    const errorGeneral = norm.problemas.find((p) => p.fila === 1 && p.tipo === 'error');
    if (errorGeneral) throw new BadRequestException(errorGeneral.mensaje);

    const productos = await this.prisma.producto.findMany({
      where: { deletedAt: null },
      select: { id: true, sku: true, nombre: true, unidad: true, codigos: { where: { deletedAt: null }, select: { codigo: true } } },
    });
    type P = (typeof productos)[number];
    const idx = { porSku: new Map<string, P>(), porCodigo: new Map<string, P>(), porNombre: new Map<string, P>() };
    for (const p of productos) {
      idx.porSku.set(p.sku.toLowerCase(), p);
      for (const c of p.codigos) idx.porCodigo.set(c.codigo, p);
      if (!idx.porNombre.has(normalizarNombre(p.nombre))) idx.porNombre.set(normalizarNombre(p.nombre), p);
    }
    const saldos = await this.prisma.movimientoInventario.groupBy({ by: ['productoId'], where: { sucursalId }, _sum: { cantidad: true } });
    const sistema = new Map(saldos.map((x) => [x.productoId, new Decimal(x._sum.cantidad?.toString() ?? 0)]));

    // Solo interesan los errores de cantidad o de identificación (precio, impuesto, etc. no afectan el conteo)
    const COLS = new Set(['stock', 'stock_cajas', 'codigo_barras', 'sku', 'nombre']);
    const problemas: Problema[] = norm.problemas.filter((p) => p.tipo === 'error' && COLS.has(p.columna ?? ''));
    const conError = new Set(problemas.map((p) => p.fila));
    const items: { fila: number; productoId: string; sku: string; nombre: string; unidad: string; sistema: string; contado: string; diferencia: string }[] = [];
    const noEncontrados: { fila: number; nombre: string | null; codigos: string[]; caja: boolean }[] = [];
    const vistos = new Map<string, number>();
    let sinCantidad = 0;

    for (const base of norm.filas) {
      if (conError.has(base.fila)) continue;
      const caja = filaCaja(base);
      for (const f of caja ? [base, caja] : [base]) {
        if (f.stock === null) {
          if (!f.esCaja) sinCantidad++;
          continue;
        }
        const p = buscarProducto(f, idx);
        if (!p) {
          noEncontrados.push({ fila: f.fila, nombre: f.nombre, codigos: f.codigos, caja: f.esCaja });
          continue;
        }
        if (vistos.has(p.id)) {
          problemas.push({ fila: f.fila, tipo: 'error', columna: f.esCaja ? 'stock_cajas' : 'stock', mensaje: `"${p.nombre}" ya se contó en la fila ${vistos.get(p.id)}; se ignora esta fila` });
          continue;
        }
        const contado = new Decimal(f.stock);
        if (contado.isNegative()) {
          problemas.push({ fila: f.fila, tipo: 'error', columna: f.esCaja ? 'stock_cajas' : 'stock', mensaje: `La cantidad contada de "${p.nombre}" no puede ser negativa (${f.stock})` });
          continue;
        }
        vistos.set(p.id, f.fila);
        const actual = sistema.get(p.id) ?? new Decimal(0);
        items.push({
          fila: f.fila,
          productoId: p.id,
          sku: p.sku,
          nombre: p.nombre,
          unidad: p.unidad,
          sistema: actual.toFixed(3),
          contado: contado.toFixed(3),
          diferencia: contado.minus(actual).toFixed(3),
        });
      }
    }
    return {
      archivo: archivo.originalname,
      items,
      cambios: items.filter((i) => !new Decimal(i.diferencia).isZero()).length,
      noEncontrados,
      sinCantidad,
      problemas: problemas.sort((a, b) => a.fila - b.fila),
    };
  }

  async stock(sucursalId: string | null, f: { buscar?: string; bajoMinimo?: boolean }) {
    const buscar = f.buscar ? `%${f.buscar}%` : null;
    const filas = await this.prisma.$queryRaw<
      { id: string; sku: string; nombre: string; unidad: string; pesable: boolean; categoriaId: string | null; precio: Prisma.Decimal; stockMinimo: Prisma.Decimal; costo: Prisma.Decimal; unidadesPorCaja: number | null; precioCaja: Prisma.Decimal | null; stock: Prisma.Decimal | null }[]
    >`
      SELECT p.id, p.sku, p.nombre, p.unidad, p.pesable, p."categoriaId", p."stockMinimo", p.costo, p."unidadesPorCaja", p."precioCaja",
             COALESCE((SELECT ps.precio FROM "PrecioSucursal" ps
                       WHERE ps."productoId" = p.id AND ps."sucursalId" = ${sucursalId}::uuid AND ps."deletedAt" IS NULL LIMIT 1), p.precio) AS precio,
             COALESCE(SUM(m.cantidad), 0) AS stock
      FROM "Producto" p
      LEFT JOIN "MovimientoInventario" m
        ON m."productoId" = p.id
       AND (${sucursalId}::uuid IS NULL OR m."sucursalId" = ${sucursalId}::uuid)
      WHERE p."deletedAt" IS NULL AND p.activo = true
        AND (${buscar}::text IS NULL OR p.nombre ILIKE ${buscar} OR p.sku ILIKE ${buscar}
             OR p.plu = ${f.buscar ?? null} OR p."codigoCaja" = ${f.buscar ?? null}
             OR EXISTS (SELECT 1 FROM "ProductoCodigo" c
                        WHERE c."productoId" = p.id AND c."deletedAt" IS NULL AND c.codigo = ${f.buscar ?? null}))
      GROUP BY p.id
      ORDER BY p.nombre
      LIMIT 2000`;
    const r = filas.map((x) => ({
      ...x,
      stock: new Decimal(x.stock?.toString() ?? 0).toFixed(3),
      stockMinimo: x.stockMinimo.toString(),
      costo: x.costo.toString(),
      precio: x.precio.toString(),
      precioCaja: x.precioCaja?.toString() ?? null,
      bajoMinimo: new Decimal(x.stock?.toString() ?? 0).lte(x.stockMinimo.toString()),
    }));
    return f.bajoMinimo ? r.filter((x) => x.bajoMinimo) : r;
  }

  /** Productos con existencia y su dinero invertido (existencia × costo actual), de mayor a menor */
  private filasInversion(sucursalId: string | null) {
    return this.prisma.$queryRaw<
      { id: string; sku: string; nombre: string; unidad: string; categoria: string | null; costo: number; stock: number; precio: number; inversion: number; venta: number; neto: number }[]
    >`
      WITH s AS (
        SELECT "productoId", "sucursalId", SUM(cantidad) AS q
        FROM "MovimientoInventario"
        WHERE ${sucursalId}::uuid IS NULL OR "sucursalId" = ${sucursalId}::uuid
        GROUP BY 1, 2
        HAVING SUM(cantidad) > 0
      )
      SELECT p.id, p.sku, p.nombre, p.unidad, c.nombre AS categoria,
             p.costo::float8 AS costo,
             SUM(s.q)::float8 AS stock,
             MAX(COALESCE(ps.precio, p.precio))::float8 AS precio,
             SUM(s.q * p.costo)::float8 AS inversion,
             SUM(s.q * COALESCE(ps.precio, p.precio))::float8 AS venta,
             SUM(s.q * COALESCE(ps.precio, p.precio) / (1 + p."tasaImpuesto" / 100))::float8 AS neto
      FROM s
      JOIN "Producto" p ON p.id = s."productoId" AND p."deletedAt" IS NULL AND p.activo
      LEFT JOIN "Categoria" c ON c.id = p."categoriaId" AND c."deletedAt" IS NULL
      LEFT JOIN "PrecioSucursal" ps ON ps."productoId" = p.id AND ps."sucursalId" = s."sucursalId" AND ps."deletedAt" IS NULL
      GROUP BY p.id, c.nombre
      ORDER BY inversion DESC, p.nombre`;
  }

  /**
   * Dinero invertido en la mercancía que hay ahora.
   * Las existencias negativas no restan (se vendió más de lo registrado: falta un conteo).
   * La venta y la ganancia posibles solo cuentan productos con costo confiable (> 0 y no mayor que el precio).
   */
  async inversion(sucursalId: string | null) {
    const filas = await this.filasInversion(sucursalId);
    const suma = (l: typeof filas, k: 'inversion' | 'venta' | 'neto') => l.reduce((t, x) => t + x[k], 0);
    const sinCosto = filas.filter((x) => x.costo <= 0);
    const porRevisar = filas.filter((x) => x.costo > x.precio);
    const confiables = filas.filter((x) => x.costo > 0 && x.costo <= x.precio);
    const categorias = new Map<string, { nombre: string; productos: number; inversion: number }>();
    for (const x of filas) {
      const nombre = x.categoria ?? 'Sin categoría';
      const c = categorias.get(nombre) ?? { nombre, productos: 0, inversion: 0 };
      c.productos++;
      c.inversion += x.inversion;
      categorias.set(nombre, c);
    }
    return {
      inversion: suma(filas, 'inversion'),
      productos: filas.length,
      venta: suma(confiables, 'venta'),
      ganancia: suma(confiables, 'neto') - suma(confiables, 'inversion'),
      categorias: [...categorias.values()].sort((a, b) => b.inversion - a.inversion),
      mayores: filas.filter((x) => x.costo > 0).slice(0, 30),
      sinCosto,
      porRevisar,
      inversionPorRevisar: suma(porRevisar, 'inversion'),
    };
  }

  /** Excel de la inversión: una hoja por producto y otra por categoría. Los totales cuadran con la pantalla. */
  async inversionExcel(sucursalId: string | null): Promise<Buffer> {
    const [filas, r, sucursal, params] = await Promise.all([
      this.filasInversion(sucursalId),
      this.inversion(sucursalId),
      sucursalId ? this.prisma.sucursal.findUnique({ where: { id: sucursalId }, select: { nombre: true } }) : null,
      this.parametros.obtener(),
    ]);
    const DINERO = params.regional.decimales ? '"$"#,##0.00' : '"$"#,##0';
    const wb = new ExcelJS.Workbook();
    wb.creator = 'POS';
    wb.created = new Date();
    const hoja = (nombre: string, titulo: string, columnas: { h: string; w: number; fmt?: string }[]) => {
      const ws = wb.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 4 }] });
      ws.getCell('A1').value = titulo;
      ws.getCell('A1').font = { bold: true, size: 14 };
      ws.getCell('A2').value = `${sucursal?.nombre ?? 'Todas las tiendas'} · Generado ${new Date().toLocaleString('es-CO', { timeZone: params.regional.zonaHoraria })}`;
      ws.getCell('A2').font = { color: { argb: 'FF64748B' } };
      const enc = ws.getRow(4);
      columnas.forEach((c, i) => {
        enc.getCell(i + 1).value = c.h;
        ws.getColumn(i + 1).width = c.w;
        if (c.fmt) ws.getColumn(i + 1).numFmt = c.fmt;
      });
      enc.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      enc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
      enc.alignment = { vertical: 'middle', wrapText: true };
      enc.height = 30;
      return ws;
    };
    /** Totales con fórmula (cambian al filtrar) y su resultado ya guardado, para los visores que no calculan */
    const totales = (ws: ExcelJS.Worksheet, n: number, sumas: Record<string, number>) => {
      const fin = 4 + Math.max(n, 1);
      ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: fin, column: ws.columnCount } };
      const f = ws.getRow(fin + 1);
      f.getCell(1).value = 'TOTAL';
      for (const [col, result] of Object.entries(sumas)) f.getCell(col).value = { formula: `SUBTOTAL(9,${col}5:${col}${fin})`, result };
      f.font = { bold: true };
      f.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      return fin + 1;
    };

    const ws1 = hoja('Por producto', 'Inversión en mercancía', [
      { h: 'Producto', w: 40 }, { h: 'Código', w: 16 }, { h: 'Categoría', w: 18 }, { h: 'Unidad', w: 8 }, { h: 'Existencia', w: 11, fmt: '#,##0.###' },
      { h: 'Costo por unidad', w: 13, fmt: DINERO }, { h: 'Precio de venta', w: 13, fmt: DINERO }, { h: 'Invertido', w: 15, fmt: DINERO },
      { h: 'Si vende todo', w: 15, fmt: DINERO }, { h: 'Ganancia posible', w: 15, fmt: DINERO }, { h: 'Estado', w: 26 },
    ]);
    filas.forEach((x, i) => {
      const sinCosto = x.costo <= 0;
      const revisar = x.costo > x.precio;
      const fila = ws1.getRow(5 + i);
      fila.values = [
        x.nombre.trim(), x.sku, x.categoria ?? 'Sin categoría', x.unidad, x.stock, sinCosto ? null : x.costo, x.precio, x.inversion,
        sinCosto || revisar ? null : x.venta, sinCosto || revisar ? null : x.neto - x.inversion,
        sinCosto ? 'Sin costo' : revisar ? 'Costo mayor que el precio' : 'OK',
      ];
      const color = revisar ? 'FFFEF3C7' : sinCosto ? 'FFF1F5F9' : null;
      if (color) for (let c = 1; c <= 11; c++) fila.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    });
    const fin1 = totales(ws1, filas.length, { H: r.inversion, I: r.venta, J: r.ganancia });
    const nota = ws1.getCell(`A${fin1 + 2}`);
    nota.value =
      'Invertido = existencia × costo. Ganancia posible = venta sin impuesto − costo. Amarillo: el costo es mayor que el precio (revíselo); gris: sin costo. Esos productos no se cuentan en la venta ni en la ganancia.';
    nota.font = { italic: true, color: { argb: 'FF64748B' } };

    const ws2 = hoja('Por categoría', 'Inversión por categoría', [
      { h: 'Categoría', w: 26 }, { h: 'Productos', w: 12, fmt: '#,##0' }, { h: 'Invertido', w: 16, fmt: DINERO }, { h: '% del total', w: 12, fmt: '0.0%' },
    ]);
    r.categorias.forEach((c, i) => {
      ws2.getRow(5 + i).values = [c.nombre, c.productos, c.inversion, r.inversion ? c.inversion / r.inversion : 0];
    });
    totales(ws2, r.categorias.length, { B: r.productos, C: r.inversion });

    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Producto exacto por código de barras, SKU o PLU, con su existencia (para escanear al recibir mercancía). */
  async porCodigo(sucursalId: string | null, codigo: string) {
    const c = codigo.trim();
    const p = await this.prisma.producto.findFirst({
      where: { deletedAt: null, activo: true, OR: [{ sku: c }, { plu: c }, { codigoCaja: c }, { codigos: { some: { codigo: c, deletedAt: null } } }] },
    });
    if (!p) throw new NotFoundException(`No existe un producto con el código ${c}`);
    const agg = await this.prisma.movimientoInventario.aggregate({
      where: { productoId: p.id, ...(sucursalId ? { sucursalId } : {}) },
      _sum: { cantidad: true },
    });
    const stock = new Decimal(agg._sum.cantidad?.toString() ?? 0);
    return {
      id: p.id,
      sku: p.sku,
      nombre: p.nombre,
      unidad: p.unidad,
      pesable: p.pesable,
      precio: p.precio.toString(),
      costo: p.costo.toString(),
      stockMinimo: p.stockMinimo.toString(),
      stock: stock.toFixed(3),
      unidadesPorCaja: p.unidadesPorCaja,
      precioCaja: p.precioCaja?.toString() ?? null,
      /** Se leyó el código de la caja completa */
      esCaja: !!p.unidadesPorCaja && p.codigoCaja === c,
      bajoMinimo: stock.lte(p.stockMinimo.toString()),
    };
  }

  /** Historial del producto, del más reciente al más antiguo, con el saldo que quedó tras cada movimiento. */
  async kardex(sucursalId: string | null, productoId: string) {
    const where = { productoId, ...(sucursalId ? { sucursalId } : {}) };
    const [movs, total] = await Promise.all([
      this.prisma.movimientoInventario.findMany({ where, orderBy: { creadoEn: 'desc' }, take: 500 }),
      this.prisma.movimientoInventario.aggregate({ where, _sum: { cantidad: true } }),
    ]);
    let saldo = new Decimal(total._sum.cantidad?.toString() ?? 0);
    return movs.map((m) => {
      const fila = { ...m, saldo: saldo.toFixed(3) };
      saldo = saldo.minus(m.cantidad.toString());
      return fila;
    });
  }

  /**
   * Conteo físico: el usuario dice cuántas unidades hay realmente y el sistema
   * registra la diferencia como AJUSTE (nadie tiene que calcular +/−).
   */
  async conteo(user: JwtUser, items: { productoId: string; contado: string }[], motivo: string | null, referencia?: string) {
    const sucursalId = this.config.sucursalId!;
    const referenciaId = referencia ?? newId();
    return this.prisma.$transaction(async (tx) => {
      const filas = await tx.movimientoInventario.groupBy({
        by: ['productoId'],
        where: { sucursalId, productoId: { in: items.map((i) => i.productoId) } },
        _sum: { cantidad: true },
      });
      const actual = new Map(filas.map((f) => [f.productoId, new Decimal(f._sum.cantidad?.toString() ?? 0)]));
      const resultado = [];
      for (const it of items) {
        const sistema = actual.get(it.productoId) ?? new Decimal(0);
        const contado = new Decimal(it.contado);
        const diferencia = contado.minus(sistema);
        resultado.push({ productoId: it.productoId, sistema: sistema.toFixed(3), contado: contado.toFixed(3), diferencia: diferencia.toFixed(3) });
        if (diferencia.isZero()) continue;
        const mov = await tx.movimientoInventario.create({
          data: {
            id: newId(),
            sucursalId,
            productoId: it.productoId,
            tipo: 'AJUSTE',
            cantidad: diferencia.toFixed(3),
            referenciaId,
            motivo: `${motivo || 'Conteo físico'} · sistema ${sistema.toString()} → contado ${contado.toString()}`,
            usuarioId: user.sub,
          },
        });
        await this.outbox.encolar(tx, 'movimiento_inventario', mov.id, mov);
      }
      await this.auditoria.registrar(
        { sucursalId, usuarioId: user.sub, accion: 'inventario.conteo', entidad: 'movimiento_inventario', entidadId: referenciaId, motivo, detalle: { items: resultado } },
        tx,
      );
      return { referenciaId, items: resultado };
    });
  }

  async registrar(
    user: JwtUser,
    tipo: 'COMPRA' | 'AJUSTE' | 'MERMA',
    items: { productoId: string; cantidad: string; costoUnitario?: string }[],
    motivo: string | null,
    documento?: string | null,
  ) {
    const sucursalId = this.config.sucursalId!;
    const referenciaId = newId();
    return this.prisma.$transaction(async (tx) => {
      const movs = [];
      for (const it of items) {
        let cantidad = new Decimal(it.cantidad);
        if (tipo === 'COMPRA' && cantidad.lte(0)) throw new BadRequestException('Cantidad de compra debe ser positiva');
        if (tipo === 'MERMA') cantidad = cantidad.abs().negated();
        const mov = await tx.movimientoInventario.create({
          data: {
            id: newId(),
            sucursalId,
            productoId: it.productoId,
            tipo,
            cantidad: cantidad.toFixed(3),
            costoUnitario: it.costoUnitario ?? null,
            referenciaId,
            motivo: [motivo, documento].filter(Boolean).join(' · ') || null,
            usuarioId: user.sub,
          },
        });
        await this.outbox.encolar(tx, 'movimiento_inventario', mov.id, mov);
        movs.push(mov);
      }
      await this.auditoria.registrar(
        { sucursalId, usuarioId: user.sub, accion: `inventario.${tipo.toLowerCase()}`, entidad: 'movimiento_inventario', entidadId: referenciaId, motivo, detalle: { documento, items } },
        tx,
      );
      return { referenciaId, movimientos: movs };
    });
  }
}

const compraSchema = z.object({
  documento: z.string().max(100).nullable().optional(),
  proveedor: z.string().max(200).nullable().optional(),
  items: z.array(z.object({ productoId: z.string().uuid(), cantidad: decimalPositivo, costoUnitario: decimalNoNegativo.optional() })).min(1),
});
const ajusteSchema = z.object({
  tipo: z.enum(['AJUSTE', 'MERMA']),
  motivo: z.string().min(3).max(300),
  items: z.array(z.object({ productoId: z.string().uuid(), cantidad: decimal })).min(1),
});
const conteoSchema = z.object({
  motivo: z.string().max(300).nullable().optional(),
  items: z.array(z.object({ productoId: z.string().uuid(), contado: decimalNoNegativo })).min(1),
});

const fijarExistenciaSchema = z.object({
  motivo: z.string().max(300).nullable().optional(),
  items: z.array(z.object({ sucursalId: z.string().uuid(), contado: decimalNoNegativo })).min(1).max(100),
});

@Controller('inventario')
class InventarioController {
  constructor(private readonly svc: InventarioService) {}

  @RequirePermission(PERMISOS.INVENTARIO_VER)
  @Get('stock')
  stock(@CurrentUser() u: JwtUser, @Query('buscar') buscar?: string, @Query('bajoMinimo') bajoMinimo?: string, @Query('sucursalId') sucursalId?: string) {
    return this.svc.stock(u.sucursalId ?? (sucursalId || null), { buscar: buscar || undefined, bajoMinimo: bajoMinimo === 'true' });
  }

  /** Mismo permiso que el informe de margen: muestra costos y ganancia de todo el negocio */
  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Get('inversion')
  inversion(@CurrentUser() u: JwtUser) {
    return this.svc.inversion(u.sucursalId);
  }

  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Get('inversion/excel')
  async inversionExcel(@CurrentUser() u: JwtUser, @Res() res: any) {
    const buf = await this.svc.inversionExcel(u.sucursalId);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="inversion.xlsx"');
    res.send(buf);
  }

  @RequirePermission(PERMISOS.INVENTARIO_VER)
  @Get('producto/:codigo')
  porCodigo(@CurrentUser() u: JwtUser, @Param('codigo') codigo: string) {
    return this.svc.porCodigo(u.sucursalId, codigo);
  }

  @RequirePermission(PERMISOS.INVENTARIO_VER)
  @Get('kardex/:productoId')
  kardex(@CurrentUser() u: JwtUser, @Param('productoId', ParseUUIDPipe) productoId: string) {
    return this.svc.kardex(u.sucursalId, productoId);
  }

  @StoreOperation()
  @RequirePermission(PERMISOS.COMPRA_REGISTRAR)
  @Post('compras')
  compra(@CurrentUser() u: JwtUser, @Body(new ZodPipe(compraSchema)) b: z.infer<typeof compraSchema>) {
    return this.svc.registrar(u, 'COMPRA', b.items, b.proveedor ? `Proveedor: ${b.proveedor}` : null, b.documento);
  }

  @StoreOperation()
  @RequirePermission(PERMISOS.INVENTARIO_AJUSTAR)
  @Post('ajustes')
  ajuste(@CurrentUser() u: JwtUser, @Body(new ZodPipe(ajusteSchema)) b: z.infer<typeof ajusteSchema>) {
    return this.svc.registrar(u, b.tipo, b.items, b.motivo);
  }

  @StoreOperation()
  @RequirePermission(PERMISOS.INVENTARIO_AJUSTAR)
  @Post('conteo/excel')
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } }))
  conteoExcel(@UploadedFile() archivo: any) {
    if (!archivo?.buffer) throw new BadRequestException('Adjunte un archivo .xlsx o .csv');
    return this.svc.previsualizarConteoExcel({ originalname: archivo.originalname, buffer: archivo.buffer });
  }

  @CentralOnly()
  @RequirePermission(PERMISOS.INVENTARIO_VER)
  @Get('existencias/:productoId')
  existencias(@Param('productoId', ParseUUIDPipe) productoId: string) {
    return this.svc.existenciasProducto(productoId);
  }

  /** Editar producto (central): fija la existencia en las tiendas; cada una la aplica al sincronizar */
  @CentralOnly()
  @RequirePermission(PERMISOS.INVENTARIO_AJUSTAR)
  @Post('existencias/:productoId')
  fijarExistencia(
    @CurrentUser() u: JwtUser,
    @Param('productoId', ParseUUIDPipe) productoId: string,
    @Body(new ZodPipe(fijarExistenciaSchema)) b: z.infer<typeof fijarExistenciaSchema>,
  ) {
    return this.svc.fijarExistencia(u, productoId, b.items, b.motivo ?? null);
  }

  @StoreOperation()
  @RequirePermission(PERMISOS.INVENTARIO_AJUSTAR)
  @Post('conteo')
  conteo(@CurrentUser() u: JwtUser, @Body(new ZodPipe(conteoSchema)) b: z.infer<typeof conteoSchema>) {
    return this.svc.conteo(u, b.items, b.motivo ?? null);
  }
}

@Module({
  controllers: [InventarioController],
  providers: [InventarioService],
})
export class InventarioModule {}
