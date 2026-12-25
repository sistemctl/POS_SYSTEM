import { useEffect, useMemo, useRef, useState } from 'react';
import { costoPorCaja, costoPorUnidad, PERMISOS, unidadCosto } from '@pos/shared';
import { ApiError, del, get, post, put } from '../lib/api';
import { dinero } from '../lib/config';
import { confirmarCostos } from '../lib/costos';
import { usePermiso } from '../store/sesion';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CantidadCajas, EnCajas } from '../components/Cajas';
import { Boton, Campo, EncabezadoPagina, Etiqueta, Indicador, inputCls, Modal, NumPad, Tabla, toast } from '../components/ui';
import { IconoCamara, IconoCamion, IconoCerrar, IconoHoja, IconoMas, IconoMenos, IconoNumeral } from '../components/iconos';
import { Periodo } from '../components/Periodo';
import { diaIso, diaRelativo } from '../lib/fechas';
import { useModoServidor } from './AdminLayout';
import { imprimirReporteCierre, type ResumenTurno } from '../lib/reporteCierre';
import { nombreMetodo } from '../pos/metodos';
import ConteoExcel from './ConteoExcel';
import { ESTADOS } from './estadosInventario';
import { Camara, pitido } from './AltaRapida';

function SelectorProductos({ valor, onChange }: { valor: string[]; onChange: (v: string[]) => void }) {
  const [buscar, setBuscar] = useState('');
  const [res, setRes] = useState<any[]>([]);
  const [nombres, setNombres] = useState<Record<string, string>>({});
  useEffect(() => {
    valor.forEach((id) => !nombres[id] && get(`/catalogo/productos/${id}`).then((p) => setNombres((n) => ({ ...n, [id]: p.nombre }))).catch(() => undefined));
  }, [valor]);
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-2">
        {valor.map((id) => (
          <span key={id} className="flex items-center gap-1 rounded-md bg-slate-100 py-1 pl-3 pr-1">
            {nombres[id] ?? '…'}
            <button type="button" aria-label="Quitar" className="p-1.5 text-slate-500 hover:text-red-700" onClick={() => onChange(valor.filter((x) => x !== id))}>
              <IconoCerrar className="h-4 w-4" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input className={`${inputCls} flex-1`} placeholder="Buscar producto para agregar" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <Boton onClick={() => get(`/catalogo/productos?buscar=${encodeURIComponent(buscar)}&porPagina=10`).then((r) => setRes(r.items))}>Buscar</Boton>
      </div>
      {res.map((p) => (
        <button
          key={p.id}
          className="mt-1 block w-full rounded border p-2 text-left hover:bg-slate-50"
          onClick={() => {
            setNombres((n) => ({ ...n, [p.id]: p.nombre }));
            if (!valor.includes(p.id)) onChange([...valor, p.id]);
          }}
        >
          {p.nombre} · {dinero(p.precio)}
        </button>
      ))}
    </div>
  );
}

// ───────────────────────── Promociones ─────────────────────────
const vigencia = (p: any) => {
  const f = (v: string) => new Date(v).toLocaleDateString('es');
  return p.desde && p.hasta ? `del ${f(p.desde)} al ${f(p.hasta)}` : p.desde ? `desde el ${f(p.desde)}` : p.hasta ? `hasta el ${f(p.hasta)}` : 'sin fecha de fin';
};
function EstadoPromo({ p }: { p: any }) {
  const ahora = new Date();
  if (!p.activa) return <Etiqueta>Inactiva</Etiqueta>;
  if (p.hasta && new Date(p.hasta) < ahora) return <Etiqueta>Terminó</Etiqueta>;
  if (p.desde && new Date(p.desde) > ahora) return <Etiqueta tono="alerta">Empieza después</Etiqueta>;
  return <Etiqueta tono="ok">Funcionando</Etiqueta>;
}

export function Promociones() {
  const gestionar = usePermiso(PERMISOS.PROMOCION_GESTIONAR);
  const [items, setItems] = useState<any[]>([]);
  const [sucursales, setSucursales] = useState<any[]>([]);
  const [ed, setEd] = useState<any | null>(null);
  const cargar = () => get('/catalogo/promociones').then(setItems).catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
    get('/sucursales').then(setSucursales);
  }, []);

  const guardar = async () => {
    // El día completo en hora local: empieza a las 00:00 y termina a las 23:59
    const fecha = (v: string | null, hora: string) => (v ? new Date(`${v}T${hora}`).toISOString() : null);
    const body = {
      nombre: ed.nombre,
      tipo: ed.tipo,
      productoIds: ed.productoIds,
      porcentaje: ed.tipo === 'PORCENTAJE' ? String(ed.porcentaje) : null,
      llevar: ed.tipo === 'NXM' ? Number(ed.llevar) : null,
      pagar: ed.tipo === 'NXM' ? Number(ed.pagar) : null,
      cantidadMinima: ed.tipo === 'PRECIO_CANTIDAD' ? String(ed.cantidadMinima) : null,
      precioPromo: ed.tipo === 'PRECIO_CANTIDAD' ? String(ed.precioPromo) : null,
      sucursalId: ed.sucursalId || null,
      desde: fecha(ed.desde, '00:00:00'),
      hasta: fecha(ed.hasta, '23:59:59.999'),
      activa: ed.activa,
    };
    try {
      ed.id ? await put(`/catalogo/promociones/${ed.id}`, body) : await post('/catalogo/promociones', body);
      setEd(null);
      cargar();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const descripcion = (p: any) =>
    p.tipo === 'NXM' ? `${p.llevar}x${p.pagar}` : p.tipo === 'PORCENTAJE' ? `${p.porcentaje}% de descuento` : `Desde ${p.cantidadMinima} a ${dinero(p.precioPromo)} c/u`;

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Promociones" ayuda="Descuentos que la caja aplica sola">
        {gestionar && (
          <Boton variante="primario" icono={IconoMas} onClick={() => setEd({ nombre: '', tipo: 'NXM', productoIds: [], llevar: 2, pagar: 1, porcentaje: 10, cantidadMinima: 3, precioPromo: '', sucursalId: '', desde: '', hasta: '', activa: true })}>
            Nueva promoción
          </Boton>
        )}
      </EncabezadoPagina>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {items.map((p) => (
          <button key={p.id} onClick={() => gestionar && setEd({ ...p, desde: p.desde ? diaIso(new Date(p.desde)) : '', hasta: p.hasta ? diaIso(new Date(p.hasta)) : '', sucursalId: p.sucursalId ?? '' })} className="rounded-xl border bg-white p-4 text-left">
            <div className="text-lg font-bold">
              {p.nombre} <EstadoPromo p={p} />
            </div>
            <div className="text-slate-600">{descripcion(p)}</div>
            <div className="text-sm text-slate-500">
              {p.productoIds.length === 1 ? '1 producto' : `${p.productoIds.length} productos`} · {vigencia(p)}
            </div>
          </button>
        ))}
      </div>
      {!items.length && <p className="rounded-xl border bg-white p-6 text-center text-slate-500">Todavía no hay promociones.</p>}
      {ed && (
        <Modal titulo={ed.id ? 'Editar promoción' : 'Nueva promoción'} onCerrar={() => setEd(null)} ancho="max-w-3xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Campo etiqueta="Nombre (aparece en el recibo y la caja)">
              <input className={inputCls} value={ed.nombre} onChange={(e) => setEd({ ...ed, nombre: e.target.value })} />
            </Campo>
            <Campo etiqueta="Tipo">
              <select className={inputCls} value={ed.tipo} onChange={(e) => setEd({ ...ed, tipo: e.target.value })}>
                <option value="NXM">Lleva N paga M (2x1, 3x2…)</option>
                <option value="PORCENTAJE">Porcentaje de descuento</option>
                <option value="PRECIO_CANTIDAD">Precio especial por cantidad</option>
              </select>
            </Campo>
            {ed.tipo === 'NXM' && (
              <>
                <Campo etiqueta="Lleva">
                  <input className={inputCls} type="number" value={ed.llevar ?? ''} onChange={(e) => setEd({ ...ed, llevar: e.target.value })} />
                </Campo>
                <Campo etiqueta="Paga">
                  <input className={inputCls} type="number" value={ed.pagar ?? ''} onChange={(e) => setEd({ ...ed, pagar: e.target.value })} />
                </Campo>
              </>
            )}
            {ed.tipo === 'PORCENTAJE' && (
              <Campo etiqueta="Porcentaje">
                <input className={inputCls} type="number" value={ed.porcentaje ?? ''} onChange={(e) => setEd({ ...ed, porcentaje: e.target.value })} />
              </Campo>
            )}
            {ed.tipo === 'PRECIO_CANTIDAD' && (
              <>
                <Campo etiqueta="Cantidad mínima">
                  <input className={inputCls} type="number" value={ed.cantidadMinima ?? ''} onChange={(e) => setEd({ ...ed, cantidadMinima: e.target.value })} />
                </Campo>
                <Campo etiqueta="Precio unitario promocional">
                  <input className={inputCls} type="number" step="0.01" value={ed.precioPromo ?? ''} onChange={(e) => setEd({ ...ed, precioPromo: e.target.value })} />
                </Campo>
              </>
            )}
            <Campo etiqueta="Tienda">
              <select className={inputCls} value={ed.sucursalId} onChange={(e) => setEd({ ...ed, sucursalId: e.target.value })}>
                <option value="">Todas</option>
                {sucursales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <label className="flex items-center gap-3 text-lg">
              <input type="checkbox" className="h-7 w-7" checked={ed.activa} onChange={(e) => setEd({ ...ed, activa: e.target.checked })} />
              Activa
            </label>
            <Campo etiqueta="Desde">
              <input className={inputCls} type="date" value={ed.desde ?? ''} onChange={(e) => setEd({ ...ed, desde: e.target.value })} />
            </Campo>
            <Campo etiqueta="Hasta">
              <input className={inputCls} type="date" value={ed.hasta ?? ''} onChange={(e) => setEd({ ...ed, hasta: e.target.value })} />
            </Campo>
            <div className="sm:col-span-2">
              <Campo etiqueta="Productos">
                <SelectorProductos valor={ed.productoIds} onChange={(v) => setEd({ ...ed, productoIds: v })} />
              </Campo>
            </div>
          </div>
          <div className="mt-4 flex justify-between">
            {ed.id ? (
              <Boton variante="peligro" onClick={async () => { if (!confirm('¿Eliminar esta promoción?')) return; await del(`/catalogo/promociones/${ed.id}`).catch((e) => toast.error(e.message)); setEd(null); cargar(); }}>
                Eliminar
              </Boton>
            ) : <span />}
            <Boton variante="primario" className="min-w-36 sm:w-48" onClick={guardar}>
              Guardar
            </Boton>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ───────────────────────── Inventario ─────────────────────────
const TIPO_MOV: Record<string, string> = {
  VENTA: 'Venta',
  ANULACION: 'Venta anulada (regresa)',
  COMPRA: 'Llegó mercancía',
  AJUSTE: 'Corrección por conteo',
  MERMA: 'Pérdida',
  TRANSFERENCIA_ENTRADA: 'Recibido de otra tienda',
  TRANSFERENCIA_SALIDA: 'Enviado a otra tienda',
};
const MOTIVOS_PERDIDA = ['Vencido', 'Dañado', 'Robo', 'Consumo interno'];

/** Muestra una cantidad sin ceros de más: 12, 1,25 kg… */
const cant = (v: string | number, unidad?: string) =>
  `${Number(v).toLocaleString('es', { maximumFractionDigits: 3 })}${unidad ? ' ' + unidad.toLowerCase() : ''}`;

type Accion = 'ENTRADA' | 'CONTEO' | 'PERDIDA';

const ORDENES_INV: { id: string; texto: string; comparar?: (a: any, b: any) => number }[] = [
  { id: '', texto: 'Nombre (A–Z)' },
  { id: 'mas', texto: 'Más existencia', comparar: (a, b) => Number(b.stock) - Number(a.stock) },
  { id: 'menos', texto: 'Menos existencia', comparar: (a, b) => Number(a.stock) - Number(b.stock) },
];

export function Inventario() {
  const nav = useNavigate();
  const modo = useModoServidor();
  // Entradas, conteos y pérdidas se registran en el servidor de la tienda (el central no tiene sucursal propia)
  const enTienda = modo === 'store';
  const puedeComprar = usePermiso(PERMISOS.COMPRA_REGISTRAR) && enTienda;
  const puedeAjustar = usePermiso(PERMISOS.INVENTARIO_AJUSTAR) && enTienda;
  const [buscar, setBuscar] = useState('');
  const [categorias, setCategorias] = useState<{ id: string; nombre: string }[]>([]);
  const [categoria, setCategoria] = useState('');
  const [q] = useSearchParams();
  const [estado, setEstado] = useState('');
  // Inicio abre la lista ya filtrada: inventario?ver=reponer
  useEffect(() => setEstado(ESTADOS.some((e) => e.id === q.get('ver')) ? q.get('ver')! : ''), [q]);
  const [orden, setOrden] = useState('');
  /** En el celular los filtros se abren con un botón */
  const [verFiltros, setVerFiltros] = useState(false);
  useEffect(() => {
    get('/catalogo/categorias').then(setCategorias).catch(() => undefined);
  }, []);
  const [stock, setStock] = useState<any[]>([]);
  const verCostos = usePermiso(PERMISOS.REPORTE_SUCURSAL);
  const [producto, setProducto] = useState<any | null>(null);
  const [historial, setHistorial] = useState<any[] | null>(null);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [cantidad, setCantidad] = useState('');
  const [costo, setCosto] = useState('');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [conteoExcel, setConteoExcel] = useState(false);
  const buscarRef = useRef<HTMLInputElement>(null);
  const [camara, setCamara] = useState(false);
  /** El producto se abrió con la cámara: al cerrarlo se vuelve a encender para escanear el siguiente */
  const conCamara = useRef(false);

  const cargar = async (texto = buscar, abrirSiUnico = false) => {
    try {
      const r = await get(`/inventario/stock?buscar=${encodeURIComponent(texto.trim())}`);
      setStock(r);
      // Si se escaneó un código y hay un solo producto, se abre directo
      if (abrirSiUnico && r.length === 1) abrir(r[0]);
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  // Busca mientras se escribe (con una pequeña pausa)
  useEffect(() => {
    const t = setTimeout(() => cargar(), 300);
    return () => clearTimeout(t);
  }, [buscar]);

  const activos = [categoria, estado, orden].filter(Boolean).length;
  const quitarFiltros = () => {
    setCategoria('');
    setEstado('');
    setOrden('');
  };
  const visibles = useMemo(() => {
    const cumple = ESTADOS.find((e) => e.id === estado)!.cumple;
    const r = stock.filter((p) => (!categoria || (categoria === 'ninguna' ? !p.categoriaId : p.categoriaId === categoria)) && cumple(p));
    const comparar = ORDENES_INV.find((o) => o.id === orden)?.comparar;
    return comparar ? r.sort(comparar) : r;
  }, [stock, categoria, estado, orden]);

  const abrir = (p: any) => {
    setProducto(p);
    setAccion(null);
    setHistorial(null);
  };
  /** Código leído con la cámara: abre el producto exacto */
  const escaneado = async (codigo: string) => {
    setCamara(false);
    const consultar = (c: string) => get(`/inventario/producto/${encodeURIComponent(c)}`);
    const noExiste = (e: unknown) => e instanceof ApiError && e.status === 404;
    try {
      const p = await consultar(codigo).catch((e) => {
        // Un mismo UPC se puede leer con 12 dígitos o con un 0 adelante (EAN-13)
        const otro = /^0\d{12}$/.test(codigo) ? codigo.slice(1) : /^\d{12}$/.test(codigo) ? `0${codigo}` : null;
        if (!otro || !noExiste(e)) throw e;
        return consultar(otro);
      });
      pitido(true);
      conCamara.current = true;
      abrir(p);
    } catch (e: any) {
      pitido(false);
      toast.error(noExiste(e) ? `No existe un producto con el código ${codigo}` : e.message);
    }
  };
  const cerrar = () => {
    setProducto(null);
    setAccion(null);
    setHistorial(null);
    if (conCamara.current) {
      conCamara.current = false;
      setCamara(true);
      return;
    }
    setTimeout(() => buscarRef.current?.focus(), 50);
  };
  /** Unidades por caja, si el producto se vende así: la cantidad se escribe en cajas y sueltas, y el costo es el de la caja */
  const porCaja: number | null = producto?.unidadesPorCaja ?? null;
  const elegir = (a: Accion) => {
    setAccion(a);
    setCantidad('');
    setCosto(a === 'ENTRADA' && Number(producto.costo) > 0 ? (porCaja ? costoPorCaja(producto.costo, porCaja) : String(Number(producto.costo))) : '');
    setNota(a === 'PERDIDA' ? MOTIVOS_PERDIDA[0] : '');
  };
  const verHistorial = () =>
    get(`/inventario/kardex/${producto.id}`)
      .then(setHistorial)
      .catch((e) => toast.error(e.message));

  const diferencia = accion === 'CONTEO' && cantidad !== '' ? Number(cantidad) - Number(producto?.stock ?? 0) : null;

  const guardar = async () => {
    if (!producto || !accion) return;
    if (cantidad === '' || (accion !== 'CONTEO' && Number(cantidad) <= 0)) return toast.error('Escriba la cantidad');
    const costoUnidad = costo && porCaja ? costoPorUnidad(costo, porCaja) : costo;
    if (accion === 'ENTRADA' && !confirmarCostos([{ nombre: producto.nombre, costo: costoUnidad, precio: producto.precio, pesable: producto.pesable, unidad: producto.unidad }])) return;
    setGuardando(true);
    try {
      if (accion === 'ENTRADA') {
        await post('/inventario/compras', { documento: nota.trim() || null, items: [{ productoId: producto.id, cantidad, costoUnitario: costoUnidad || undefined }] });
        toast.ok(`Se sumaron ${cant(cantidad, producto.unidad)}`);
      } else if (accion === 'CONTEO') {
        await post('/inventario/conteo', { motivo: nota.trim() || null, items: [{ productoId: producto.id, contado: cantidad }] });
        toast.ok(diferencia === 0 ? 'El conteo coincide, no hubo cambios' : `Inventario corregido a ${cant(cantidad, producto.unidad)}`);
      } else {
        await post('/inventario/ajustes', { tipo: 'MERMA', motivo: nota.trim().length >= 3 ? nota.trim() : 'Pérdida', items: [{ productoId: producto.id, cantidad }] });
        toast.ok(`Se descontaron ${cant(cantidad, producto.unidad)}`);
      }
      cerrar();
      cargar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const tituloAccion: Record<Accion, string> = {
    ENTRADA: '¿Cuántas llegaron?',
    CONTEO: '¿Cuántas hay realmente?',
    PERDIDA: '¿Cuántas se perdieron?',
  };

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Inventario" ayuda="Cuánto hay de cada producto">
        {puedeAjustar && <Boton icono={IconoHoja} onClick={() => setConteoExcel(true)}>Cargar conteo desde Excel</Boton>}
        {puedeComprar && (
          <Boton variante="primario" icono={IconoCamion} onClick={() => nav('/admin/recibir')}>
            Recibir mercancía
          </Boton>
        )}
      </EncabezadoPagina>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {['reponer', 'agotado', 'negativo'].map((id) => {
          const e = ESTADOS.find((x) => x.id === id)!;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={estado === id}
              onClick={() => setEstado(estado === id ? '' : id)}
              className={`min-w-0 rounded-xl border p-3 text-left sm:p-4 ${estado === id ? 'border-marca-600 bg-marca-50' : 'bg-white hover:border-marca-600'}`}
            >
              <span className="block text-sm text-slate-600">{e.texto}</span>
              <span className="block text-xl font-bold text-slate-900 sm:text-2xl">{stock.filter(e.cumple).length}</span>
            </button>
          );
        })}
      </div>
      <div>
        <div className="flex gap-2">
          <input
            ref={buscarRef}
            autoFocus
            className={`${inputCls} flex-1 text-xl`}
            placeholder="Escanee el código o escriba el nombre del producto"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && cargar(buscar, true)}
          />
          <Boton icono={camara ? IconoCerrar : IconoCamara} aria-pressed={camara} onClick={() => setCamara(!camara)}>
            {camara ? 'Cerrar' : 'Cámara'}
          </Boton>
        </div>
        {camara && (
          <>
            <Camara onCodigo={escaneado} />
            <p className="mt-2 text-center text-sm text-slate-500">Apunte al código de barras del producto</p>
          </>
        )}
        <Boton className="mt-2 w-full sm:hidden" aria-expanded={verFiltros} onClick={() => setVerFiltros(!verFiltros)}>
          {verFiltros ? 'Ocultar filtros' : activos ? `Filtros (${activos})` : 'Filtros'}
        </Boton>
        <div className={`mt-3 grid gap-3 sm:grid-cols-3 ${verFiltros ? '' : 'max-sm:hidden'}`}>
          <Campo etiqueta="Categoría">
            <select className={inputCls} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
              <option value="">Todas</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
              <option value="ninguna">Sin categoría</option>
            </select>
          </Campo>
          <Campo etiqueta="Mostrar">
            <select className={inputCls} value={estado} onChange={(e) => setEstado(e.target.value)}>
              {ESTADOS.filter((e) => !e.costo || verCostos).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.texto}
                </option>
              ))}
            </select>
          </Campo>
          <Campo etiqueta="Ordenar por">
            <select className={inputCls} value={orden} onChange={(e) => setOrden(e.target.value)}>
              {ORDENES_INV.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.texto}
                </option>
              ))}
            </select>
          </Campo>
        </div>
      </div>
      {modo === 'central' ? (
        <p className="rounded-xl bg-amber-50 p-3 text-amber-900">
          Aquí ve las existencias de todas las tiendas juntas. Para recibir mercancía, contar o registrar pérdidas, abra esta pantalla en el servidor de la tienda.
        </p>
      ) : (
        <p className="text-sm text-slate-500">Toque un producto para registrar mercancía que llegó, corregir la cantidad o descontar pérdidas.</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700">
        <span>
          <b>{visibles.length}</b> {visibles.length === 1 ? 'producto' : 'productos'}
        </span>
        {activos > 0 && (
          <Boton className="h-11 min-h-0" onClick={quitarFiltros}>
            Quitar filtros
          </Boton>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border bg-white">
        {visibles.length === 0 && <p className="p-6 text-center text-slate-500">{stock.length ? 'Ningún producto cumple los filtros.' : 'No se encontraron productos.'}</p>}
        {visibles.map((p) => (
          <button key={p.id} type="button" onClick={() => abrir(p)} className={`flex w-full items-center gap-4 border-t px-4 py-3 text-left first:border-t-0 hover:bg-slate-50 active:bg-slate-100`}>
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-medium">{p.nombre}</span>
              <span className="text-sm text-slate-500">
                Código {p.sku} · mínimo {cant(p.stockMinimo)}
              </span>{' '}
              {p.bajoMinimo && <Etiqueta tono="error">Reponer</Etiqueta>}
            </span>
            <span className={`shrink-0 text-right text-xl font-bold sm:w-36 ${Number(p.stock) < 0 || p.bajoMinimo ? 'text-red-700' : ''}`}>{cant(p.stock, p.unidad)}
              <EnCajas cantidad={p.stock} unidades={p.unidadesPorCaja} />
            </span>
          </button>
        ))}
      </div>

      {producto && (
        <Modal titulo={producto.nombre} onCerrar={cerrar} ancho={historial ? 'max-w-4xl' : 'max-w-lg'}>
          <div className="mb-4 rounded-xl bg-slate-100 p-4 text-center">
            <div className="text-sm text-slate-500">Hay en la tienda</div>
            <div className={`text-4xl font-bold ${Number(producto.stock) < 0 || producto.bajoMinimo ? 'text-red-600' : ''}`}>{cant(producto.stock, producto.unidad)}</div>
            <EnCajas cantidad={producto.stock} unidades={porCaja} />
            {Number(producto.stock) < 0 && <div className="mt-1 text-sm text-red-600">Se vendió más de lo registrado. Haga un conteo para corregirlo.</div>}
          </div>

          {!accion && !historial && (
            <div className="grid gap-3">
              {puedeComprar && (
                <Boton variante="primario" icono={IconoMas} className="h-16 text-lg" onClick={() => elegir('ENTRADA')}>
                  Llegó mercancía
                </Boton>
              )}
              {puedeAjustar && (
                <Boton icono={IconoNumeral} className="h-16 text-lg" onClick={() => elegir('CONTEO')}>
                  Contar y corregir
                </Boton>
              )}
              {puedeAjustar && (
                <Boton icono={IconoMenos} className="h-16 text-lg" onClick={() => elegir('PERDIDA')}>
                  Pérdida (vencido, dañado…)
                </Boton>
              )}
              <Boton className="h-14" onClick={verHistorial}>
                Ver historial
              </Boton>
            </div>
          )}

          {accion && (
            <div className="space-y-3">
              <div className="text-lg font-bold">{tituloAccion[accion]}</div>
              {porCaja ? (
                <CantidadCajas key={accion} unidades={porCaja} onChange={setCantidad} autoFocus />
              ) : (
                <>
              <input className={`${inputCls} w-full text-center text-3xl`} inputMode="decimal" autoFocus value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(',', '.').replace(/[^0-9.]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && guardar()} />
              <NumPad valor={cantidad} onChange={setCantidad} decimales={producto.pesable || producto.unidad !== 'UND'} />
                </>
              )}

              {diferencia !== null && (
                <div className={`rounded-lg p-3 text-center text-lg ${diferencia === 0 ? 'bg-slate-100' : diferencia > 0 ? 'bg-marca-50 text-marca-800' : 'bg-red-50 text-red-700'}`}>
                  {diferencia === 0 ? 'Coincide con el sistema' : diferencia > 0 ? `Se sumarán ${cant(diferencia, producto.unidad)}` : `Se descontarán ${cant(-diferencia, producto.unidad)}`}
                </div>
              )}

              {accion === 'ENTRADA' && (
                <>
                  <Campo etiqueta={porCaja ? `Costo de la caja de ${porCaja} (opcional)` : `Costo de ${unidadCosto(producto)} (opcional)`}>
                    <input className={`${inputCls} w-full`} inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value.replace(',', '.').replace(/[^0-9.]/g, ''))} />
                  </Campo>
                  <Campo etiqueta="N.º de factura (opcional)">
                    <input className={`${inputCls} w-full`} value={nota} onChange={(e) => setNota(e.target.value)} />
                  </Campo>
                </>
              )}
              {accion === 'PERDIDA' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {MOTIVOS_PERDIDA.map((m) => (
                    <button key={m} type="button" onClick={() => setNota(m)} className={`btn-touch h-12 border ${nota === m ? 'border-marca-600 bg-marca-50 text-marca-800' : 'border-slate-300 bg-white'}`}>
                      {m}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                <Boton className="h-14" onClick={() => setAccion(null)}>
                  Volver
                </Boton>
                <Boton variante="primario" className="h-14 text-lg" disabled={guardando || cantidad === ''} onClick={guardar}>
                  {guardando ? 'Guardando…' : 'Guardar'}
                </Boton>
              </div>
            </div>
          )}

          {historial && (
            <div className="space-y-3">
              <Tabla
                filas={historial}
                clave={(m) => m.id}
                vacio="Todavía no hay movimientos."
                columnas={[
                  { titulo: 'Fecha', className: 'whitespace-nowrap text-sm', celda: (m) => new Date(m.creadoEn).toLocaleString('es') },
                  { titulo: 'Qué pasó', celda: (m) => TIPO_MOV[m.tipo] ?? m.tipo },
                  {
                    titulo: 'Cantidad',
                    derecha: true,
                    celda: (m) => (
                      <span className={Number(m.cantidad) < 0 ? 'text-red-700' : 'text-marca-800'}>
                        {Number(m.cantidad) > 0 ? '+' : ''}
                        {cant(m.cantidad)}
                      </span>
                    ),
                  },
                  { titulo: 'Quedaron', derecha: true, className: 'font-bold', celda: (m) => cant(m.saldo) },
                  { titulo: 'Detalle', className: 'text-sm text-slate-600', celda: (m) => m.motivo },
                ]}
              />
              <Boton className="h-14 w-full" onClick={() => setHistorial(null)}>
                Volver
              </Boton>
            </div>
          )}
        </Modal>
      )}
      {conteoExcel && <ConteoExcel onCerrar={() => setConteoExcel(false)} onTerminado={() => cargar()} />}
    </div>
  );
}

// ───────────────────────── Turnos ─────────────────────────
const fechaHora = (v?: string | null) => (v ? new Date(v).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export function Turnos() {
  const [turnos, setTurnos] = useState<any[]>([]);
  const [usuarios, setUsuarios] = useState<{ id: string; nombre: string }[]>([]);
  const [detalle, setDetalle] = useState<ResumenTurno | null>(null);
  const [q] = useSearchParams();
  // Una caja abierta puede llevar varios días: al buscar abiertas no se limita la fecha
  const [filtro, setFiltro] = useState(() => ({ desde: q.get('ver') === 'abiertos' ? '' : diaIso(diaRelativo(-7)), hasta: diaIso(new Date()), usuarioId: '', ver: q.get('ver') ?? '' }));

  const cargar = () => {
    const q = new URLSearchParams();
    if (filtro.desde) q.set('desde', new Date(`${filtro.desde}T00:00:00`).toISOString());
    if (filtro.hasta) q.set('hasta', new Date(`${filtro.hasta}T23:59:59.999`).toISOString());
    if (filtro.usuarioId) q.set('usuarioId', filtro.usuarioId);
    get<any[]>(`/turnos?${q}`).then(setTurnos).catch((e) => toast.error(e.message));
  };
  useEffect(() => {
    get<any[]>('/usuarios')
      .then((u) => setUsuarios(u.map((x) => ({ id: x.id, nombre: x.nombre }))))
      .catch(() => undefined);
  }, []);
  useEffect(cargar, [filtro]);

  const visibles = turnos.filter((t) => (filtro.ver === 'abiertos' ? t.estado === 'ABIERTO' : filtro.ver === 'diferencia' ? t.diferencia !== null && Number(t.diferencia) !== 0 : true));
  const conDiferencia = turnos.filter((t) => t.diferencia !== null && Number(t.diferencia) !== 0);
  const sumaDiferencias = conDiferencia.reduce((s, t) => s + Number(t.diferencia), 0);

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Cierres de caja" ayuda="Turnos de cada cajero y si la caja cuadró" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Indicador t="Turnos" v={String(turnos.length)} />
        <Indicador t="Cajas abiertas" v={String(turnos.filter((t) => t.estado === 'ABIERTO').length)} />
        <Indicador t="Con diferencia" v={String(conDiferencia.length)} />
        <Indicador t="Diferencia total" v={dinero(sumaDiferencias)} sub={sumaDiferencias < 0 ? 'Faltó dinero' : sumaDiferencias > 0 ? 'Sobró dinero' : 'Cuadrado'} tono={sumaDiferencias < 0 ? 'perdida' : undefined} />
      </div>
      <Periodo desde={filtro.desde} hasta={filtro.hasta} onCambio={(desde, hasta) => setFiltro({ ...filtro, desde, hasta })}>
        <Campo etiqueta="Cajero">
          <select className={inputCls} value={filtro.usuarioId} onChange={(e) => setFiltro({ ...filtro, usuarioId: e.target.value })}>
            <option value="">Todos</option>
            {usuarios.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Mostrar">
          <select className={inputCls} value={filtro.ver} onChange={(e) => setFiltro({ ...filtro, ver: e.target.value })}>
            <option value="">Todos los turnos</option>
            <option value="abiertos">Cajas abiertas</option>
            <option value="diferencia">Con diferencia</option>
          </select>
        </Campo>
      </Periodo>
      <Tabla
        marco
        filas={visibles}
        clave={(t) => t.id}
        vacio="No hay turnos en este periodo"
        onFila={(t) =>
          get<ResumenTurno>(`/turnos/${t.id}/resumen`)
            .then(setDetalle)
            .catch((e) => toast.error(e.message))
        }
        movil={(t) => (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900">
                {t.cajero ?? '—'} · {t.caja ?? '—'}
              </div>
              <div className="text-sm text-slate-500">Abrió {fechaHora(t.abiertoEn)}</div>
              {t.estado !== 'ABIERTO' && <div className="text-sm text-slate-500">Cerró {fechaHora(t.cerradoEn)}</div>}
            </div>
            <div className="shrink-0 text-right">{t.estado === 'ABIERTO' ? <Etiqueta tono="ok">Abierto</Etiqueta> : <Diferencia valor={t.diferencia} />}</div>
          </div>
        )}
        columnas={[
          { titulo: 'Apertura', className: 'whitespace-nowrap', celda: (t) => fechaHora(t.abiertoEn) },
          { titulo: 'Cierre', className: 'whitespace-nowrap', celda: (t) => fechaHora(t.cerradoEn) },
          { titulo: 'Caja', celda: (t) => t.caja ?? '—' },
          { titulo: 'Cajero', celda: (t) => t.cajero ?? '—' },
          { titulo: 'Estado', celda: (t) => (t.estado === 'ABIERTO' ? <Etiqueta tono="ok">Abierto</Etiqueta> : <Etiqueta>Cerrado</Etiqueta>) },
          { titulo: 'Esperado', derecha: true, className: 'whitespace-nowrap', celda: (t) => (t.montoCierreEsperado ? dinero(t.montoCierreEsperado) : '—') },
          { titulo: 'Contado', derecha: true, className: 'whitespace-nowrap', celda: (t) => (t.montoCierreDeclarado ? dinero(t.montoCierreDeclarado) : '—') },
          { titulo: 'Diferencia', derecha: true, className: 'whitespace-nowrap', celda: (t) => <Diferencia valor={t.diferencia} /> },
        ]}
      />
      {detalle && <DetalleTurno r={detalle} onCerrar={() => setDetalle(null)} />}
    </div>
  );
}

function DetalleTurno({ r, onCerrar }: { r: ResumenTurno; onCerrar: () => void }) {
  const dif = r.turno.diferencia !== null && r.turno.diferencia !== undefined ? Number(r.turno.diferencia) : null;
  const conteo = Object.entries(r.conteo ?? {})
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => Number(b) - Number(a));
  const fila = (a: string, b: string, cls = '') => (
    <div className={`flex justify-between border-b py-1 ${cls}`}>
      <span className="text-slate-600">{a}</span>
      <b>{b}</b>
    </div>
  );
  return (
    <Modal titulo={`Turno de ${r.cajero ?? '—'} · ${r.caja ?? ''}`} onCerrar={onCerrar} ancho="max-w-4xl">
      <div className="mb-3 text-sm text-slate-600">
        Apertura {fechaHora(r.turno.abiertoEn)} · Cierre {fechaHora(r.turno.cerradoEn)}
        {r.cerradoPor && r.cerradoPor !== r.cajero ? ` · cerrado por ${r.cerradoPor}` : ''}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <div>
          <div className="mb-1 font-bold">Ventas</div>
          {fila(`Recibos (${r.cantidadVentas})`, dinero(r.totalVentas))}
          {fila('Descuentos', dinero(r.totalDescuentos))}
          {fila(`Anuladas (${r.anuladas})`, dinero(r.totalAnulado))}
          <div className="mb-1 mt-3 font-bold">Formas de pago</div>
          {Object.entries(r.porMetodo).map(([m, v]) => fila(nombreMetodo(m), dinero(v)))}
        </div>
        <div>
          <div className="mb-1 font-bold">Efectivo</div>
          {fila('Fondo inicial', dinero(r.montoInicial))}
          {fila('+ Ingresos', dinero(r.ingresos))}
          {fila('- Retiros', dinero(r.retiros))}
          {fila('Esperado', dinero(r.efectivoEsperado))}
          {r.turno.montoCierreDeclarado != null && fila('Contado', dinero(r.turno.montoCierreDeclarado))}
          {dif !== null && (
            <div className={`mt-2 rounded-xl p-2 text-center text-lg font-bold ${dif === 0 ? 'bg-marca-100 text-marca-700' : 'bg-red-100 text-red-700'}`}>
              {dif === 0 ? 'Caja cuadrada' : `${dif > 0 ? 'Sobrante' : 'Faltante'}: ${dinero(Math.abs(dif))}`}
            </div>
          )}
          {r.turno.estado === 'CERRADO' && (
            <>
              <div className="mb-1 mt-3 font-bold">Conteo</div>
              {conteo.length ? (
                conteo.map(([d, n]) => fila(`${n} × ${dinero(d)}`, dinero(Number(d) * n)))
              ) : (
                <div className="text-sm text-slate-500">Total escrito directo, sin detalle</div>
              )}
            </>
          )}
        </div>
      </div>
      {r.observacion && (
        <div className="mt-4 rounded-xl bg-amber-50 p-3">
          <b>Observación del cajero:</b> {r.observacion}
        </div>
      )}
      {r.movimientos.length > 0 && (
        <div className="mt-4">
          <div className="mb-1 font-bold">Retiros e ingresos</div>
          <Tabla
            filas={r.movimientos}
            clave={(m) => m.id}
            columnas={[
              { titulo: 'Hora', celda: (m) => new Date(m.creadoEn).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) },
              { titulo: 'Tipo', celda: (m) => (m.tipo === 'RETIRO' ? 'Retiro' : 'Ingreso') },
              { titulo: 'Monto', derecha: true, className: 'whitespace-nowrap', celda: (m) => dinero(m.monto) },
              { titulo: 'Motivo', celda: (m) => m.motivo },
              { titulo: 'Registró', celda: (m) => m.usuario ?? '—' },
              { titulo: 'Autorizó', celda: (m) => m.autorizadoPor ?? '—' },
            ]}
          />
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        {r.turno.estado === 'CERRADO' && (
          <Boton onClick={() => imprimirReporteCierre(r, true).catch((e) => toast.error(`Impresora: ${e.message}`))}>Reimprimir reporte Z</Boton>
        )}
        <Boton variante="primario" onClick={onCerrar}>
          Cerrar
        </Boton>
      </div>
    </Modal>
  );
}

/** Diferencia del arqueo: cuadrada, sobrante (+) o faltante (−) */
function Diferencia({ valor }: { valor: string | number | null | undefined }) {
  if (valor === null || valor === undefined) return <>—</>;
  const d = Number(valor);
  if (d === 0) return <span className="font-semibold text-marca-800">Cuadrada</span>;
  return (
    <span className={`font-bold ${d < 0 ? 'text-red-700' : 'text-amber-900'}`}>
      {d > 0 ? '+' : ''}
      {dinero(d)}
    </span>
  );
}
