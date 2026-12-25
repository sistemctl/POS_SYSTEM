import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { newId, PERMISOS } from '@pos/shared';
import { z } from 'zod';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AuthService } from '../auth/auth.service';
import { CurrentUser, JwtUser, RequirePermission, StoreOperation } from '../common/decorators';
import { decimalPositivo } from '../common/schemas';
import { ZodPipe } from '../common/zod.pipe';
import { AppConfig } from '../config/app-config';
import { ParametrosService } from '../parametros/parametros.module';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { OutboxService } from '../sync/outbox.service';

const clienteSchema = z.object({ nombre: z.string().trim().min(3).max(80), telefono: z.string().trim().max(30).default('') });
const abonoSchema = z.object({
  /** Lo genera la caja: si reintenta, el abono no se repite */
  id: z.string().uuid(),
  metodo: z.enum(['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'BILLETERA', 'OTRO']),
  monto: decimalPositivo,
});
const anularSchema = z.object({ autorizacionIds: z.array(z.string().uuid()).default([]) });

/** «José  Peña» y «jose pena» son el mismo nombre */
const llano = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

@Injectable()
export class FiadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly auth: AuthService,
    private readonly outbox: OutboxService,
    private readonly auditoria: AuditoriaService,
    private readonly parametros: ParametrosService,
  ) {}

  private saldos(db: Tx | PrismaService, clienteId?: string) {
    const uno = clienteId ? Prisma.sql`WHERE c.id = ${clienteId}::uuid` : Prisma.empty;
    return db.$queryRaw<{ id: string; nombre: string; telefono: string | null; saldo: Prisma.Decimal; desde: Date | null; ultimoAbono: Date | null }[]>`
      SELECT c.id, c.nombre, c.telefono,
             COALESCE(f.total, 0) - COALESCE(a.total, 0) AS saldo,
             f.ultima AS desde, a.ultimo AS "ultimoAbono"
      FROM "Cliente" c
      LEFT JOIN (
        SELECT v."clienteId" AS id, SUM(p.monto) AS total, MAX(v.fecha) AS ultima
        FROM "Venta" v JOIN "VentaPago" p ON p."ventaId" = v.id AND p.metodo = 'FIADO'
        WHERE v.estado <> 'ANULADA' AND v."clienteId" IS NOT NULL GROUP BY 1
      ) f ON f.id = c.id
      LEFT JOIN (
        SELECT "clienteId" AS id, SUM(monto) AS total, MAX("creadoEn") AS ultimo
        FROM "Abono" WHERE "anuladoEn" IS NULL GROUP BY 1
      ) a ON a.id = c.id
      ${uno}
      ORDER BY c.nombre`;
  }

  async clientes() {
    return (await this.saldos(this.prisma)).map(({ desde, ...c }) => ({ ...c, saldo: Number(c.saldo), ultimoFiado: desde }));
  }

  async detalle(id: string) {
    const [c] = await this.saldos(this.prisma, id);
    if (!c) throw new NotFoundException('Cliente no encontrado');
    const [ventas, abonos] = await Promise.all([
      this.prisma.venta.findMany({
        where: { clienteId: id, pagos: { some: { metodo: 'FIADO' } } },
        include: { pagos: { where: { metodo: 'FIADO' } } },
        orderBy: { fecha: 'desc' },
        take: 200,
      }),
      this.prisma.abono.findMany({ where: { clienteId: id }, orderBy: { creadoEn: 'desc' }, take: 200 }),
    ]);
    const movimientos = [
      ...ventas.map((v) => ({
        id: v.id,
        tipo: 'FIADO' as const,
        fecha: v.fecha,
        texto: v.numeroCompleto,
        monto: v.pagos.reduce((s, p) => s + Number(p.monto), 0),
        anulado: v.estado === 'ANULADA',
        turnoId: v.turnoId,
      })),
      ...abonos.map((a) => ({ id: a.id, tipo: 'ABONO' as const, fecha: a.creadoEn, texto: a.metodo, monto: Number(a.monto), anulado: !!a.anuladoEn, turnoId: a.turnoId })),
    ].sort((x, y) => y.fecha.getTime() - x.fecha.getTime());
    return { id: c.id, nombre: c.nombre, telefono: c.telefono, saldo: Number(c.saldo), movimientos };
  }

  /** Dos clientes con el mismo nombre harían que la deuda quede en la cuenta equivocada. */
  private async nombreLibre(nombre: string, menos?: string) {
    const otro = (await this.prisma.cliente.findMany({ select: { id: true, nombre: true } })).find((c) => c.id !== menos && llano(c.nombre) === llano(nombre));
    if (otro) throw new BadRequestException(`Ya existe un cliente llamado «${otro.nombre}». Agregue el apellido o un apodo.`);
  }

  async crearCliente(d: z.infer<typeof clienteSchema>) {
    await this.nombreLibre(d.nombre);
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.cliente.create({ data: { id: newId(), tipoDocumento: 'NINGUNO', numeroDocumento: '', nombre: d.nombre, telefono: d.telefono || null } });
      await this.outbox.encolar(tx, 'cliente', c.id, c);
      return { id: c.id, nombre: c.nombre, telefono: c.telefono, saldo: 0 };
    });
  }

  async editarCliente(id: string, d: z.infer<typeof clienteSchema>) {
    await this.nombreLibre(d.nombre, id);
    return this.prisma.$transaction(async (tx) => {
      if (!(await tx.cliente.findUnique({ where: { id } }))) throw new NotFoundException('Cliente no encontrado');
      const c = await tx.cliente.update({ where: { id }, data: { nombre: d.nombre, telefono: d.telefono || null } });
      await this.outbox.encolar(tx, 'cliente', c.id, c);
      return { ok: true };
    });
  }

  /** El efectivo del abono (o su anulación) queda como movimiento del turno, para que el cierre cuadre. */
  private async moverEfectivo(tx: Tx, tipo: 'INGRESO' | 'RETIRO', turnoId: string, monto: Prisma.Decimal | string, motivo: string, usuarioId: string) {
    const mov = await tx.movimientoCaja.create({ data: { id: newId(), turnoId, tipo, monto, motivo, usuarioId } });
    await this.outbox.encolar(tx, 'movimiento_caja', mov.id, mov);
  }

  private async turnoAbierto(tx: Tx, user: JwtUser) {
    if (!user.cajaId) throw new BadRequestException('Los abonos se reciben desde la caja');
    const turno = await tx.turnoCaja.findFirst({ where: { cajaId: user.cajaId, estado: 'ABIERTO' } });
    if (!turno) throw new BadRequestException('No hay un turno abierto');
    if (turno.usuarioId !== user.sub) throw new BadRequestException('El turno pertenece a otro cajero');
    return turno;
  }

  abonar(user: JwtUser, clienteId: string, d: z.infer<typeof abonoSchema>) {
    return this.prisma.$transaction(async (tx) => {
      // Un abono a la vez por cliente: evita abonar dos veces más de lo que debe
      await tx.$queryRaw`SELECT id FROM "Cliente" WHERE id = ${clienteId}::uuid FOR UPDATE`;
      const [c] = await this.saldos(tx, clienteId);
      if (!c) throw new NotFoundException('Cliente no encontrado');
      if (await tx.abono.findUnique({ where: { id: d.id } })) return { saldo: Number(c.saldo) };
      const turno = await this.turnoAbierto(tx, user);
      if (!(await this.parametros.obtener()).caja.formasPago.includes(d.metodo)) throw new BadRequestException('Forma de pago no habilitada en la configuración');
      if (c.saldo.lt(d.monto)) throw new BadRequestException(`El abono es mayor que la deuda de ${c.nombre}`);
      const abono = await tx.abono.create({
        data: { id: d.id, sucursalId: turno.sucursalId, turnoId: turno.id, clienteId, metodo: d.metodo, monto: d.monto, usuarioId: user.sub },
      });
      await this.outbox.encolar(tx, 'abono', abono.id, abono);
      if (d.metodo === 'EFECTIVO') await this.moverEfectivo(tx, 'INGRESO', turno.id, d.monto, `Abono de fiado: ${c.nombre}`, user.sub);
      await this.auditoria.registrar(
        { sucursalId: turno.sucursalId, usuarioId: user.sub, accion: 'fiado.abono', entidad: 'abono', entidadId: abono.id, detalle: { cliente: c.nombre, monto: d.monto, metodo: d.metodo } },
        tx,
      );
      return { saldo: Number(c.saldo.minus(d.monto)) };
    });
  }

  anularAbono(user: JwtUser, id: string, autorizacionIds: string[]) {
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.abono.findUnique({ where: { id }, include: { cliente: true } });
      if (!a) throw new NotFoundException('Abono no encontrado');
      const turno = await this.turnoAbierto(tx, user);
      if (a.turnoId !== turno.id) throw new BadRequestException('Solo se pueden anular abonos del turno abierto');
      const supervisor = await this.auth.exigirPermiso(tx, user, PERMISOS.VENTA_ANULAR, autorizacionIds);
      const { count } = await tx.abono.updateMany({ where: { id, anuladoEn: null }, data: { anuladoEn: new Date(), anuladoPorId: supervisor ?? user.sub } });
      if (!count) throw new BadRequestException('El abono ya está anulado');
      await this.outbox.encolar(tx, 'abono', id, await tx.abono.findUniqueOrThrow({ where: { id } }));
      if (a.metodo === 'EFECTIVO') await this.moverEfectivo(tx, 'RETIRO', turno.id, a.monto, `Abono anulado: ${a.cliente.nombre}`, user.sub);
      await this.auditoria.registrar(
        { sucursalId: turno.sucursalId, usuarioId: user.sub, autorizadoPorId: supervisor, accion: 'fiado.anular_abono', entidad: 'abono', entidadId: id, detalle: { cliente: a.cliente.nombre, monto: a.monto, metodo: a.metodo } },
        tx,
      );
      return { ok: true };
    });
  }
}

