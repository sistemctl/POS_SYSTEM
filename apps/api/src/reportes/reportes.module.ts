import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, Post, Query, Res } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { PERMISOS } from '@pos/shared';
import { CurrentUser, JwtUser, RequirePermission } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const margenExcelSchema = z.object({
  desde: z.string().optional(),
  hasta: z.string().optional(),
  sucursalId: z.string().uuid().nullable().optional().or(z.literal('')),
  /** Productos visibles en pantalla, en su orden; vacío/ausente = todos */
  ids: z.array(z.string().uuid()).max(20000).optional(),
});

interface Rango {
  sucursalId: string | null;
  desde: Date;
  hasta: Date;
}

/** Cómo se agrupa el detalle del margen: por mes (AAAA-MM) o por día (AAAA-MM-DD) */
type Agrupar = 'mes' | 'dia';

/** "2026-12" → "Diciembre de 2026"; "2026-12-23" → "Mié 23/12/2026" */
function periodoTexto(p: string) {
  const [y, m, d] = p.split('-').map(Number);
  const t = d
    ? new Date(y, m - 1, d).toLocaleDateString('es-CO', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(',', '').replace('.', '')
    : new Date(y, m - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Zona horaria del servidor (p. ej. America/Bogota), la misma con la que se interpretan los filtros desde/hasta */
const ZONA_LOCAL = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/**
 * Las fechas se guardan en UTC sin zona. Sin esta conversión, PostgreSQL compara usando la zona horaria
 * de su propia configuración y el día del informe empieza a otra hora.
 */
const utc = (d: Date) => Prisma.sql`(${d}::timestamptz AT TIME ZONE 'UTC')`;

/** Convierte Decimal/BigInt de consultas SQL a tipos serializables */
function limpiar<T extends Record<string, any>>(filas: T[]) {
  return filas.map((f) =>
    Object.fromEntries(
      Object.entries(f).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v?.constructor?.name === 'Decimal' ? v.toString() : v]),
    ),
  );
}

@Injectable()
class ReportesService {
  constructor(private readonly prisma: PrismaService) {}

  async ventasDiarias({ sucursalId, desde, hasta }: Rango) {
    // v.fecha se guarda en UTC (timestamp sin zona): se pasa a la hora local del servidor antes de agrupar por día,
    // si no, las ventas de la noche (desde las 19:00 en UTC-5) aparecen como del día siguiente.
    return limpiar(await this.prisma.$queryRaw<any[]>`
      SELECT to_char(date_trunc('day', (v.fecha AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA_LOCAL}), 'YYYY-MM-DD') AS dia,
             COUNT(*) AS tickets,
             SUM(v.total) AS total,
             SUM(v.descuento) AS descuento,
             SUM(v.impuesto) AS impuesto,
             ROUND(AVG(v.total), 2) AS "ticketPromedio"
      FROM "Venta" v
      WHERE v.estado = 'COMPLETADA' AND v.fecha BETWEEN ${utc(desde)} AND ${utc(hasta)}
        AND (${sucursalId}::uuid IS NULL OR v."sucursalId" = ${sucursalId}::uuid)
      GROUP BY 1 ORDER BY 1`);
  }

  async porCajero({ sucursalId, desde, hasta }: Rango) {
    return limpiar(await this.prisma.$queryRaw<any[]>`
      SELECT u.nombre AS cajero, COUNT(*) AS tickets, SUM(v.total) AS total,
             SUM(CASE WHEN v.estado = 'ANULADA' THEN 1 ELSE 0 END) AS anuladas
      FROM "Venta" v JOIN "Usuario" u ON u.id = v."usuarioId"
      WHERE v.fecha BETWEEN ${utc(desde)} AND ${utc(hasta)}
        AND (${sucursalId}::uuid IS NULL OR v."sucursalId" = ${sucursalId}::uuid)
      GROUP BY u.nombre ORDER BY total DESC`);
  }

  async porCaja({ sucursalId, desde, hasta }: Rango) {
    return limpiar(await this.prisma.$queryRaw<any[]>`
      SELECT s.nombre AS sucursal, c.nombre AS caja, COUNT(*) AS tickets, SUM(v.total) AS total
      FROM "Venta" v JOIN "Caja" c ON c.id = v."cajaId" JOIN "Sucursal" s ON s.id = v."sucursalId"
      WHERE v.estado = 'COMPLETADA' AND v.fecha BETWEEN ${utc(desde)} AND ${utc(hasta)}
        AND (${sucursalId}::uuid IS NULL OR v."sucursalId" = ${sucursalId}::uuid)
      GROUP BY s.nombre, c.nombre ORDER BY s.nombre, c.nombre`);
  }

  /** Ventas por producto con margen (precio sin impuesto - costo). Con el nombre actual: si se renombró, sale una sola vez. */
  async porProducto({ sucursalId, desde, hasta }: Rango) {
    return limpiar(await this.prisma.$queryRaw<any[]>`
      SELECT d."productoId", COALESCE(MAX(p.nombre), MAX(d.descripcion)) AS producto, d.unidad,
             SUM(d.cantidad * d.factor) AS cantidad,
             SUM(d.total) AS total,
             SUM(d."baseImponible") AS "ventaNeta",
             SUM(d."costoUnitario" * d.cantidad) AS costo,
             SUM(d."baseImponible") - SUM(d."costoUnitario" * d.cantidad) AS margen,
             CASE WHEN SUM(d."baseImponible") > 0
                  THEN ROUND((SUM(d."baseImponible") - SUM(d."costoUnitario" * d.cantidad)) / SUM(d."baseImponible") * 100, 2)
                  ELSE 0 END AS "margenPorcentaje"
      FROM "VentaDetalle" d JOIN "Venta" v ON v.id = d."ventaId"
      LEFT JOIN "Producto" p ON p.id = d."productoId"
      WHERE v.estado = 'COMPLETADA' AND v.fecha BETWEEN ${utc(desde)} AND ${utc(hasta)}
        AND (${sucursalId}::uuid IS NULL OR v."sucursalId" = ${sucursalId}::uuid)
      GROUP BY d."productoId", d.unidad
      ORDER BY total DESC
      LIMIT 500`);
  }

  /**
   * Margen por producto, agrupado por mes o por día. La ganancia se calcula solo con las líneas que tienen
   * costo (costoUnitario > 0): las que no lo tienen se informan aparte para no inflar el margen.
   */
  async margen({ sucursalId, desde, hasta }: Rango, agrupar: Agrupar = 'mes') {
    const trunc = agrupar === 'dia' ? 'day' : 'month';
    const formato = agrupar === 'dia' ? 'YYYY-MM-DD' : 'YYYY-MM';
    const filas = await this.prisma.$queryRaw<any[]>`
      SELECT d."productoId" AS id,
             MAX(d.descripcion) AS producto,
             to_char(date_trunc(${trunc}, (v.fecha AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA_LOCAL}), ${formato}) AS periodo,
             SUM(d.cantidad * d.factor) AS cantidad,
             SUM(CASE WHEN d."costoUnitario" > 0 THEN d.cantidad * d.factor ELSE 0 END) AS "cantidadConCosto",
             SUM(d."baseImponible") AS venta,
             SUM(CASE WHEN d."costoUnitario" > 0 THEN d."baseImponible" ELSE 0 END) AS "ventaConCosto",
             SUM(d."costoUnitario" * d.cantidad) AS costo
      FROM "VentaDetalle" d JOIN "Venta" v ON v.id = d."ventaId"
      WHERE v.estado = 'COMPLETADA' AND v.fecha BETWEEN ${utc(desde)} AND ${utc(hasta)}
        AND (${sucursalId}::uuid IS NULL OR v."sucursalId" = ${sucursalId}::uuid)
      GROUP BY d."productoId", periodo
      ORDER BY periodo`;

    const ids = [...new Set(filas.map((f) => f.id as string))];
    const catalogo = ids.length
      ? await this.prisma.producto.findMany({
          where: { id: { in: ids } },
          select: { id: true, sku: true, nombre: true, unidad: true, precio: true, costo: true, categoria: { select: { id: true, nombre: true } } },
        })
      : [];
    const porId = new Map(catalogo.map((p) => [p.id, p]));

    const n = (v: unknown) => Number(v ?? 0);
    const calc = (x: { venta: number; ventaConCosto: number; costo: number }) => {
      const ganancia = x.ventaConCosto - x.costo;
      return {
        ganancia,
        /** % sobre la venta: de cada $100 vendidos, cuánto queda */
        margen: x.ventaConCosto > 0 ? (ganancia / x.ventaConCosto) * 100 : null,
        /** % sobre el costo: cuánto se le subió al precio de compra */
        recargo: x.costo > 0 ? (ganancia / x.costo) * 100 : null,
      };
    };

    const productos = new Map<string, any>();
    for (const f of filas) {
      const p = porId.get(f.id);
      let prod = productos.get(f.id);
      if (!prod) {
        prod = {
          id: f.id,
          producto: p?.nombre ?? f.producto,
          sku: p?.sku ?? '',
          unidad: p?.unidad ?? 'UND',
          categoriaId: p?.categoria?.id ?? null,
          categoria: p?.categoria?.nombre ?? 'Sin categoría',
          precioActual: n(p?.precio),
          costoActual: n(p?.costo),
          cantidad: 0,
          cantidadConCosto: 0,
          venta: 0,
          ventaConCosto: 0,
          costo: 0,
          periodos: [] as any[],
        };
        productos.set(f.id, prod);
      }
      const m = { periodo: f.periodo as string, cantidad: n(f.cantidad), cantidadConCosto: n(f.cantidadConCosto), venta: n(f.venta), ventaConCosto: n(f.ventaConCosto), costo: n(f.costo) };
      prod.periodos.push({ ...m, ...calc(m) });
      prod.cantidad += m.cantidad;
      prod.cantidadConCosto += m.cantidadConCosto;
      prod.venta += m.venta;
      prod.ventaConCosto += m.ventaConCosto;
      prod.costo += m.costo;
    }

    const lista = [...productos.values()].map((p) => ({
      ...p,
      ...calc(p),
      ventaSinCosto: p.venta - p.ventaConCosto,
      /** Precio de venta y costo promedio por unidad en el periodo */
      precioPromedio: p.cantidad ? p.venta / p.cantidad : 0,
      costoPromedio: p.cantidadConCosto ? p.costo / p.cantidadConCosto : null,
    }));

    const periodos = [...new Set(filas.map((f) => f.periodo as string))].sort();
    const categorias = [...new Map(lista.map((p) => [p.categoriaId ?? '', p.categoria])).entries()]
      .map(([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return { agrupar, periodos, categorias, productos: lista };
  }

  /**
   * Excel del margen. `ids` trae los productos visibles en pantalla, en el mismo orden (filtros y orden
   * del usuario); sin `ids` van todos, ordenados por ganancia.
   */
  async margenExcel(rango: Rango, agrupar: Agrupar, ids: string[] | undefined, periodo: string): Promise<Buffer> {
    const r = await this.margen(rango, agrupar);
    const porDia = agrupar === 'dia';
    /** En días, una fecha real de Excel (se ordena y filtra como fecha); en meses, el nombre del mes */
    const celdaPeriodo = (p: string) => {
      if (!porDia) return periodoTexto(p);
      const [y, m, d] = p.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d));
    };
    let productos = r.productos;
    if (ids) {
      const porId = new Map(productos.map((p) => [p.id, p]));
      productos = ids.map((id) => porId.get(id)).filter(Boolean) as typeof productos;
    } else productos = [...productos].sort((a, b) => b.ganancia - a.ganancia);

    const sucursal = rango.sucursalId
      ? ((await this.prisma.sucursal.findUnique({ where: { id: rango.sucursalId }, select: { nombre: true } }))?.nombre ?? '')
      : 'Todas las sucursales';
    const DINERO = '"$"#,##0;[Red]-"$"#,##0';
    const PCT = '0.0%;[Red]-0.0%';
    const CANT = '#,##0.###';
    const pct = (v: number | null) => (v == null ? null : v / 100);
    const sinCosto = (costo: number) => costo === 0;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'POS';
    wb.created = new Date();

    /** Hoja con título, encabezado con filtro, panel fijo y anchos */
    const hoja = (nombre: string, titulo: string, columnas: { h: string; w: number; fmt?: string }[]) => {
      const ws = wb.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 4 }] });
      ws.getCell('A1').value = titulo;
      ws.getCell('A1').font = { bold: true, size: 14 };
      ws.getCell('A2').value = `${periodo} · ${sucursal} · Generado ${new Date().toLocaleString('es-CO')}`;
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
      ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: columnas.length } };
      return ws;
    };
    /** Fila de totales con fórmulas SUM sobre las columnas indicadas */
    const totales = (ws: ExcelJS.Worksheet, desde: number, hasta: number, sumar: number[], extra: (fila: number) => void) => {
      const f = ws.getRow(hasta + 1);
      f.getCell(1).value = 'TOTAL';
      for (const c of sumar) {
        const l = ws.getColumn(c).letter;
        f.getCell(c).value = { formula: `SUBTOTAL(9,${l}${desde}:${l}${hasta})` };
      }
      extra(hasta + 1);
      f.font = { bold: true };
      f.border = { top: { style: 'medium' } };
      f.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    };
    const marcar = (fila: ExcelJS.Row, margen: number | null, costo: number) => {
      const color = sinCosto(costo) ? 'FFF1F5F9' : margen != null && margen < 0 ? 'FFFEE2E2' : margen != null && margen < 15 ? 'FFFEF3C7' : null;
      if (color) fila.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } }));
    };

    // ── Hoja 1: por producto ──
    const ws1 = hoja('Por producto', 'Margen de ganancia por producto', [
      { h: 'Producto', w: 38 }, { h: 'SKU', w: 12 }, { h: 'Categoría', w: 18 }, { h: 'Unidad', w: 8 },
      { h: 'Cantidad', w: 11, fmt: CANT }, { h: 'Precio venta (prom.)', w: 14, fmt: DINERO }, { h: 'Precio costo (prom.)', w: 14, fmt: DINERO },
      { h: 'Gana por unidad', w: 13, fmt: DINERO }, { h: 'Venta total', w: 14, fmt: DINERO }, { h: 'Costo total', w: 14, fmt: DINERO },
      { h: 'Ganancia', w: 14, fmt: DINERO }, { h: 'Margen (sobre venta)', w: 12, fmt: PCT }, { h: 'Recargo (sobre costo)', w: 12, fmt: PCT },
      { h: 'Venta sin costo', w: 14, fmt: DINERO }, { h: 'Precio actual', w: 13, fmt: DINERO }, { h: 'Costo actual', w: 13, fmt: DINERO }, { h: 'Estado', w: 14 },
    ]);
    productos.forEach((p, i) => {
      const fila = ws1.getRow(5 + i);
      const estado = p.costoPromedio == null ? 'Sin costo' : p.margen != null && p.margen < 0 ? 'Pérdida' : p.margen != null && p.margen < 15 ? 'Margen bajo' : p.ventaSinCosto > 0 ? 'Parte sin costo' : 'OK';
      fila.values = [
        p.producto, p.sku, p.categoria, p.unidad, p.cantidad, p.precioPromedio, p.costoPromedio,
        p.costoPromedio == null ? null : p.precioPromedio - p.costoPromedio, p.venta, p.costo,
        p.costoPromedio == null ? null : p.ganancia, pct(p.margen), pct(p.recargo), p.ventaSinCosto,
        p.precioActual, p.costoActual || null, estado,
      ];
      marcar(fila, p.margen, p.costo);
    });
    const fin1 = 4 + Math.max(productos.length, 1);
    totales(ws1, 5, fin1, [9, 10, 11, 14], (f) => {
      // Margen y recargo del total: solo con la venta que tiene costo (venta − venta sin costo)
      ws1.getCell(f, 12).value = { formula: `IFERROR(K${f}/(I${f}-N${f}),"")` };
      ws1.getCell(f, 13).value = { formula: `IFERROR(K${f}/J${f},"")` };
    });

    // ── Hoja 2: por producto y mes / día ──
    const unidadPeriodo = porDia ? 'día' : 'mes';
    const FECHA = porDia ? 'ddd dd/mm/yyyy' : undefined;
    const ws2 = hoja(`Por producto y ${unidadPeriodo}`, `Margen por producto y ${unidadPeriodo}`, [
      { h: 'Producto', w: 38 }, { h: 'SKU', w: 12 }, { h: 'Categoría', w: 18 }, { h: porDia ? 'Día' : 'Mes', w: 16, fmt: FECHA },
      { h: 'Cantidad', w: 11, fmt: CANT }, { h: 'Precio venta (prom.)', w: 14, fmt: DINERO }, { h: 'Precio costo (prom.)', w: 14, fmt: DINERO },
      { h: 'Venta', w: 14, fmt: DINERO }, { h: 'Costo', w: 14, fmt: DINERO }, { h: 'Ganancia', w: 14, fmt: DINERO },
      { h: 'Margen (sobre venta)', w: 12, fmt: PCT }, { h: 'Recargo (sobre costo)', w: 12, fmt: PCT },
    ]);
    let f2 = 5;
    for (const p of productos)
      for (const m of p.periodos) {
        const fila = ws2.getRow(f2++);
        fila.values = [
          p.producto, p.sku, p.categoria, celdaPeriodo(m.periodo), m.cantidad, m.cantidad ? m.venta / m.cantidad : 0,
          m.cantidadConCosto ? m.costo / m.cantidadConCosto : null, m.venta, m.costo, sinCosto(m.costo) ? null : m.ganancia, pct(m.margen), pct(m.recargo),
        ];
        marcar(fila, m.margen, m.costo);
      }
    totales(ws2, 5, Math.max(f2 - 1, 5), [8, 9, 10], () => undefined);

    // ── Hoja 3: resumen por mes / día (de los productos exportados) ──
    const ws3 = hoja(`Resumen por ${unidadPeriodo}`, `Ganancia por ${unidadPeriodo}`, [
      { h: porDia ? 'Día' : 'Mes', w: 18, fmt: FECHA }, { h: 'Venta', w: 15, fmt: DINERO }, { h: 'Venta con costo', w: 15, fmt: DINERO }, { h: 'Costo', w: 15, fmt: DINERO },
      { h: 'Ganancia', w: 15, fmt: DINERO }, { h: 'Margen (sobre venta)', w: 12, fmt: PCT }, { h: 'Recargo (sobre costo)', w: 12, fmt: PCT },
    ]);
    r.periodos.forEach((per, i) => {
      const a = { venta: 0, ventaConCosto: 0, costo: 0 };
      for (const p of productos)
        for (const m of p.periodos)
          if (m.periodo === per) {
            a.venta += m.venta;
            a.ventaConCosto += m.ventaConCosto;
            a.costo += m.costo;
          }
      const g = a.ventaConCosto - a.costo;
      ws3.getRow(5 + i).values = [celdaPeriodo(per), a.venta, a.ventaConCosto, a.costo, g, a.ventaConCosto ? g / a.ventaConCosto : null, a.costo ? g / a.costo : null];
    });
    const fin3 = 4 + Math.max(r.periodos.length, 1);
    totales(ws3, 5, fin3, [2, 3, 4, 5], (f) => {
      ws3.getCell(f, 6).value = { formula: `IFERROR(E${f}/C${f},"")` };
      ws3.getCell(f, 7).value = { formula: `IFERROR(E${f}/D${f},"")` };
    });
    const nota = ws3.getRow(fin3 + 3);
    nota.getCell(1).value =
      'Margen = ganancia ÷ venta con costo. Recargo = ganancia ÷ costo. Los productos sin costo registrado no se cuentan en la ganancia. Colores: rojo = pérdida, amarillo = margen bajo (< 15 %), gris = sin costo.';
    nota.getCell(1).font = { italic: true, color: { argb: 'FF64748B' } };

    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async porMetodoPago({ sucursalId, desde, hasta }: Rango) {
    return limpiar(await this.prisma.$queryRaw<any[]>`
      SELECT p.metodo, COUNT(*) AS cantidad,
             SUM(CASE WHEN p.metodo = 'EFECTIVO' THEN p.monto - v.vuelto ELSE p.monto END) AS total
      FROM "VentaPago" p JOIN "Venta" v ON v.id = p."ventaId"
      WHERE v.estado = 'COMPLETADA' AND v.fecha BETWEEN ${utc(desde)} AND ${utc(hasta)}
        AND (${sucursalId}::uuid IS NULL OR v."sucursalId" = ${sucursalId}::uuid)
      GROUP BY p.metodo ORDER BY total DESC`);
  }
}

