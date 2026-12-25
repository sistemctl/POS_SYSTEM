import { useEffect, useMemo, useRef, useState } from 'react';
import { PERMISO_DESCRIPCION, PERMISOS, type Permiso } from '@pos/shared';
import { get } from '../lib/api';
import { dinero } from '../lib/config';
import { rangosRapidos } from '../lib/fechas';
import { useSesion } from '../store/sesion';
import { Campo, EncabezadoPagina, inputCls, Tabla, toast } from '../components/ui';
import { Periodo } from '../components/Periodo';

interface Registro {
  id: string;
  accion: string;
  usuarioId: string | null;
  autorizadoPorId: string | null;
  motivo: string | null;
  detalle: any;
  creadoEn: string;
}

const cantidad = (v: unknown) => Number(v).toLocaleString('es', { maximumFractionDigits: 3 });

/** El servidor entrega como máximo estos registros, los más recientes */
const MAXIMO = 200;

const ACCIONES: Record<string, string> = {
  'venta.anular': 'Venta anulada',
  'venta.descuento': 'Descuento en una venta',
  'venta.cambio_precio': 'Precio cambiado en una venta',
  'venta.reimprimir': 'Recibo impreso otra vez',
  'caja.retiro': 'Retiro de efectivo',
  'caja.ingreso': 'Ingreso de efectivo',
  'turno.cerrar': 'Cierre de caja',
  'turno.diferencia_arqueo': 'Cierre de caja con diferencia',
  'inventario.conteo': 'Conteo de inventario',
  'inventario.fijar_existencia': 'Existencia cambiada desde Productos',
  'inventario.compra': 'Mercancía recibida',
  'inventario.merma': 'Pérdida de mercancía',
  'inventario.ajuste': 'Corrección de inventario',
  'producto.importar': 'Productos cargados desde Excel',
  'producto.costos': 'Costo de productos cambiado',
  'costos.corregir_ventas': 'Costos corregidos en ventas pasadas',
  'costos.deshacer_ventas': 'Corrección de costos deshecha',
  'gasto.crear': 'Gasto anotado',
  'gasto.cambiar': 'Gasto cambiado',
  'gasto.eliminar': 'Gasto eliminado',
  'fiado.abono': 'Abono de un fiado',
  'fiado.anular_abono': 'Abono de un fiado anulado',
  'config.modificar': 'Configuración cambiada',
};
const AUTORIZACION = 'autorizacion:';

/** Código guardado → frase clara. Un código nuevo se muestra tal cual, para no ocultarlo. */
const nombreAccion = (a: string) =>
  a.startsWith(AUTORIZACION) ? `Autorización: ${(PERMISO_DESCRIPCION[a.slice(AUTORIZACION.length) as Permiso] ?? a.slice(AUTORIZACION.length)).toLowerCase()}` : (ACCIONES[a] ?? a);

const diferencia = (v: unknown) => {
  const n = Number(v);
  return n === 0 ? 'cuadrada' : `${n > 0 ? 'sobraron' : 'faltaron'} ${dinero(Math.abs(n))}`;
};

/** Lo importante del detalle, en palabras */
function resumen(r: Registro, producto: (id: string) => string): string {
  const d = r.detalle;
  if (!d) return '';
  const lista = (xs: any[], f: (x: any) => string) => xs.slice(0, 3).map(f).join(' · ') + (xs.length > 3 ? ` · y ${xs.length - 3} más` : '');
  switch (r.accion) {
    case 'venta.anular':
      return `Recibo ${d.numero} por ${dinero(d.total)}`;
    case 'venta.descuento':
      return Array.isArray(d) ? lista(d, (l) => `${l.nombre ?? l.descripcion ?? producto(l.productoId)}: ${dinero(l.descuentoManual)}`) : '';
    case 'venta.cambio_precio':
      return Array.isArray(d) ? lista(d, (l) => `${l.nombre}: de ${dinero(l.precioLista)} a ${dinero(l.precioVenta)}`) : '';
    case 'fiado.abono':
    case 'fiado.anular_abono':
      return `${d.cliente}: ${dinero(d.monto)}`;
    case 'caja.retiro':
    case 'caja.ingreso':
      return dinero(d.monto);
    case 'turno.cerrar':
      return `Vendido ${dinero(d.totalVentas)} · contado ${dinero(d.declarado)} · ${diferencia(d.diferencia)}`;
    case 'turno.diferencia_arqueo':
      return `Debía haber ${dinero(d.esperado)}, contaron ${dinero(d.declarado)}: ${diferencia(d.diferencia)}`;
    case 'inventario.conteo':
      return Array.isArray(d.items) ? lista(d.items, (i) => `${producto(i.productoId)}: de ${cantidad(i.sistema)} a ${cantidad(i.contado)}`) : '';
    case 'inventario.fijar_existencia':
      return Array.isArray(d.items) ? `${d.producto}: ${d.items.map((i: any) => cantidad(i.contado)).join(', ')}` : (d.producto ?? '');
    case 'inventario.compra':
    case 'inventario.merma':
    case 'inventario.ajuste':
      return Array.isArray(d.items) ? lista(d.items, (i) => `${producto(i.productoId)}: ${cantidad(i.cantidad)}`) : '';
    case 'producto.importar':
      return `${d.archivo}: ${d.creados} nuevos, ${d.actualizados} actualizados, ${d.errores} con error`;
    case 'producto.costos':
      return Array.isArray(d.items) ? lista(d.items, (i) => `${i.nombre}: de ${dinero(i.antes)} a ${dinero(i.despues)}`) : '';
    case 'costos.corregir_ventas':
      return `${d.lineas?.length ?? 0} productos vendidos entre ${d.desde} y ${d.hasta}`;
    case 'costos.deshacer_ventas':
      return `${d.lineas} productos vendidos volvieron a su costo anterior`;
    case 'gasto.crear':
    case 'gasto.cambiar':
    case 'gasto.eliminar':
      return `${d.categoria}: ${dinero(d.monto)}${d.descripcion ? ` · ${d.descripcion}` : ''}`;
    default:
      return '';
  }
}

