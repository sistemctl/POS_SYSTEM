import { useEffect, useMemo, useState } from 'react';
import { convertirPeso, costoPorPeso, estadoCosto, unidadCosto, unidadVentaPeso } from '@pos/shared';
import { useSearchParams } from 'react-router-dom';
import { get, post, put } from '../lib/api';
import { dinero } from '../lib/config';
import { confirmarCostos } from '../lib/costos';
import { rangosRapidos } from '../lib/fechas';
import { CAJA_VACIA, CamposCaja, revisarCaja, type DatosCaja } from '../components/Cajas';
import { Boton, Campo, EncabezadoPagina, Etiqueta, Indicador, inputCls, Modal, toast } from '../components/ui';
import { BotonRapido, Periodo } from '../components/Periodo';

const MOTIVO = { sin: 'Sin costo', mayor: 'Mayor que el precio', bajo: 'Demasiado bajo', ok: '' };

/** Costos equivocados: primero los productos, después las ventas que ya los usaron */
export default function Costos() {
  const [q, setQ] = useSearchParams();
  const ventas = q.get('ver') === 'ventas';
  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Corregir costos" ayuda="Con el costo correcto, las ganancias y la inversión son confiables" />
      <div className="flex gap-2">
        <BotonRapido activo={!ventas} onClick={() => setQ({})}>
          1. Productos
        </BotonRapido>
        <BotonRapido activo={ventas} onClick={() => setQ({ ver: 'ventas' })}>
          2. Ventas pasadas
        </BotonRapido>
      </div>
      {ventas ? <VentasPasadas /> : <Productos />}
    </div>
  );
}

function Productos() {
  const [lista, setLista] = useState<any[] | null>(null);
  const [nuevos, setNuevos] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [caja, setCaja] = useState<any | null>(null);
  const [bulto, setBulto] = useState<any | null>(null);
  const cargar = () =>
    get<any[]>('/inventario/stock')
      .then((x) => setLista(x.map((p) => ({ ...p, estado: estadoCosto(p.costo, p.precio) })).filter((p) => p.estado !== 'ok')))
      .catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
  }, []);
  // Primero los que más dañan la cifra; dentro de cada grupo, por nombre
  const orden = { mayor: 0, bajo: 1, sin: 2, ok: 3 } as Record<string, number>;
  const filas = useMemo(() => [...(lista ?? [])].sort((a, b) => orden[a.estado] - orden[b.estado] || a.nombre.localeCompare(b.nombre, 'es')), [lista]);
  const cambios = filas.filter((p) => Number(nuevos[p.id]) > 0);

  const guardar = async () => {
    if (!confirmarCostos(cambios.map((p) => ({ nombre: p.nombre, costo: nuevos[p.id], precio: p.precio, pesable: p.pesable, unidad: p.unidad })))) return;
    setGuardando(true);
    try {
      await put('/costos', { items: cambios.map((p) => ({ id: p.id, costo: nuevos[p.id] })) });
      toast.ok(cambios.length === 1 ? 'Costo guardado' : `${cambios.length} costos guardados`);
      setNuevos({});
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };

  if (!lista) return <p className="text-slate-500">Consultando…</p>;
  if (!filas.length) return <p className="rounded-xl border bg-white p-6 text-center text-marca-800">Todos los productos tienen un costo creíble.</p>;
  return (
    <>
      <p className="text-slate-700">
        Escriba lo que le cuesta <b>una unidad</b>, o <b>un kilo</b> si se vende por peso. Si solo sabe lo que pagó por la caja o el bulto, toque el botón y el sistema hace la división.
      </p>
      <div className="overflow-hidden rounded-xl border bg-white">
        {filas.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-3 first:border-t-0">
            <span className="min-w-0 flex-1 basis-52">
              <span className="block font-medium text-slate-900">{p.nombre}</span>
              <span className="text-sm text-slate-600">
                Precio {dinero(p.precio)}
                {p.pesable && ` por ${unidadCosto(p).split(' ')[1]}`} · costo {Number(p.costo) > 0 ? dinero(p.costo) : 'sin registrar'}
              </span>
            </span>
            <Etiqueta tono={p.estado === 'mayor' ? 'error' : 'alerta'}>{MOTIVO[p.estado as keyof typeof MOTIVO]}</Etiqueta>
            <span className="flex items-center gap-3 max-sm:w-full max-sm:justify-between">
              <Boton className="h-11 min-h-0" onClick={() => (p.pesable ? setBulto(p) : setCaja(p))}>
                {p.pesable ? 'Lo compré por bulto' : 'Es una caja'}
              </Boton>
              <input
                className={`${inputCls} w-32 text-right`}
                inputMode="decimal"
                placeholder={p.pesable ? `Costo ${unidadCosto(p).split(' ')[1]}` : 'Costo'}
                aria-label={`Costo de ${unidadCosto(p)} de ${p.nombre}`}
                value={nuevos[p.id] ?? ''}
                onChange={(e) => setNuevos({ ...nuevos, [p.id]: e.target.value.replace(',', '.').replace(/[^0-9.]/g, '') })}
              />
            </span>
          </div>
        ))}
      </div>
      {caja && (
        <EsCaja
          producto={caja}
          onCerrar={() => setCaja(null)}
          onGuardado={() => {
            setCaja(null);
            cargar();
          }}
        />
      )}
      {bulto && (
        <PorBulto
          producto={bulto}
          onCerrar={() => setBulto(null)}
          onGuardado={() => {
            const { [bulto.id]: _, ...resto } = nuevos;
            setNuevos(resto);
            setBulto(null);
            cargar();
          }}
        />
      )}
      <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 border-t bg-white px-4 py-3 lg:-mx-6 lg:px-6">
        <span className="text-slate-600">{filas.length} por corregir</span>
        <Boton variante="primario" disabled={!cambios.length || guardando} onClick={guardar}>
          {guardando ? 'Guardando…' : cambios.length ? `Guardar ${cambios.length}` : 'Guardar'}
        </Boton>
      </div>
    </>
  );
}