/** Los clientes y abonos se registran en la tienda; el central los recibe por sincronización y solo los consulta. */
@RequirePermission(PERMISOS.VENTA_CREAR)
@Controller('fiados')
export class FiadosController {
  constructor(private readonly svc: FiadosService) {}

  @Get()
  clientes() {
    return this.svc.clientes();
  }

  @Get(':id')
  detalle(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detalle(id);
  }

  @StoreOperation()
  @Post('clientes')
  crear(@Body(new ZodPipe(clienteSchema)) b: z.infer<typeof clienteSchema>) {
    return this.svc.crearCliente(b);
  }

  @StoreOperation()
  @Put('clientes/:id')
  editar(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(clienteSchema)) b: z.infer<typeof clienteSchema>) {
    return this.svc.editarCliente(id, b);
  }

  @StoreOperation()
  @Post('abonos/:id/anular')
  anular(@CurrentUser() u: JwtUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(anularSchema)) b: z.infer<typeof anularSchema>) {
    return this.svc.anularAbono(u, id, b.autorizacionIds);
  }

  @StoreOperation()
  @Post(':id/abonos')
  abonar(@CurrentUser() u: JwtUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(abonoSchema)) b: z.infer<typeof abonoSchema>) {
    return this.svc.abonar(u, id, b);
  }
}

@Module({ controllers: [FiadosController], providers: [FiadosService] })
export class FiadosModule {}