/** Quién hizo qué y cuándo */
export default function Historial() {
  const verInventario = useSesion.getState().puede(PERMISOS.INVENTARIO_VER);
  const [rango, setRango] = useState(() => {
    const { desde, hasta } = rangosRapidos()[2];
    return { desde, hasta };
  });
  const [accion, setAccion] = useState('');
  const [usuario, setUsuario] = useState('');
  const [items, setItems] = useState<Registro[] | null>(null);
  const [usuarios, setUsuarios] = useState<Record<string, string>>({});
  const [productos, setProductos] = useState<Record<string, string>>({});
  const consulta = useRef(0);

  useEffect(() => {
    get<any[]>('/usuarios')
      .then((u) => setUsuarios(Object.fromEntries(u.map((x) => [x.id, x.nombre]))))
      .catch(() => undefined);
    if (verInventario)
      get<any[]>('/inventario/stock')
        .then((p) => setProductos(Object.fromEntries(p.map((x) => [x.id, x.nombre]))))
        .catch(() => undefined);
  }, []);
  useEffect(() => {
    const n = ++consulta.current;
    setItems(null);
    const q = new URLSearchParams({
      desde: new Date(`${rango.desde}T00:00:00`).toISOString(),
      hasta: new Date(`${rango.hasta}T23:59:59.999`).toISOString(),
      accion,
    });
    get<Registro[]>(`/auditoria?${q}`)
      .then((x) => n === consulta.current && setItems(x))
      .catch((e) => {
        if (n !== consulta.current) return;
        setItems([]);
        toast.error(e.message);
      });
  }, [rango, accion]);

  const visibles = useMemo(() => (items ?? []).filter((a) => !usuario || a.usuarioId === usuario || a.autorizadoPorId === usuario), [items, usuario]);
  const quien = (id: string | null) => (id ? (usuarios[id] ?? '—') : '—');
  const detalle = (a: Registro) => resumen(a, (id) => productos[id] ?? 'Producto');
  const opciones = [...Object.keys(ACCIONES), ...[PERMISOS.VENTA_ANULAR_ITEM, PERMISOS.VENTA_ANULAR, PERMISOS.VENTA_DESCUENTO, PERMISOS.PRECIO_MODIFICAR, PERMISOS.CAJA_RETIRO, PERMISOS.CAJA_ABRIR_CAJON].map((p) => AUTORIZACION + p)];

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Historial de acciones" ayuda="Quién hizo qué, cuándo y quién lo autorizó" />
      <Periodo desde={rango.desde} hasta={rango.hasta} onCambio={(desde, hasta) => setRango({ desde, hasta })}>
        <Campo etiqueta="Acción">
          <select className={`${inputCls} md:w-64`} value={accion} onChange={(e) => setAccion(e.target.value)}>
            <option value="">Todas</option>
            {opciones.map((a) => (
              <option key={a} value={a}>
                {nombreAccion(a)}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Persona">
          <select className={inputCls} value={usuario} onChange={(e) => setUsuario(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(usuarios).map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
        </Campo>
      </Periodo>
      {items && items.length >= MAXIMO && (
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900">Se muestran solo los {MAXIMO} registros más recientes. Elija menos días o una acción para ver los demás.</div>
      )}
      {!items ? (
        <p role="status" className="text-slate-500">
          Consultando…
        </p>
      ) : (
        <Tabla
          marco
          filas={visibles}
          clave={(a) => a.id}
          vacio="No hay acciones en este periodo"
          movil={(a) => (
            <>
              <div className="font-semibold text-slate-900">{nombreAccion(a.accion)}</div>
              {detalle(a) && <div className="break-words">{detalle(a)}</div>}
              {a.motivo && <div className="break-words text-sm text-slate-600">Motivo: {a.motivo}</div>}
              <div className="text-sm text-slate-500">
                {new Date(a.creadoEn).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })} · {quien(a.usuarioId)}
                {a.autorizadoPorId && ` · autorizó ${quien(a.autorizadoPorId)}`}
              </div>
            </>
          )}
          columnas={[
            { titulo: 'Fecha', className: 'whitespace-nowrap align-top', celda: (a) => new Date(a.creadoEn).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) },
            { titulo: 'Qué pasó', className: 'align-top font-medium', celda: (a) => nombreAccion(a.accion) },
            {
              titulo: 'Detalle',
              className: 'max-w-md align-top',
              celda: (a) => (
                <>
                  {detalle(a)}
                  {a.motivo && <div className="text-sm text-slate-600">Motivo: {a.motivo}</div>}
                </>
              ),
            },
            { titulo: 'Persona', className: 'align-top', celda: (a) => quien(a.usuarioId) },
            { titulo: 'Autorizó', className: 'align-top', celda: (a) => quien(a.autorizadoPorId) },
          ]}
        />
      )}
    </div>
  );
}
