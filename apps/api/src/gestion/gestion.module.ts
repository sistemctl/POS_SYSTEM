import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { estadoCosto, newId, PERMISOS } from '@pos/shared';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CentralOnly, CurrentUser, JwtUser, RequirePermission } from '../common/decorators';
import { decimalPositivo } from '../common/schemas';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const DIA = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Fecha inválida');

const costosSchema = z.object({
  items: z.array(z.object({ id: z.string().uuid(), costo: decimalPositivo })).min(1).max(500),
});
const corregirSchema = z.object({ desde: DIA, hasta: DIA, productoIds: z.array(z.string().uuid()).min(1).max(5000) });
const deshacerSchema = z.object({ correccionId: z.string().uuid() });
const gastoSchema = z.object({
  fecha: DIA,
  categoria: z.string().trim().min(1).max(60),
  descripcion: z.string().trim().max(200).nullable().optional(),
  monto: decimalPositivo.refine((v) => Number(v) < 10_000_000_000, 'Monto demasiado grande'),
});

const ACCION_CORREGIR = 'costos.corregir_ventas';
const ACCION_DESHACER = 'costos.deshacer_ventas';

const inicio = (d: string) => new Date(`${d}T00:00:00`);
const fin = (d: string) => new Date(`${d}T23:59:59.999`);
/** Fecha sin hora (columna DATE) */
const fechaBd = (d: string) => new Date(`${d}T00:00:00.000Z`);

interface Correccion {
  desde: string;
  hasta: string;
  /** Costo de cada línea antes y después, para poder deshacerlo */
  lineas: { id: string; antes: string; despues: string }[];
}

