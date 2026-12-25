import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PERMISOS } from '@pos/shared';
import { get } from '../lib/api';
import { dinero } from '../lib/config';
import { diaIso, diaRelativo } from '../lib/fechas';
import { useSesion } from '../store/sesion';
import { Boton, EncabezadoPagina, Tarjeta } from '../components/ui';
import { IconoBarras, IconoBodega, IconoCamion, IconoCelular, IconoDerecha, IconoEtiqueta, IconoGanancia, IconoVisto, type Icono } from '../components/iconos';
import { useModoServidor } from './AdminLayout';
import { ESTADOS } from './estadosInventario';
import ResumenDia from './ResumenDia';

interface Ventas {
  total: number;
  recibos: number;
}
interface Ganancia {
  ganancia: number;
  sinCosto: number;
  /** Productos vendidos por menos de lo que costaron */
  aPerdida: number;
}
interface Turno {
  id: string;
  estado: string;
  cajero: string | null;
  caja: string | null;
  abiertoEn: string;
  diferencia: string | null;
}

const ventasDe = (dia: string) =>
  get(`/reportes/resumen?desde=${dia}&hasta=${dia}`).then(
    (r): Ventas => ({
      total: r.diario.reduce((s: number, d: any) => s + Number(d.total), 0),
      recibos: r.diario.reduce((s: number, d: any) => s + Number(d.tickets), 0),
    }),
  );
const gananciaDe = (dia: string) =>
  get(`/reportes/margen?desde=${dia}&hasta=${dia}`).then(
    (r): Ganancia => ({
      ganancia: r.productos.reduce((s: number, p: any) => s + p.ganancia, 0),
      sinCosto: r.productos.reduce((s: number, p: any) => s + p.ventaSinCosto, 0),
      aPerdida: r.productos.filter((p: any) => p.margen != null && p.margen < 0).length,
    }),
  );

/** Cifra que se puede tocar para ver el detalle */
function Cifra({ t, v, sub, onClick, negativo, className = '' }: { t: string; v: string; sub?: string; negativo?: boolean; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={`min-w-0 rounded-xl border bg-white p-4 text-left hover:border-marca-600 max-sm:p-3 ${className}`}>
      <span className="block text-sm text-slate-600">{t}</span>
      <span className={`block break-words text-xl font-bold sm:text-2xl xl:text-3xl ${negativo ? 'text-red-700' : 'text-slate-900'}`}>{v}</span>
      {sub && <span className="mt-1 block text-sm text-slate-500">{sub}</span>}
    </button>
  );
}

