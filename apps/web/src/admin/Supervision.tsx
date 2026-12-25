import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post } from '../lib/api';
import { dinero } from '../lib/config';
import { Boton, Campo, EncabezadoPagina, Etiqueta, Indicador, inputCls, Tabla, Tarjeta, toast } from '../components/ui';
import { IconoAlerta, IconoGanancia } from '../components/iconos';
import { Periodo } from '../components/Periodo';
import { diaIso } from '../lib/fechas';
import { nombreMetodo } from '../pos/metodos';

const NUMERICAS = ['tickets', 'cantidad', 'anuladas'];
const TEXTOS = ['dia', 'metodo'];

/** "2026-12-24" → "Jue 24/12/2026" */
const diaTexto = (v: string) => {
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(y, m - 1, d).toLocaleDateString('es', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(',', '');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const UNIDADES: Record<string, [uno: string, varios: string]> = {
  UND: ['unidad', 'unidades'],
  KG: ['kilo', 'kilos'],
  LB: ['libra', 'libras'],
  LT: ['litro', 'litros'],
  PAQ: ['paquete', 'paquetes'],
  CJA: ['caja', 'cajas'],
};

/** 28.424 + KG → "28,424 kilos"; 1 + UND → "1 unidad" */
const cantidadTexto = (v: any, unidad?: string) => {
  const n = Number(v);
  const nombre = unidad ? (UNIDADES[unidad]?.[n === 1 ? 0 : 1] ?? unidad.toLowerCase()) : '';
  return `${n.toLocaleString('es', { maximumFractionDigits: 3 })} ${nombre}`.trim();
};

type ColumnaReporte = [clave: string, titulo: string, formato?: (v: any, fila: any) => string];

/** `destacado`: columna que en celular se muestra grande a la derecha de cada fila */
function TablaReporte({ titulo, filas, columnas, destacado = 'total' }: { titulo: string; filas: any[]; columnas: ColumnaReporte[]; destacado?: string }) {
  const texto = (f: any, [k, , fmt]: ColumnaReporte) => (fmt ? fmt(f[k], f) : String(f[k] ?? ''));
  const esNumero = ([k, , fmt]: ColumnaReporte) => !TEXTOS.includes(k) && (!!fmt || NUMERICAS.includes(k));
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
  const nav = useNavigate();
  const [rango, setRango] = useState(() => ({ desde: diaIso(new Date()), hasta: diaIso(new Date()) }));
  const [sucursalId, setSucursalId] = useState('');
  const [sucursales, setSucursales] = useState<any[]>([]);
  const [r, setR] = useState<any | null>(null);
  const [verTodos, setVerTodos] = useState(false);
  const [cargando, setCargando] = useState(true);
  /** Descarta respuestas atrasadas si se cambia el periodo muy rápido */
  const consulta = useRef(0);

  useEffect(() => {
    const n = ++consulta.current;
    setCargando(true);
    get(`/reportes/resumen?desde=${rango.desde}&hasta=${rango.hasta}&sucursalId=${sucursalId}`)
      .then((x) => n === consulta.current && setR(x))
      // Sin respuesta no se dejan las cifras del periodo anterior bajo las fechas nuevas
      .catch((e) => {
        if (n !== consulta.current) return;
        setR(null);
        toast.error(e.message);
      })
      .finally(() => n === consulta.current && setCargando(false));
  }, [rango, sucursalId]);
  useEffect(() => {
    get('/sucursales').then(setSucursales).catch(() => undefined);
  }, []);

  const total = r?.diario.reduce((s: number, d: any) => s + Number(d.total), 0) ?? 0;
  const tickets = r?.diario.reduce((s: number, d: any) => s + Number(d.tickets), 0) ?? 0;
  const m = (v: any) => dinero(v ?? 0);

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Ventas" ayuda="Cuánto se vendió en el periodo">
        <Boton icono={IconoGanancia} onClick={() => nav('/admin/margenes')}>
          Ver ganancias
        </Boton>
      </EncabezadoPagina>
      <Periodo desde={rango.desde} hasta={rango.hasta} onCambio={(desde, hasta) => setRango({ desde, hasta })}>
        {sucursales.length > 1 && (
          <Campo etiqueta="Tienda">
            <select className={inputCls} value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>
              <option value="">Todas</option>
              {sucursales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          </Campo>
        )}
      </Periodo>
      {cargando && <p role="status" className="text-slate-500">Consultando…</p>}
      {r && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Indicador t="Ventas" v={dinero(total)} className="max-md:col-span-2" />
            <Indicador t="Recibos" v={String(tickets)} />
            <Indicador t="Promedio por recibo" v={dinero(tickets ? total / tickets : 0)} />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TablaReporte titulo="Ventas por día" filas={r.diario} columnas={[['dia', 'Día', diaTexto], ['tickets', 'Recibos'], ['total', 'Total', m], ['descuento', 'Descuentos', m]]} />
            <TablaReporte titulo="Por forma de pago" filas={r.metodos} columnas={[['metodo', 'Forma de pago', nombreMetodo], ['cantidad', 'Pagos'], ['total', 'Total', m]]} />
            <TablaReporte titulo="Por cajero" filas={r.cajeros} columnas={[['cajero', 'Cajero'], ['tickets', 'Recibos'], ['anuladas', 'Anuladas'], ['total', 'Total', m]]} />
            <TablaReporte titulo="Por caja" filas={r.cajas} columnas={[['sucursal', 'Tienda'], ['caja', 'Caja'], ['tickets', 'Recibos'], ['total', 'Total', m]]} />
          </div>
          <TablaReporte
            titulo="Productos más vendidos"
            filas={verTodos ? r.productos : r.productos.slice(0, 20)}
            columnas={[
              ['producto', 'Producto'],
              ['cantidad', 'Cantidad', (v, f) => cantidadTexto(v, f.unidad)],
              ['total', 'Venta', m],
            ]}
          />
          {!verTodos && r.productos.length > 20 && (
            <Boton className="max-sm:w-full" onClick={() => setVerTodos(true)}>
              Ver los {r.productos.length} productos
            </Boton>
          )}
        </>
      )}
    </div>
  );
}

/** El servidor escribe «backup»; en pantalla se dice «copia de seguridad» */
const enPalabras = (a: string) =>
  a
    .replace('No existe ningún backup exitoso', 'Todavía no hay ninguna copia correcta')
    .replace('El último backup exitoso tiene', 'La última copia correcta tiene')
    .replace('El último backup falló', 'La última copia falló')
    .replace('Sin backups registrados', 'Sin copias de seguridad')
    .replace('Backup vencido (> 24 h)', 'La copia de seguridad tiene más de 24 horas')
    .replace('No hay carpeta externa configurada (BACKUP_EXTERNAL_DIR)', 'No hay una segunda carpeta para guardar otra copia fuera de este equipo');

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
      <EncabezadoPagina titulo="Estado de las tiendas" ayuda="Conexión, copias de seguridad y avisos">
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
                  Versión {s.data.version} · Por enviar: {s.data.ventasPendientes} · Última copia: {s.data.ultimoBackup ? new Date(s.data.ultimoBackup).toLocaleString('es') : '—'}
                  <br />
                  Cajas: {s.data.cajas.map((c: any) => `${c.nombre} (${c.ultimaActividad ? new Date(c.ultimaActividad).toLocaleTimeString('es') : 'sin actividad'})`).join(', ')}
                </>
              )}
            </div>
            {s.alertas.map((a: string) => (
              <div key={a} className="mt-2 flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-700">
                <IconoAlerta /> {enPalabras(a)}
              </div>
            ))}
          </Tarjeta>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────── Backups ─────────────────────────
