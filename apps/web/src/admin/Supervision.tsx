import { useEffect, useState } from 'react';
import { get, post } from '../lib/api';
import { dinero } from '../lib/config';
import { Boton, Campo, EncabezadoPagina, Etiqueta, Indicador, inputCls, Tabla, Tarjeta, toast } from '../components/ui';
import { IconoAlerta } from '../components/iconos';

/** Fecha local (YYYY-MM-DD). toISOString() da la fecha UTC, que desde las 19:00 (UTC-5) ya es el día siguiente. */
const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const NUMERICAS = ['tickets', 'cantidad', 'anuladas'];

type ColumnaReporte = [clave: string, titulo: string, formato?: (v: any) => string];

/** `destacado`: columna que en celular se muestra grande a la derecha de cada fila */
function TablaReporte({ titulo, filas, columnas, destacado = 'total' }: { titulo: string; filas: any[]; columnas: ColumnaReporte[]; destacado?: string }) {
  const texto = (f: any, [k, , fmt]: ColumnaReporte) => (fmt ? fmt(f[k]) : String(f[k] ?? ''));
  const esNumero = ([k, , fmt]: ColumnaReporte) => !!fmt || NUMERICAS.includes(k);
  const nombres = columnas.filter((c) => !esNumero(c));
  const principal = columnas.find(([k]) => k === destacado)!;
  const resto = columnas.filter((c) => esNumero(c) && c !== principal);
  return (
    <Tarjeta titulo={titulo} className="min-w-0 max-md:[&>div]:-mx-4">
      <Tabla
        filas={filas}
        movil={(f) => (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words font-medium">{nombres.map((c) => texto(f, c)).join(' · ')}</span>
              <span className="shrink-0 font-semibold">{texto(f, principal)}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-slate-500">
              {resto.map((c) => (
                <span key={c[0]} className="whitespace-nowrap">
                  {c[1]}: {texto(f, c)}
                </span>
              ))}
            </div>
          </>
        )}
        columnas={columnas.map(([k, t, fmt]) => ({
          titulo: t,
          derecha: esNumero([k, t, fmt]),
          celda: (f: any) => texto(f, [k, t, fmt]),
        }))}
      />
    </Tarjeta>
  );
}

// ───────────────────────── Reportes ─────────────────────────
export function Reportes() {
  const [desde, setDesde] = useState(hoy());
  const [hasta, setHasta] = useState(hoy());
  const [sucursalId, setSucursalId] = useState('');
  const [sucursales, setSucursales] = useState<any[]>([]);
  const [r, setR] = useState<any | null>(null);

  const cargar = () => get(`/reportes/resumen?desde=${desde}&hasta=${hasta}&sucursalId=${sucursalId}`).then(setR).catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
    get('/sucursales').then(setSucursales).catch(() => undefined);
  }, []);

  const total = r?.diario.reduce((s: number, d: any) => s + Number(d.total), 0) ?? 0;
  const tickets = r?.diario.reduce((s: number, d: any) => s + Number(d.tickets), 0) ?? 0;
  const m = (v: any) => dinero(v ?? 0);

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Informes de ventas">
        <Campo etiqueta="Desde">
          <input type="date" className={inputCls} value={desde} onChange={(e) => setDesde(e.target.value)} />
        </Campo>
        <Campo etiqueta="Hasta">
          <input type="date" className={inputCls} value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </Campo>
        <Campo etiqueta="Sucursal">
          <select className={inputCls} value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>
            <option value="">Todas / la mía</option>
            {sucursales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <Boton variante="primario" onClick={cargar}>
          Consultar
        </Boton>
      </EncabezadoPagina>
      {r && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Indicador t="Ventas" v={dinero(total)} className="max-md:col-span-2" />
            <Indicador t="Tickets" v={String(tickets)} />
            <Indicador t="Ticket promedio" v={dinero(tickets ? total / tickets : 0)} />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TablaReporte titulo="Ventas por día" filas={r.diario} columnas={[['dia', 'Día'], ['tickets', 'Tickets'], ['total', 'Total', m], ['descuento', 'Descuentos', m]]} />
            <TablaReporte titulo="Por forma de pago" filas={r.metodos} columnas={[['metodo', 'Método'], ['cantidad', 'Pagos'], ['total', 'Total', m]]} />
            <TablaReporte titulo="Por cajero" filas={r.cajeros} columnas={[['cajero', 'Cajero'], ['tickets', 'Tickets'], ['anuladas', 'Anuladas'], ['total', 'Total', m]]} />
            <TablaReporte titulo="Por caja" filas={r.cajas} columnas={[['sucursal', 'Sucursal'], ['caja', 'Caja'], ['tickets', 'Tickets'], ['total', 'Total', m]]} />
          </div>
          <TablaReporte
            titulo="Productos más vendidos y margen"
            filas={r.productos}
            columnas={[
              ['producto', 'Producto'],
              ['cantidad', 'Cantidad', (v) => Number(v).toLocaleString('es')],
              ['total', 'Venta', m],
              ['costo', 'Costo', m],
              ['margen', 'Margen', m],
              ['margenPorcentaje', 'Margen %', (v) => `${v}%`],
            ]}
          />
        </>
      )}
    </div>
  );
}