/** Costo de un producto por peso a partir de lo pagado por el bulto. El peso se pide siempre en kilos. */
function PorBulto({ producto: p, onCerrar, onGuardado }: { producto: any; onCerrar: () => void; onGuardado: () => void }) {
  const [f, setF] = useState({ pagado: '', kilos: '', danado: '' });
  const [guardando, setGuardando] = useState(false);
  const campo = (k: keyof typeof f) => ({
    className: inputCls,
    inputMode: 'decimal' as const,
    value: f[k],
    onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value.replace(',', '.').replace(/[^0-9.]/g, '') }),
  });
  const enVenta = (kg: string) => convertirPeso(Number(kg), 'KG', unidadVentaPeso(p.unidad));
  const costo = costoPorPeso(f.pagado, enVenta(f.kilos), enVenta(f.danado));
  const queda = Number(p.precio) - Number(costo);
  const guardar = async () => {
    if (!(Number(f.pagado) > 0)) return toast.error('Escriba cuánto pagó en total');
    if (!(Number(f.kilos) > 0)) return toast.error('Escriba cuántos kilos llegaron');
    if (!costo) return toast.error('Los kilos dañados deben ser menos que los que llegaron');
    if (!confirmarCostos([{ nombre: p.nombre, costo, precio: p.precio, pesable: true, unidad: p.unidad }])) return;
    setGuardando(true);
    try {
      await put('/costos', { items: [{ id: p.id, costo }] });
      toast.ok('Costo guardado');
      onGuardado();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };
  return (
    <Modal titulo={p.nombre} onCerrar={onCerrar}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Campo etiqueta="¿Cuánto pagó en total?">
          <input autoFocus {...campo('pagado')} />
        </Campo>
        <Campo etiqueta="¿Cuántos kilos llegaron?">
          <input {...campo('kilos')} />
        </Campo>
        <Campo etiqueta="Kilos que se dañan (opcional)">
          <input {...campo('danado')} />
        </Campo>
      </div>
      <p className="mt-2 text-sm text-slate-600">Si lo dañado también lo registra como pérdida en el inventario, déjelo vacío para no contarlo dos veces.</p>
      {costo && (
        <p className="mt-3 text-slate-700">
          Le cuesta <b>{dinero(costo)}</b> {unidadCosto(p)}. {queda < 0 ? 'Pierde' : 'Le quedan'} <b className={queda < 0 ? 'text-red-700' : 'text-marca-800'}>{dinero(Math.abs(queda))}</b>, sin descontar impuestos.
        </p>
      )}
      <Boton variante="primario" className="mt-4 w-full" disabled={guardando} onClick={guardar}>
        {guardando ? 'Guardando…' : 'Guardar costo'}
      </Boton>
    </Modal>
  );
}