@Injectable()
export class GestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ───────────── Costos ─────────────

  /** Cambia solo el costo de varios productos a la vez */
  async guardarCostos(u: JwtUser, items: { id: string; costo: string }[]) {
    return this.prisma.$transaction(async (tx) => {
      const actuales = await tx.producto.findMany({ where: { id: { in: items.map((i) => i.id) }, deletedAt: null }, select: { id: true, nombre: true, costo: true } });
      const porId = new Map(actuales.map((p) => [p.id, p]));
      if (items.some((i) => !porId.has(i.id))) throw new BadRequestException('Uno de los productos ya no existe. Actualice la lista.');
      for (const i of items) await tx.producto.update({ where: { id: i.id }, data: { costo: i.costo } });
      await this.auditoria.registrar(
        {
          usuarioId: u.sub,
          accion: 'producto.costos',
          entidad: 'producto',
          detalle: { items: items.map((i) => ({ productoId: i.id, nombre: porId.get(i.id)!.nombre, antes: porId.get(i.id)!.costo.toString(), despues: i.costo })) },
        },
        tx,
      );
      return { guardados: items.length };
    });
  }

  /**
   * Líneas de venta cuyo costo guardado no es creíble (sin costo, mayor que el precio de lista o muy bajo)
   * y cuyo producto ya tiene hoy un costo creíble para ese mismo precio.
   */
  private async lineasPorCorregir(db: Prisma.TransactionClient, desde: string, hasta: string) {
    const lineas = await db.ventaDetalle.findMany({
      where: { venta: { estado: 'COMPLETADA', fecha: { gte: inicio(desde), lte: fin(hasta) } } },
      select: { id: true, productoId: true, cantidad: true, factor: true, precioLista: true, costoUnitario: true, baseImponible: true },
    });
    const productos = await db.producto.findMany({ where: { id: { in: [...new Set(lineas.map((l) => l.productoId))] } }, select: { id: true, nombre: true, costo: true } });
    const porId = new Map(productos.map((p) => [p.id, p]));
    return lineas.flatMap((l) => {
      const p = porId.get(l.productoId);
      const lista = l.precioLista.toString();
      if (!p) return [];
      const nuevo = p.costo.mul(l.factor);
      if (estadoCosto(l.costoUnitario.toString(), lista) === 'ok' || estadoCosto(nuevo.toString(), lista) !== 'ok') return [];
      return [{ ...l, nombre: p.nombre, nuevo }];
    });
  }

  async vistaCorreccion(desde: string, hasta: string) {
    const lineas = await this.lineasPorCorregir(this.prisma, desde, hasta);
    const m = new Map<string, { id: string; nombre: string; cantidad: number; costoAntes: number; costoNuevo: number; gananciaAntes: number; gananciaNueva: number }>();
    for (const l of lineas) {
      // Todo por unidad, aunque se haya vendido la caja
      const q = Number(l.cantidad) * l.factor;
      const venta = Number(l.baseImponible);
      const antes = Number(l.costoUnitario) / l.factor;
      const nuevo = Number(l.nuevo) / l.factor;
      const x = m.get(l.productoId) ?? { id: l.productoId, nombre: l.nombre, cantidad: 0, costoAntes: antes, costoNuevo: nuevo, gananciaAntes: 0, gananciaNueva: 0 };
      x.cantidad += q;
      x.costoAntes = Math.max(x.costoAntes, antes);
      // Igual que en Ganancias: lo vendido sin costo no cuenta
      if (antes > 0) x.gananciaAntes += venta - antes * q;
      x.gananciaNueva += venta - nuevo * q;
      m.set(l.productoId, x);
    }
    const deshechas = await this.prisma.auditoria.findMany({ where: { accion: ACCION_DESHACER }, select: { entidadId: true } });
    const ultima = await this.prisma.auditoria.findFirst({
      where: { accion: ACCION_CORREGIR, id: { notIn: deshechas.flatMap((d) => (d.entidadId ? [d.entidadId] : [])) } },
      orderBy: { creadoEn: 'desc' },
    });
    const det = ultima?.detalle as unknown as Correccion | undefined;
    return {
      productos: [...m.values()].sort((a, b) => Math.abs(b.gananciaNueva - b.gananciaAntes) - Math.abs(a.gananciaNueva - a.gananciaAntes)),
      ultima: ultima && det ? { id: ultima.id, fecha: ultima.creadoEn, lineas: det.lineas.length, desde: det.desde, hasta: det.hasta } : null,
    };
  }

  async corregirVentas(u: JwtUser, desde: string, hasta: string, productoIds: string[]) {
    return this.prisma.$transaction(
      async (tx) => {
        const elegidos = new Set(productoIds);
        const lineas = (await this.lineasPorCorregir(tx, desde, hasta)).filter((l) => elegidos.has(l.productoId));
        if (!lineas.length) throw new BadRequestException('No hay ventas por corregir. Actualice la lista.');
        const grupos = new Map<string, { productoId: string; costo: Prisma.Decimal; ids: string[] }>();
        for (const l of lineas) {
          const k = `${l.productoId}|${l.factor}`;
          const g = grupos.get(k) ?? { productoId: l.productoId, costo: l.nuevo, ids: [] };
          g.ids.push(l.id);
          grupos.set(k, g);
        }
        for (const g of grupos.values()) await tx.ventaDetalle.updateMany({ where: { id: { in: g.ids } }, data: { costoUnitario: g.costo } });
        const detalle: Correccion = { desde, hasta, lineas: lineas.map((l) => ({ id: l.id, antes: l.costoUnitario.toString(), despues: l.nuevo.toString() })) };
        await this.auditoria.registrar({ usuarioId: u.sub, accion: ACCION_CORREGIR, entidad: 'venta', detalle }, tx);
        return { lineas: lineas.length, productos: new Set([...grupos.values()].map((g) => g.productoId)).size };
      },
      { timeout: 60_000 },
    );
  }

  async deshacerCorreccion(u: JwtUser, correccionId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const a = await tx.auditoria.findFirst({ where: { id: correccionId, accion: ACCION_CORREGIR } });
        if (!a) throw new NotFoundException('Corrección no encontrada');
        if (await tx.auditoria.findFirst({ where: { accion: ACCION_DESHACER, entidadId: correccionId } })) throw new BadRequestException('Esa corrección ya se deshizo');
        const grupos = new Map<string, string[]>();
        for (const l of (a.detalle as unknown as Correccion).lineas) {
          const k = `${l.antes}|${l.despues}`;
          grupos.set(k, [...(grupos.get(k) ?? []), l.id]);
        }
        let n = 0;
        for (const [k, ids] of grupos) {
          const [antes, despues] = k.split('|');
          // Solo las que siguen con el costo que puso esa corrección
          n += (await tx.ventaDetalle.updateMany({ where: { id: { in: ids }, costoUnitario: despues }, data: { costoUnitario: antes } })).count;
        }
        await this.auditoria.registrar({ usuarioId: u.sub, accion: ACCION_DESHACER, entidad: 'auditoria', entidadId: correccionId, detalle: { lineas: n } }, tx);
        return { lineas: n };
      },
      { timeout: 60_000 },
    );
  }

  // ───────────── Lista de compras ─────────────

  /** Qué pedir para tener mercancía `cubrir` días, según lo vendido en los últimos `dias`. */
  async compras(sucursalId: string | null, dias: number, cubrir: number) {
    const desde = new Date();
    desde.setHours(0, 0, 0, 0);
    desde.setDate(desde.getDate() - (dias - 1));
    const donde = sucursalId ? { sucursalId } : {};
    const [productos, stock, vendido, primera] = await Promise.all([
      this.prisma.producto.findMany({
        where: { deletedAt: null, activo: true },
        select: { id: true, sku: true, nombre: true, unidad: true, pesable: true, costo: true, stockMinimo: true, unidadesPorCaja: true, categoria: { select: { nombre: true } } },
      }),
      this.prisma.movimientoInventario.groupBy({ by: ['productoId'], where: donde, _sum: { cantidad: true } }),
      this.prisma.movimientoInventario.groupBy({ by: ['productoId'], where: { ...donde, tipo: { in: ['VENTA', 'ANULACION'] }, creadoEn: { gte: desde } }, _sum: { cantidad: true } }),
      this.prisma.movimientoInventario.findFirst({ where: { ...donde, tipo: 'VENTA' }, orderBy: { creadoEn: 'asc' }, select: { creadoEn: true } }),
    ]);
    // Si la tienda lleva menos días vendiendo, el promedio se saca con los que lleva
    const reales = primera ? Math.min(dias, Math.max(1, Math.ceil((Date.now() - Math.max(desde.getTime(), primera.creadoEn.getTime())) / 86_400_000))) : dias;
    const hay = new Map(stock.map((s) => [s.productoId, Number(s._sum.cantidad ?? 0)]));
    const ven = new Map(vendido.map((s) => [s.productoId, Math.max(0, -Number(s._sum.cantidad ?? 0))]));
    const lista = productos.flatMap((p) => {
      const existencia = hay.get(p.id) ?? 0;
      const vendidos = ven.get(p.id) ?? 0;
      const minimo = Number(p.stockMinimo);
      // Una existencia negativa es un error de conteo, no una deuda: se toma como cero
      const falta = (vendidos / reales) * cubrir + minimo - Math.max(0, existencia);
      if (falta <= 0.0005) return [];
      const suelto = p.pesable ? Math.ceil(falta * 10) / 10 : Math.ceil(falta - 1e-9);
      // Al proveedor se le piden cajas completas
      const pedir = p.unidadesPorCaja ? Math.ceil(suelto / p.unidadesPorCaja) * p.unidadesPorCaja : suelto;
      const costo = Number(p.costo);
      return [{ id: p.id, sku: p.sku, nombre: p.nombre, categoria: p.categoria?.nombre ?? 'Sin categoría', unidad: p.unidad, unidadesPorCaja: p.unidadesPorCaja, existencia, vendidos, minimo, pedir, costo, total: pedir * costo }];
    });
    return { dias: reales, cubrir, productos: lista.sort((a, b) => a.categoria.localeCompare(b.categoria, 'es') || a.nombre.localeCompare(b.nombre, 'es')) };
  }

  async comprasExcel(items: { nombre: string; sku: string; categoria: string; unidad: string; unidadesPorCaja: number | null; existencia: number; vendidos: number; pedir: number; costo: number }[], dias: number, conCosto: boolean) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Lista de compras', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Categoría', width: 18 },
      { header: 'Producto', width: 42 },
      { header: 'Código', width: 16 },
      { header: 'Hay', width: 9 },
      { header: `Vendido en ${dias} días`, width: 14 },
      { header: 'Pedir', width: 9 },
      { header: 'Unidad', width: 12 },
      ...(conCosto ? [{ header: 'Costo c/u', width: 12, style: { numFmt: '"$"#,##0' } }, { header: 'Total', width: 14, style: { numFmt: '"$"#,##0' } }] : []),
    ];
    for (const x of items)
      ws.addRow([x.categoria, x.nombre.trim(), x.sku, x.existencia, x.vendidos, x.pedir / (x.unidadesPorCaja ?? 1), x.unidadesPorCaja ? `CAJA x${x.unidadesPorCaja}` : x.unidad, ...(conCosto ? [x.costo * (x.unidadesPorCaja ?? 1) || null, x.costo * x.pedir || null] : [])]);
    const n = items.length + 1;
    if (conCosto) {
      const f = ws.addRow(['TOTAL']);
      f.getCell(9).value = { formula: `SUM(I2:I${n})`, result: items.reduce((s, x) => s + x.costo * x.pedir, 0) };
      f.font = { bold: true };
    }
    ws.getRow(1).font = { bold: true };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: n, column: ws.columnCount } };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────── Gastos ─────────────

  private gasto(g: { id: string; fecha: Date; categoria: string; descripcion: string | null; monto: Prisma.Decimal; usuarioId: string }) {
    return { id: g.id, fecha: g.fecha.toISOString().slice(0, 10), categoria: g.categoria, descripcion: g.descripcion, monto: Number(g.monto), usuarioId: g.usuarioId };
  }

  async gastos(u: JwtUser, desde: string, hasta: string) {
    const filas = await this.prisma.gasto.findMany({
      where: { deletedAt: null, fecha: { gte: fechaBd(desde), lte: fechaBd(hasta) }, ...(u.sucursalId ? { sucursalId: u.sucursalId } : {}) },
      orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }],
    });
    return filas.map((g) => this.gasto(g));
  }

  async guardarGasto(u: JwtUser, id: string | null, d: z.infer<typeof gastoSchema>) {
    const data = { fecha: fechaBd(d.fecha), categoria: d.categoria, descripcion: d.descripcion || null, monto: d.monto };
    return this.prisma.$transaction(async (tx) => {
      const antes = id ? await this.exigirGasto(tx, u, id) : null;
      const g = antes ? await tx.gasto.update({ where: { id: antes.id }, data }) : await tx.gasto.create({ data: { id: newId(), ...data, sucursalId: u.sucursalId ?? null, usuarioId: u.sub } });
      await this.auditoria.registrar(
        { sucursalId: g.sucursalId, usuarioId: u.sub, accion: antes ? 'gasto.cambiar' : 'gasto.crear', entidad: 'gasto', entidadId: g.id, detalle: { ...this.gasto(g), antes: antes ? this.gasto(antes) : undefined } },
        tx,
      );
      return this.gasto(g);
    });
  }

  async eliminarGasto(u: JwtUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const g = await this.exigirGasto(tx, u, id);
      await tx.gasto.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.auditoria.registrar({ sucursalId: g.sucursalId, usuarioId: u.sub, accion: 'gasto.eliminar', entidad: 'gasto', entidadId: id, detalle: this.gasto(g) }, tx);
      return { ok: true };
    });
  }

  private async exigirGasto(tx: Prisma.TransactionClient, u: JwtUser, id: string) {
    const g = await tx.gasto.findFirst({ where: { id, deletedAt: null, ...(u.sucursalId ? { sucursalId: u.sucursalId } : {}) } });
    if (!g) throw new NotFoundException('Gasto no encontrado');
    return g;
  }
}