// ───────────────────────── Monitoreo de sucursales ─────────────────────────
export function Monitoreo() {
  const [items, setItems] = useState<any[]>([]);
  const cargar = () => get('/monitoreo/sucursales').then(setItems).catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Estado de las tiendas">
        <Boton onClick={cargar}>Actualizar</Boton>
      </EncabezadoPagina>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {items.map((s) => (
          <Tarjeta key={s.sucursal.id}>
            <div className="flex items-center justify-between">
              <div className="text-lg font-bold">
                {s.sucursal.codigo} · {s.sucursal.nombre}
              </div>
              <Etiqueta tono={s.online ? 'ok' : 'error'}>{s.online ? 'En línea' : 'Desconectada'}</Etiqueta>
            </div>
            <div className="mt-2 text-sm text-slate-600">
              Último contacto: {s.ultimoHeartbeat ? new Date(s.ultimoHeartbeat).toLocaleString('es') : 'nunca'}
              {s.data && (
                <>
                  <br />
                  Versión {s.data.version} · Pendientes: {s.data.ventasPendientes} · Último backup: {s.data.ultimoBackup ? new Date(s.data.ultimoBackup).toLocaleString('es') : '—'}
                  <br />
                  Cajas: {s.data.cajas.map((c: any) => `${c.nombre} (${c.ultimaActividad ? new Date(c.ultimaActividad).toLocaleTimeString('es') : 'sin actividad'})`).join(', ')}
                </>
              )}
            </div>
            {s.alertas.map((a: string) => (
              <div key={a} className="mt-2 flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-700">
                <IconoAlerta /> {a}
              </div>
            ))}
          </Tarjeta>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────── Backups ─────────────────────────
export function Backups() {
  const [estado, setEstado] = useState<any | null>(null);
  const [lista, setLista] = useState<any[]>([]);
  const [corriendo, setCorriendo] = useState(false);
  const cargar = () => {
    get('/backups/estado').then(setEstado).catch((e) => toast.error(e.message));
    get('/backups').then(setLista).catch(() => undefined);
  };
  useEffect(() => {
    cargar();
  }, []);
  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Copias de seguridad">
        <Boton
          variante="primario"
          disabled={corriendo}
          onClick={async () => {
            setCorriendo(true);
            try {
              const r = await post('/backups');
              r.ok ? toast.ok('Backup realizado') : toast.error(`Falló: ${r.error}`);
            } catch (e: any) {
              toast.error(e.message);
            }
            setCorriendo(false);
            cargar();
          }}
        >
          {corriendo ? 'Ejecutando…' : 'Hacer backup ahora'}
        </Boton>
      </EncabezadoPagina>
      {estado && (
        <div className="rounded-xl border bg-white p-4">
          <div className="break-all">Carpeta: {estado.directorio}</div>
          <div>Copia externa: {estado.directorioExterno ?? <span className="text-red-600">no configurada</span>}</div>
          <div>Último backup exitoso: {estado.ultimoOk ? new Date(estado.ultimoOk.creadoEn).toLocaleString('es') : 'ninguno'}</div>
          {estado.alertas.map((a: string) => (
            <div key={a} className="mt-2 flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-700">
              <IconoAlerta /> {a}
            </div>
          ))}
          <div className="mt-2 text-sm text-slate-500">Para restaurar use scripts\restore-db.ps1 (detenga antes el servicio de la API).</div>
        </div>
      )}
      <Tabla
        marco
        filas={lista}
        clave={(b) => b.id}
        vacio="Todavía no hay copias de seguridad"
        movil={(b) => (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{new Date(b.creadoEn).toLocaleString('es')}</div>
              <div className="text-sm text-slate-500">
                {b.tipo} {b.tamano ? `· ${(b.tamano / 1048576).toFixed(1)} MB` : ''}
              </div>
              {!b.ok && <div className="break-words text-sm text-red-700">{b.error}</div>}
            </div>
            <Etiqueta tono={b.ok ? 'ok' : 'error'}>{b.ok ? 'Correcto' : 'Falló'}</Etiqueta>
          </div>
        )}
        columnas={[
          { titulo: 'Fecha', className: 'whitespace-nowrap', celda: (b) => new Date(b.creadoEn).toLocaleString('es') },
          { titulo: 'Tipo', celda: (b) => b.tipo },
          { titulo: 'Resultado', celda: (b) => (b.ok ? <Etiqueta tono="ok">Correcto</Etiqueta> : <span className="text-red-700">{b.error}</span>) },
          { titulo: 'Tamaño', derecha: true, className: 'whitespace-nowrap', celda: (b) => (b.tamano ? `${(b.tamano / 1048576).toFixed(1)} MB` : '—') },
          { titulo: 'Archivo', celda: (b) => <span className="font-mono text-xs">{b.archivo}</span> },
        ]}
      />
    </div>
  );
}

// ───────────────────────── Auditoría ─────────────────────────
export function Auditoria() {
  const [items, setItems] = useState<any[]>([]);
  const [usuarios, setUsuarios] = useState<Record<string, string>>({});
  const [accion, setAccion] = useState('');
  const cargar = () => get(`/auditoria?accion=${encodeURIComponent(accion)}`).then(setItems).catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
    get('/usuarios').then((u: any[]) => setUsuarios(Object.fromEntries(u.map((x) => [x.id, x.nombre])))).catch(() => undefined);
  }, []);
  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Auditoría">
        <select className={inputCls} value={accion} onChange={(e) => setAccion(e.target.value)}>
          <option value="">Todas las acciones</option>
          {['venta.anular', 'venta.descuento', 'venta.cambio_precio', 'venta.reimprimir', 'caja.retiro', 'caja.ingreso', 'turno.diferencia_arqueo', 'autorizacion:venta.anular_item', 'inventario.ajuste', 'inventario.merma', 'inventario.compra'].map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
        <Boton onClick={cargar}>Filtrar</Boton>
      </EncabezadoPagina>
      <Tabla
        marco
        filas={items}
        clave={(a) => a.id}
        vacio="Sin registros"
        movil={(a) => (
          <>
            <div className="break-words font-mono text-sm font-semibold">{a.accion}</div>
            <div className="text-sm text-slate-500">
              {new Date(a.creadoEn).toLocaleString('es')} · {usuarios[a.usuarioId] ?? '—'}
            </div>
            {a.autorizadoPorId && <div className="text-sm text-slate-600">Autorizó: {usuarios[a.autorizadoPorId] ?? '—'}</div>}
            {a.motivo && <div className="text-sm">{a.motivo}</div>}
          </>
        )}
        columnas={[
          { titulo: 'Fecha', className: 'whitespace-nowrap align-top', celda: (a) => new Date(a.creadoEn).toLocaleString('es') },
          { titulo: 'Acción', className: 'align-top', celda: (a) => <span className="font-mono text-sm">{a.accion}</span> },
          { titulo: 'Usuario', className: 'align-top', celda: (a) => usuarios[a.usuarioId] ?? '' },
          { titulo: 'Autorizó', className: 'align-top', celda: (a) => (a.autorizadoPorId ? (usuarios[a.autorizadoPorId] ?? '') : '') },
          {
            titulo: 'Motivo / detalle',
            className: 'max-w-md text-sm text-slate-600',
            celda: (a) => (
              <>
                {a.motivo}
                {a.detalle && <div className="truncate font-mono text-xs text-slate-500">{JSON.stringify(a.detalle)}</div>}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