@Controller('reportes')
class ReportesController {
  constructor(private readonly svc: ReportesService) {}

  private rango(u: JwtUser, desde?: string, hasta?: string, sucursalId?: string): Rango {
    const hoy = new Date();
    const d = desde ? new Date(`${desde}T00:00:00`) : new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    const h = hasta ? new Date(`${hasta}T23:59:59.999`) : new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 23, 59, 59, 999);
    return { sucursalId: this.sucursal(u, sucursalId), desde: d, hasta: h };
  }

  /** Un usuario de tienda solo ve su sucursal; sin sucursal asignada necesita permiso de reporte global */
  private sucursal(u: JwtUser, sucursalId?: string): string | null {
    if (u.sucursalId) return u.sucursalId;
    if (!u.permisos.includes(PERMISOS.REPORTE_GLOBAL)) throw new ForbiddenException('Sin acceso a reportes globales');
    return sucursalId || null;
  }

  /** desde/hasta como YYYY-MM (mes completo, hora local). Por defecto, el mes actual. */
  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Get('margen')
  margen(@CurrentUser() u: JwtUser, @Query('desde') desde?: string, @Query('hasta') hasta?: string, @Query('sucursalId') s?: string) {
    const x = this.rangoPeriodo(u, desde, hasta, s);
    return this.svc.margen(x.rango, x.agrupar);
  }

  /** Descarga el margen en Excel (.xlsx). En el cuerpo: desde, hasta, sucursalId y los ids visibles en pantalla. */
  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Post('margen/excel')
  async margenExcel(@CurrentUser() u: JwtUser, @Body(new ZodPipe(margenExcelSchema)) b: z.infer<typeof margenExcelSchema>, @Res() res: any) {
    const { rango, agrupar, periodo, nombre } = this.rangoPeriodo(u, b.desde, b.hasta, b.sucursalId ?? undefined);
    const buf = await this.svc.margenExcel(rango, agrupar, b.ids, periodo);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buf);
  }

  /**
   * desde/hasta como AAAA-MM (meses completos, detalle por mes) o AAAA-MM-DD (días, detalle por día),
   * en hora local. Sin fechas: el mes actual.
   */
  private rangoPeriodo(u: JwtUser, desde?: string, hasta?: string, sucursalId?: string) {
    const ES_MES = /^\d{4}-(0[1-9]|1[0-2])$/;
    const ES_DIA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
    const hoy = new Date();
    const mesActual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    let a = desde || hasta || mesActual;
    let b = hasta || desde || mesActual;
    let agrupar: Agrupar;
    if (ES_DIA.test(a) && ES_DIA.test(b)) agrupar = 'dia';
    else if (ES_MES.test(a) && ES_MES.test(b)) agrupar = 'mes';
    else throw new BadRequestException('Fechas inválidas: use AAAA-MM (meses) o AAAA-MM-DD (días) en desde y hasta');
    if (a > b) [a, b] = [b, a];
    const [ay, am, ad = 1] = a.split('-').map(Number);
    const [by, bm, bd] = b.split('-').map(Number);
    const desdeF = new Date(ay, am - 1, ad);
    // En días: hasta el final de ese día; en meses: hasta el último día del mes (día 0 del mes siguiente)
    const hastaF = agrupar === 'dia' ? new Date(by, bm - 1, bd, 23, 59, 59, 999) : new Date(by, bm, 0, 23, 59, 59, 999);
    if (agrupar === 'dia' && (desdeF.getDate() !== ad || hastaF.getDate() !== bd)) throw new BadRequestException('Fecha inexistente');
    const igual = a === b;
    const texto = (p: string) => (agrupar === 'dia' ? new Date(p + 'T00:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : periodoTexto(p).toLowerCase());
    const etiqueta = agrupar === 'dia' ? (igual ? 'Día' : 'Del') : igual ? 'Mes' : 'Periodo';
    return {
      agrupar,
      rango: { sucursalId: this.sucursal(u, sucursalId), desde: desdeF, hasta: hastaF },
      periodo: igual ? `${etiqueta}: ${texto(a)}` : `${etiqueta} ${texto(a)} ${agrupar === 'dia' ? 'al' : 'a'} ${texto(b)}`,
      nombre: `margen-productos-${a}${igual ? '' : `_a_${b}`}.xlsx`,
    };
  }

  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Get('resumen')
  async resumen(@CurrentUser() u: JwtUser, @Query('desde') desde?: string, @Query('hasta') hasta?: string, @Query('sucursalId') s?: string) {
    const r = this.rango(u, desde, hasta, s);
    const [diario, cajeros, cajas, productos, metodos] = await Promise.all([
      this.svc.ventasDiarias(r),
      this.svc.porCajero(r),
      this.svc.porCaja(r),
      this.svc.porProducto(r),
      this.svc.porMetodoPago(r),
    ]);
    return { rango: r, diario, cajeros, cajas, productos, metodos };
  }
}

@Module({
  controllers: [ReportesController],
  providers: [ReportesService],
})
export class ReportesModule {}