const rango = (desde?: string, hasta?: string) => {
  const r = z.object({ desde: DIA, hasta: DIA }).safeParse({ desde, hasta });
  if (!r.success) throw new BadRequestException('Indique las fechas desde y hasta (AAAA-MM-DD)');
  return r.data.desde <= r.data.hasta ? r.data : { desde: r.data.hasta, hasta: r.data.desde };
};
const entero = (v: string | undefined, defecto: number, max: number) => {
  const n = Math.round(Number(v));
  return n >= 1 && n <= max ? n : defecto;
};

/** Corregir costos cambia el catálogo y las ganancias de todo el negocio: exige gestionar productos. */
@Controller('costos')
class CostosController {
  constructor(private readonly svc: GestionService) {}

  @CentralOnly()
  @RequirePermission(PERMISOS.PRODUCTO_GESTIONAR)
  @Put()
  guardar(@CurrentUser() u: JwtUser, @Body(new ZodPipe(costosSchema)) b: z.infer<typeof costosSchema>) {
    return this.svc.guardarCostos(u, b.items);
  }

  @CentralOnly()
  @RequirePermission(PERMISOS.PRODUCTO_GESTIONAR)
  @Get('ventas')
  vista(@Query('desde') desde?: string, @Query('hasta') hasta?: string) {
    const r = rango(desde, hasta);
    return this.svc.vistaCorreccion(r.desde, r.hasta);
  }