/** Convierte el producto en «caja y unidad» sin salir de la lista */
function EsCaja({ producto: p, onCerrar, onGuardado }: { producto: any; onCerrar: () => void; onGuardado: () => void }) {
  const [f, setF] = useState<DatosCaja>({
    ...CAJA_VACIA,
    unidadesPorCaja: p.unidadesPorCaja ? String(p.unidadesPorCaja) : '',
    precioCaja: p.precioCaja ? String(Number(p.precioCaja)) : '',
    costoCaja: p.unidadesPorCaja ? '' : p.estado === 'mayor' ? String(Number(p.costo)) : '',
  });
  const [precio, setPrecio] = useState(String(Number(p.precio)));
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    const caja = revisarCaja(f, p.nombre, precio);
    if (!caja) return;
    setGuardando(true);
    try {
      const x = await get(`/catalogo/productos/${p.id}`);
      await put(`/catalogo/productos/${p.id}`, {
        ...x,
        ...caja,
        codigoCaja: caja.codigoCaja ?? x.codigoCaja,
        precio,
        codigos: x.codigos.map((c: any) => c.codigo),
        preciosSucursal: x.precios.map((s: any) => ({ sucursalId: s.sucursalId, precio: String(s.precio) })),
      });
      toast.ok(`${p.nombre.trim()} ya se vende por caja y por unidad`);
      onGuardado();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };
  return (
    <Modal titulo={p.nombre} onCerrar={onCerrar} ancho="max-w-2xl">
      <CamposCaja valor={f} onChange={setF} precio={precio} onPrecio={setPrecio} />
      <p className="mt-3 text-slate-700">
        La existencia se cuenta en unidades: el sistema tiene <b>{Number(p.stock).toLocaleString('es')}</b>. Si eran cajas, corríjala después en «Productos y precios».
      </p>
      <Boton variante="primario" className="mt-4 w-full" disabled={guardando} onClick={guardar}>
        {guardando ? 'Guardando…' : 'Guardar'}
      </Boton>
    </Modal>
  );
}

interface Vista {
  productos: { id: string; nombre: string; cantidad: number; costoAntes: number; costoNuevo: number; gananciaAntes: number; gananciaNueva: number }[];
  ultima: { id: string; fecha: string; lineas: number; desde: string; hasta: string } | null;
}