const tipoCopia = (t: string) => ({ PROGRAMADO: 'Automática', MANUAL: 'Manual' })[t] ?? t;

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
      <EncabezadoPagina titulo="Copias de seguridad" ayuda="Se hacen solas; también puede hacer una cuando quiera">
        <Boton
          variante="primario"
          disabled={corriendo}
          onClick={async () => {
            setCorriendo(true);
            try {
              const r = await post('/backups');
              r.ok ? toast.ok('Copia de seguridad hecha') : toast.error(`Falló: ${r.error}`);
            } catch (e: any) {
              toast.error(e.message);
            }
            setCorriendo(false);
            cargar();
          }}
        >
          {corriendo ? 'Haciendo la copia…' : 'Hacer una copia ahora'}
        </Boton>
      </EncabezadoPagina>
      {estado && (
        <div className="rounded-xl border bg-white p-4">
          <div className="text-sm text-slate-600">Última copia correcta</div>
          <div className="text-xl font-bold text-slate-900">{estado.ultimoOk ? new Date(estado.ultimoOk.creadoEn).toLocaleString('es', { dateStyle: 'long', timeStyle: 'short' }) : 'Ninguna'}</div>
          {estado.alertas.map((a: string) => (
            <div key={a} className="mt-2 flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-700">
              <IconoAlerta /> {enPalabras(a)}
            </div>
          ))}
          <details className="mt-3 text-sm text-slate-600">
            <summary className="cursor-pointer py-3">Dónde se guardan y cómo recuperarlas</summary>
            <div className="break-all">Carpeta: {estado.directorio}</div>
            <div className="break-all">Segunda carpeta: {estado.directorioExterno ?? 'no configurada'}</div>
            <div>Para recuperar una copia: scripts\restore-db.ps1, con el servicio del sistema detenido.</div>
          </details>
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
                {tipoCopia(b.tipo)} {b.tamano ? `· ${(b.tamano / 1048576).toFixed(1)} MB` : ''}
              </div>
              {!b.ok && <div className="break-words text-sm text-red-700">{b.error}</div>}
            </div>
            <Etiqueta tono={b.ok ? 'ok' : 'error'}>{b.ok ? 'Correcto' : 'Falló'}</Etiqueta>
          </div>
        )}
        columnas={[
          { titulo: 'Fecha', className: 'whitespace-nowrap', celda: (b) => new Date(b.creadoEn).toLocaleString('es') },
          { titulo: 'Tipo', celda: (b) => tipoCopia(b.tipo) },
          { titulo: 'Resultado', celda: (b) => (b.ok ? <Etiqueta tono="ok">Correcto</Etiqueta> : <span className="text-red-700">{b.error}</span>) },
          { titulo: 'Tamaño', derecha: true, className: 'whitespace-nowrap', celda: (b) => (b.tamano ? `${(b.tamano / 1048576).toFixed(1)} MB` : '—') },
          { titulo: 'Archivo', celda: (b) => <span className="font-mono text-xs">{b.archivo}</span> },
        ]}
      />
    </div>
  );
}