  @CentralOnly()
  @RequirePermission(PERMISOS.PRODUCTO_GESTIONAR)
  @Post('ventas')
  corregir(@CurrentUser() u: JwtUser, @Body(new ZodPipe(corregirSchema)) b: z.infer<typeof corregirSchema>) {
    return this.svc.corregirVentas(u, b.desde, b.hasta, b.productoIds);
  }

  @CentralOnly()
  @RequirePermission(PERMISOS.PRODUCTO_GESTIONAR)
  @Post('ventas/deshacer')
  deshacer(@CurrentUser() u: JwtUser, @Body(new ZodPipe(deshacerSchema)) b: z.infer<typeof deshacerSchema>) {
    return this.svc.deshacerCorreccion(u, b.correccionId);
  }
}

@Controller('compras')
class ComprasController {
  constructor(private readonly svc: GestionService) {}

  @RequirePermission(PERMISOS.INVENTARIO_VER)
  @Get('sugeridas')
  sugeridas(@CurrentUser() u: JwtUser, @Query('dias') dias?: string, @Query('cubrir') cubrir?: string) {
    return this.svc.compras(u.sucursalId, entero(dias, 30, 365), entero(cubrir, 15, 180));
  }

  @RequirePermission(PERMISOS.INVENTARIO_VER)
  @Get('sugeridas/excel')
  async excel(@CurrentUser() u: JwtUser, @Res() res: any, @Query('dias') dias?: string, @Query('cubrir') cubrir?: string) {
    const r = await this.svc.compras(u.sucursalId, entero(dias, 30, 365), entero(cubrir, 15, 180));
    const buf = await this.svc.comprasExcel(r.productos, r.dias, u.permisos.includes(PERMISOS.REPORTE_SUCURSAL));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="lista-de-compras.xlsx"');
    res.send(buf);
  }
}

@Controller('gastos')
class GastosController {
  constructor(private readonly svc: GestionService) {}

  @CentralOnly()
  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Get()
  listar(@CurrentUser() u: JwtUser, @Query('desde') desde?: string, @Query('hasta') hasta?: string) {
    const r = rango(desde, hasta);
    return this.svc.gastos(u, r.desde, r.hasta);
  }

  @CentralOnly()
  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Post()
  crear(@CurrentUser() u: JwtUser, @Body(new ZodPipe(gastoSchema)) b: z.infer<typeof gastoSchema>) {
    return this.svc.guardarGasto(u, null, b);
  }

  @CentralOnly()
  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Put(':id')
  cambiar(@CurrentUser() u: JwtUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(gastoSchema)) b: z.infer<typeof gastoSchema>) {
    return this.svc.guardarGasto(u, id, b);
  }

  @CentralOnly()
  @RequirePermission(PERMISOS.REPORTE_SUCURSAL)
  @Delete(':id')
  eliminar(@CurrentUser() u: JwtUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.eliminarGasto(u, id);
  }
}

@Module({ controllers: [CostosController, ComprasController, GastosController], providers: [GestionService] })
export class GestionModule {}