/** Resumen del día: cómo va el negocio y qué hay que atender */
export default function Inicio() {
  const nav = useNavigate();
  const { usuario, puede } = useSesion();
  const verVentas = puede(PERMISOS.REPORTE_SUCURSAL);
  const verTurnos = puede(PERMISOS.TURNO_VER_TODOS);
  const verInventario = puede(PERMISOS.INVENTARIO_VER);
  const modo = useModoServidor();
  const verEstado = puede(PERMISOS.MONITOREO_VER) && modo === 'central';

  const [ventas, setVentas] = useState<{ hoy: Ventas; ayer: Ventas } | null>(null);
  const [ganancia, setGanancia] = useState<{ hoy: Ganancia; ayer: Ganancia } | null>(null);
  const [turnos, setTurnos] = useState<Turno[] | null>(null);
  const [stock, setStock] = useState<any[] | null>(null);
  const [tiendas, setTiendas] = useState<any[] | null>(null);
  const [fallo, setFallo] = useState(false);
  const [resumen, setResumen] = useState(false);

  useEffect(() => {
    let vivo = true;
    const cargar = async () => {
      const hoy = diaIso(new Date());
      const ayer = diaIso(diaRelativo(-1));
      const tareas: Promise<void>[] = [];
      const pedir = <T,>(p: Promise<T>, poner: (v: T) => void) => tareas.push(p.then((v) => void (vivo && poner(v))));
      if (verVentas) {
        pedir(Promise.all([ventasDe(hoy), ventasDe(ayer)]), ([h, a]) => setVentas({ hoy: h, ayer: a }));
        pedir(Promise.all([gananciaDe(hoy), gananciaDe(ayer)]), ([h, a]) => setGanancia({ hoy: h, ayer: a }));
      }
      if (verTurnos) pedir(get<Turno[]>('/turnos'), setTurnos);
      if (verInventario) pedir(get<any[]>('/inventario/stock'), setStock);
      const r = await Promise.allSettled(tareas);
      if (vivo) setFallo(r.some((x) => x.status === 'rejected'));
    };
    cargar();
    const t = setInterval(() => document.visibilityState === 'visible' && cargar(), 120_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    if (verEstado)
      get<any[]>('/monitoreo/sucursales')
        .then(setTiendas)
        .catch(() => setFallo(true));
  }, [verEstado]);

  const abiertos = turnos?.filter((t) => t.estado === 'ABIERTO') ?? [];
  const limite = diaRelativo(-7);
  const conDiferencia = turnos?.filter((t) => t.diferencia !== null && Number(t.diferencia) !== 0 && new Date(t.abiertoEn) >= limite) ?? [];
  const contar = (id: string) => stock?.filter(ESTADOS.find((e) => e.id === id)!.cumple).length ?? 0;
  const alertas = tiendas?.reduce((n, s) => n + s.alertas.length, 0) ?? 0;

  const corrige = puede(PERMISOS.PRODUCTO_GESTIONAR) && modo === 'central';
  const pendientes = [
    { n: ganancia?.hoy.aPerdida ?? 0, uno: 'producto vendido hoy a pérdida', varios: 'productos vendidos hoy a pérdida', ayuda: 'El costo guardado es mayor que el precio: revíselo', ruta: 'margenes?periodo=hoy&ver=perdida' },
    { n: contar('negativo'), uno: 'producto con existencia negativa', varios: 'productos con existencia negativa', ayuda: 'Se vendió más de lo registrado: cuéntelos', ruta: 'inventario?ver=negativo' },
    { n: contar('reponer'), uno: 'producto por reponer', varios: 'productos por reponer', ayuda: 'Están en el mínimo o por debajo', ruta: 'inventario?ver=reponer' },
    ...(verVentas
      ? [
          { n: contar('revisar'), uno: 'producto con costo mayor que el precio', varios: 'productos con costo mayor que el precio', ayuda: 'Puede ser el costo de la caja completa', ruta: corrige ? 'costos' : 'inventario?ver=revisar' },
          { n: contar('sincosto'), uno: 'producto sin costo', varios: 'productos sin costo', ayuda: 'Sin costo no se puede calcular la ganancia', ruta: corrige ? 'costos#sin' : 'inventario?ver=sincosto' },
        ]
      : []),
    { n: conDiferencia.length, uno: 'cierre de caja con diferencia', varios: 'cierres de caja con diferencia', ayuda: 'En los últimos 7 días', ruta: 'turnos?ver=diferencia' },
    { n: alertas, uno: 'aviso de las tiendas', varios: 'avisos de las tiendas', ayuda: 'Conexión, copias de seguridad o errores', ruta: 'monitoreo' },
  ].filter((p) => p.n > 0);
  const revisado = (!verInventario || stock) && (!verTurnos || turnos) && (!verEstado || tiendas);

  const accesos: { t: string; icono: Icono; ruta: string; ver: boolean }[] = [
    { t: 'Productos y precios', icono: IconoEtiqueta, ruta: 'productos', ver: puede(PERMISOS.PRODUCTO_VER) },
    { t: 'Recibir mercancía', icono: IconoCamion, ruta: 'recibir', ver: puede(PERMISOS.COMPRA_REGISTRAR) && modo === 'store' },
    { t: 'Inventario', icono: IconoBodega, ruta: 'inventario', ver: verInventario },
    { t: 'Ventas', icono: IconoBarras, ruta: 'reportes', ver: verVentas },
    { t: 'Ganancias', icono: IconoGanancia, ruta: 'margenes', ver: verVentas },
  ];
  const ir = (ruta: string) => nav(`/admin/${ruta}`);
  const fecha = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo={`Hola, ${usuario?.nombre.split(' ')[0] ?? ''}`} ayuda={fecha.charAt(0).toUpperCase() + fecha.slice(1)}>
        {verVentas && (
          <Boton icono={IconoCelular} onClick={() => setResumen(true)}>
            Enviar resumen
          </Boton>
        )}
      </EncabezadoPagina>
      {resumen && <ResumenDia central={modo === 'central'} onCerrar={() => setResumen(false)} />}
      {fallo && <div className="rounded-xl bg-amber-50 p-3 text-amber-900">No se pudo cargar parte de la información. Se intentará de nuevo en unos minutos.</div>}

      {(verVentas || verTurnos) && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {verVentas && (
            <>
              <Cifra className="max-lg:col-span-2" t="Ventas de hoy" v={ventas ? dinero(ventas.hoy.total) : '…'} sub={ventas ? `Ayer, todo el día: ${dinero(ventas.ayer.total)}` : undefined} onClick={() => ir('reportes')} />
              <Cifra
                className="max-lg:col-span-2"
                t="Ganancia de hoy"
                negativo={!!ganancia && ganancia.hoy.ganancia < 0}
                v={ganancia ? dinero(ganancia.hoy.ganancia) : '…'}
                sub={ganancia ? `Ayer: ${dinero(ganancia.ayer.ganancia)}${ganancia.hoy.sinCosto > 0 ? ` · sin contar ${dinero(ganancia.hoy.sinCosto)} vendidos sin costo` : ''}` : undefined}
                onClick={() => ir('margenes?periodo=hoy')}
              />
              <Cifra t="Recibos de hoy" v={ventas ? String(ventas.hoy.recibos) : '…'} sub={ventas ? `Ayer: ${ventas.ayer.recibos}` : undefined} onClick={() => ir('reportes')} />
            </>
          )}
          {verTurnos && (
            <Cifra
              t="Cajas abiertas"
              v={turnos ? String(abiertos.length) : '…'}
              sub={abiertos.map((t) => `${t.caja ?? 'Caja'}: ${t.cajero ?? '—'}`).join(' · ') || undefined}
              onClick={() => ir('turnos?ver=abiertos')}
            />
          )}
        </div>
      )}

      {(verInventario || verTurnos || verEstado) && (
        <Tarjeta titulo="Por atender">
          {!revisado && !fallo && <p className="text-slate-500">Revisando…</p>}
          {revisado && pendientes.length === 0 && (
            <p className="flex items-center gap-2 text-marca-800">
              <IconoVisto className="h-5 w-5" /> Todo está al día.
            </p>
          )}
          <div className="-mx-4 -mb-4">
            {pendientes.map((p) => (
              <button key={p.ruta} type="button" onClick={() => ir(p.ruta)} className="flex w-full items-center gap-4 border-t px-4 py-3 text-left hover:bg-slate-50">
                <span className="w-10 shrink-0 text-right text-2xl font-bold text-amber-900">{p.n}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-slate-900">{p.n === 1 ? p.uno : p.varios}</span>
                  <span className="text-sm text-slate-500">{p.ayuda}</span>
                </span>
                <IconoDerecha className="h-5 w-5 shrink-0 text-slate-400" />
              </button>
            ))}
          </div>
        </Tarjeta>
      )}

      <Tarjeta titulo="Ir a">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {accesos
            .filter((a) => a.ver)
            .map((a) => (
              <button key={a.ruta} type="button" onClick={() => ir(a.ruta)} className="flex min-h-14 items-center gap-3 rounded-lg border border-slate-300 px-3 text-left font-medium hover:bg-slate-50">
                <a.icono className="h-5 w-5 shrink-0" />
                {a.t}
              </button>
            ))}
        </div>
      </Tarjeta>
    </div>
  );
}