function VentasPasadas() {
  const [rango, setRango] = useState(() => {
    const { desde, hasta } = rangosRapidos()[3];
    return { desde, hasta };
  });
  const [d, setD] = useState<Vista | null>(null);
  const [quitados, setQuitados] = useState<Set<string>>(new Set());
  const [guardando, setGuardando] = useState(false);
  const cargar = () => {
    setD(null);
    setQuitados(new Set());
    return get<Vista>(`/costos/ventas?desde=${rango.desde}&hasta=${rango.hasta}`)
      .then(setD)
      .catch((e) => toast.error(e.message));
  };
  useEffect(() => {
    cargar();
  }, [rango]);
  const elegidos = d?.productos.filter((p) => !quitados.has(p.id)) ?? [];
  const antes = elegidos.reduce((s, p) => s + p.gananciaAntes, 0);
  const nueva = elegidos.reduce((s, p) => s + p.gananciaNueva, 0);

  const accion = async (hacer: () => Promise<string>) => {
    setGuardando(true);
    try {
      toast.ok(await hacer());
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };
  const corregir = () =>
    confirm(`Se cambiará el costo guardado en las ventas de ${elegidos.length} producto(s). Lo que pagaron los clientes no cambia. ¿Continuar?`) &&
    accion(async () => {
      const r = await post('/costos/ventas', { ...rango, productoIds: elegidos.map((p) => p.id) });
      return `Corregidas las ventas de ${r.productos} producto(s)`;
    });
  const deshacer = () =>
    confirm('Las ventas de la última corrección volverán al costo que tenían antes. ¿Continuar?') &&
    accion(async () => {
      await post('/costos/ventas/deshacer', { correccionId: d!.ultima!.id });
      return 'Corrección deshecha';
    });

  return (
    <>
      <p className="text-slate-700">
        Cada venta guarda el costo que tenía el producto ese día. Aquí se cambia el costo equivocado por el actual, para corregir la ganancia. El precio cobrado, la caja y el inventario <b>no cambian</b>.
      </p>
      <Periodo desde={rango.desde} hasta={rango.hasta} onCambio={(desde, hasta) => setRango({ desde, hasta })} />
      {!d && (
        <p role="status" className="text-slate-500">
          Consultando…
        </p>
      )}
      {d?.ultima && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-3">
          <span className="text-slate-700">Última corrección: {new Date(d.ultima.fecha).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })}</span>
          <Boton disabled={guardando} onClick={deshacer}>
            Deshacer
          </Boton>
        </div>
      )}
      {d && !d.productos.length && (
        <p className="rounded-xl border bg-white p-6 text-center text-slate-600">No hay ventas por corregir en estas fechas. Si corrigió un producto y no aparece, revise que su costo ya esté guardado en el paso 1.</p>
      )}
      {d && d.productos.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Indicador t="Ganancia sin corregir" v={dinero(antes)} tono={antes < 0 ? 'perdida' : undefined} />
            <Indicador t="Ganancia corregida" v={dinero(nueva)} tono={nueva < 0 ? 'perdida' : undefined} />
          </div>
          <div className="overflow-hidden rounded-xl border bg-white">
            {d.productos.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-center gap-4 border-t px-4 py-3 first:border-t-0 hover:bg-slate-50">
                <input
                  type="checkbox"
                  className="h-6 w-6 shrink-0"
                  checked={!quitados.has(p.id)}
                  onChange={() => {
                    const s = new Set(quitados);
                    if (!s.delete(p.id)) s.add(p.id);
                    setQuitados(s);
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-slate-900">{p.nombre}</span>
                  <span className="text-sm text-slate-600">
                    Vendidos {p.cantidad.toLocaleString('es', { maximumFractionDigits: 3 })} · costo {p.costoAntes > 0 ? dinero(p.costoAntes) : 'sin registrar'} → <b>{dinero(p.costoNuevo)}</b>
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold text-slate-900">{dinero(p.gananciaNueva)}</span>
                  <span className="text-sm text-slate-500">antes {dinero(p.gananciaAntes)}</span>
                </span>
              </label>
            ))}
          </div>
          <Boton variante="primario" className="w-full sm:w-auto" disabled={!elegidos.length || guardando} onClick={corregir}>
            {guardando ? 'Corrigiendo…' : `Corregir ventas de ${elegidos.length} ${elegidos.length === 1 ? 'producto' : 'productos'}`}
          </Boton>
        </>
      )}
    </>
  );
}
