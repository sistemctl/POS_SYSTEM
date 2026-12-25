import { useEffect, useState, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { costoPorCaja, PERMISOS, unidadCosto } from '@pos/shared';
import { del, descargar, get, leerComoDataUrl, post, put, urlMedia } from '../lib/api';
import { dinero } from '../lib/config';
import { confirmarCostos } from '../lib/costos';
import { parametros, useParametros } from '../store/parametros';
import { usePermiso } from '../store/sesion';
import { CAJA_VACIA, CamposCaja, CantidadCajas, EnCajas, revisarCaja } from '../components/Cajas';
import { Boton, Campo, EncabezadoPagina, Etiqueta, inputCls, Modal, Tabla, toast } from '../components/ui';
import { IconoCamara, IconoDerecha, IconoDescargar, IconoHoja, IconoImpresora, IconoIzquierda, IconoMas } from '../components/iconos';
import ImportarProductos from './ImportarProductos';
import { useModoServidor } from './AdminLayout';

/** Existencia de un producto en cada tienda (según lo sincronizado al central) */
interface Existencia {
  id: string;
  codigo: string;
  nombre: string;
  stock: string;
  /** Cantidad fijada desde aquí que la tienda aún no aplicó */
  pendiente: string | null;
}

const cantidad = (v: string | number) => Number(v).toLocaleString('es', { maximumFractionDigits: 3 });

interface Producto {
  id: string;
  sku: string;
  nombre: string;
  categoriaId: string | null;
  unidad: string;
  pesable: boolean;
  plu: string | null;
  precio: string;
  costo: string;
  tasaImpuesto: string;
  impuestoCodigo: string | null;
  stockMinimo: string;
  color: string | null;
  imagen: string | null;
  favorito: boolean;
  imprimirRecibo?: boolean;
  unidadesPorCaja?: number | null;
  precioCaja?: string | null;
  codigoCaja?: string | null;
  activo: boolean;
  codigos: { codigo: string }[];
  precios: { sucursalId: string; precio: string }[];
  categoria?: { nombre: string } | null;
  /** Existencia (solo en el listado) */
  stock?: string;
}

/** Existencia con su unidad; en rojo si está en el mínimo o por debajo */
function existencia(p: Producto) {
  return (
    <span className={`font-semibold ${Number(p.stock ?? 0) <= Number(p.stockMinimo) ? 'text-red-700' : ''}`}>
      {cantidad(p.stock ?? 0)}
      {p.unidad !== 'UND' && <span className="ml-1 text-sm font-normal text-slate-500">{p.unidad.toLowerCase()}</span>}
      <EnCajas cantidad={p.stock ?? 0} unidades={p.unidadesPorCaja} />
    </span>
  );
}

type Forma = '' | 'UNIDAD' | 'CAJA' | 'PESO';
const FORMAS: { id: Forma; texto: string; ayuda: string }[] = [
  { id: 'UNIDAD', texto: 'Por unidad', ayuda: 'Una gaseosa, un jabón' },
  { id: 'CAJA', texto: 'Por caja y por unidad', ayuda: 'La caja completa o suelto' },
  { id: 'PESO', texto: 'Por peso', ayuda: 'Carne, queso, verduras' },
];

const vacio = {
  sku: '',
  nombre: '',
  categoriaId: null as string | null,
  unidad: 'UND',
  pesable: false,
  /** '' = todavía no se ha respondido «¿Cómo se vende?» */
  forma: '' as Forma,
  caja: CAJA_VACIA,
  plu: '',
  precio: '0',
  costo: '0',
  tasaImpuesto: '0',
  impuestoCodigo: null as string | null,
  stockMinimo: '0',
  color: '',
  imagen: null as string | null,
  favorito: false,
  imprimirRecibo: true,
  activo: true,
  codigos: '',
  preciosSucursal: [] as { sucursalId: string; precio: string }[],
};

/** Marca o desmarca «Imprimir recibo al venderlo» en una categoría completa */
function RecibosPorCategoria({ categorias, onCerrar, onCambio }: { categorias: any[]; onCerrar: () => void; onCambio: () => void }) {
  const tope = useParametros((s) => s.p.caja.reciboDesde);
  const [categoriaId, setCategoriaId] = useState('');
  const [guardando, setGuardando] = useState(false);
  const aplicar = async (imprimir: boolean) => {
    setGuardando(true);
    try {
      const r = await put<{ cambiados: number }>(`/catalogo/categorias/${categoriaId}/recibo`, { imprimir });
      const n = r.cambiados;
      toast.ok(n ? `${n} ${n === 1 ? 'producto cambiado' : 'productos cambiados'}` : 'Todos los productos ya estaban así');
      onCambio();
      onCerrar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };
  return (
    <Modal titulo="Recibos por categoría" onCerrar={onCerrar} ancho="max-w-lg">
      <div className="space-y-4">
        <p className="text-slate-700">
          La caja no imprime el recibo cuando todos los productos de la venta están «Sin recibo»
          {tope > 0 ? ` y el total no pasa de ${dinero(tope)}` : ''}. La venta se registra igual.
        </p>
        <Campo etiqueta="Categoría">
          <select className={inputCls} value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
            <option value="">Elija una categoría</option>
            {categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <div className="grid gap-2 sm:grid-cols-2">
          <Boton disabled={!categoriaId || guardando} onClick={() => aplicar(false)}>
            Dejar sin recibo
          </Boton>
          <Boton variante="primario" disabled={!categoriaId || guardando} onClick={() => aplicar(true)}>
            Imprimir recibo
          </Boton>
        </div>
        <p className="text-sm text-slate-600">Cambia todos los productos de la categoría. Para uno solo, ábralo en la lista.</p>
      </div>
    </Modal>
  );
}

export default function Productos() {
  const gestionar = usePermiso(PERMISOS.PRODUCTO_GESTIONAR);
  // Otras pantallas abren un producto con productos?buscar=…
  const [q] = useSearchParams();
  const [buscar, setBuscar] = useState(q.get('buscar') ?? '');
  const [pagina, setPagina] = useState(1);
  const [datos, setDatos] = useState<{ items: Producto[]; total: number }>({ items: [], total: 0 });
  const [categorias, setCategorias] = useState<any[]>([]);
  const [sucursales, setSucursales] = useState<any[]>([]);
  const [editando, setEditando] = useState<{ id: string | null; f: typeof vacio } | null>(null);
  const [nuevaCat, setNuevaCat] = useState('');
  const [importando, setImportando] = useState(false);
  const [recibos, setRecibos] = useState(false);
  const nav = useNavigate();
  const impuestos = useParametros((s) => s.p.regional.impuestos);
  // Existencia: se ve y se fija desde el central; cada tienda la aplica al sincronizar
  const modo = useModoServidor();
  const verExistencia = usePermiso(PERMISOS.INVENTARIO_VER) && modo === 'central';
  const ajustarExistencia = usePermiso(PERMISOS.INVENTARIO_AJUSTAR) && modo === 'central';
  const [existencias, setExistencias] = useState<Existencia[] | null>(null);
  /** sucursalId → nueva cantidad escrita (vacío = no cambiar) */
  const [nuevaExistencia, setNuevaExistencia] = useState<Record<string, string>>({});

  const [categoria, setCategoria] = useState('');
  const [verCategorias, setVerCategorias] = useState(false);
  const consulta = useRef(0);
  const cargar = () => {
    const n = ++consulta.current;
    return get(`/catalogo/productos?buscar=${encodeURIComponent(buscar.trim())}&categoriaId=${categoria}&pagina=${pagina}&porPagina=50&incluirInactivos=true`)
      .then((d) => n === consulta.current && setDatos(d))
      .catch((e) => toast.error(e.message));
  };

  // Busca mientras se escribe (con una pequeña pausa)
  useEffect(() => {
    const t = setTimeout(cargar, 300);
    return () => clearTimeout(t);
  }, [buscar, categoria, pagina]);
  useEffect(() => {
    get('/catalogo/categorias').then(setCategorias);
    get('/sucursales').then(setSucursales);
  }, []);

  const abrir = (p?: Producto) => {
    setNuevaExistencia({});
    setExistencias(null);
    if (verExistencia) {
      if (p)
        get<Existencia[]>(`/inventario/existencias/${p.id}`)
          .then(setExistencias)
          .catch((e) => toast.error(e.message));
      else setExistencias(sucursales.map((s) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre, stock: '0', pendiente: null })));
    }
    abrirFormulario(p);
  };

  const abrirFormulario = (p?: Producto) =>
    setEditando({
      id: p?.id ?? null,
      f: p
        ? {
            ...vacio,
            ...p,
            forma: (p.pesable ? 'PESO' : p.unidadesPorCaja ? 'CAJA' : 'UNIDAD') as Forma,
            caja: p.unidadesPorCaja
              ? {
                  unidadesPorCaja: String(p.unidadesPorCaja),
                  precioCaja: String(Number(p.precioCaja)),
                  costoCaja: Number(p.costo) > 0 ? costoPorCaja(p.costo, p.unidadesPorCaja) : '',
                  codigoCaja: p.codigoCaja ?? '',
                }
              : CAJA_VACIA,
            plu: p.plu ?? '',
            color: p.color ?? '',
            codigos: p.codigos.map((c) => c.codigo).join('\n'),
            preciosSucursal: p.precios.map((x) => ({ sucursalId: x.sucursalId, precio: String(x.precio) })),
            impuestoCodigo: p.impuestoCodigo ?? impuestos.find((i) => i.tasa === Number(p.tasaImpuesto))?.codigo ?? null,
          }
        : (() => {
            const r = parametros().regional;
            const def = r.impuestos.find((i) => i.codigo === r.impuestoPorDefecto) ?? r.impuestos[0];
            return { ...vacio, impuestoCodigo: def.codigo, tasaImpuesto: String(def.tasa) };
          })(),
    });

  const guardar = async () => {
    if (!editando) return;
    const f = editando.f;
    const caja = f.forma === 'CAJA' ? revisarCaja(f.caja, f.nombre, f.precio) : { unidadesPorCaja: null, precioCaja: null, codigoCaja: null };
    if (!caja) return;
    const body = {
      ...f,
      plu: f.plu || null,
      color: f.color || null,
      // Campos opcionales borrados en el formulario = 0 (antes daban "costo Número inválido")
      costo: String(f.costo ?? '').trim() || '0',
      stockMinimo: String(f.stockMinimo ?? '').trim() || '0',
      codigos: f.codigos.split(/[\n,]/).map((c) => c.trim()).filter(Boolean),
      unidad: f.pesable ? (f.unidad === 'LB' ? 'LB' : 'KG') : f.unidad === 'LB' ? 'UND' : f.unidad,
      ...caja,
    };
    const cambiosExistencia = Object.entries(nuevaExistencia)
      .filter(([, v]) => v.trim() !== '')
      .map(([sucursalId, v]) => ({ sucursalId, contado: v.trim().replace(',', '.') }));
    if (cambiosExistencia.some((c) => !(Number(c.contado) >= 0))) return toast.error('La existencia debe ser un número mayor o igual a 0');
    if (f.forma !== 'CAJA' && !confirmarCostos([{ nombre: f.nombre, costo: body.costo, precio: f.precio, pesable: f.pesable, unidad: f.unidad }])) return;
    let r: any;
    try {
      r = editando.id ? await put(`/catalogo/productos/${editando.id}`, body) : await post('/catalogo/productos', body);
    } catch (e: any) {
      return toast.error(e.message);
    }
    let msg = !editando.id && !f.sku.trim() ? `Producto guardado con el código ${r.sku}` : 'Producto guardado';
    if (cambiosExistencia.length) {
      try {
        await post(`/inventario/existencias/${r.id ?? editando.id}`, { items: cambiosExistencia });
        msg += '. La existencia se aplica en la tienda al sincronizar (unos segundos)';
      } catch (e: any) {
        toast.error(`Producto guardado, pero la existencia no se pudo enviar: ${e.message}`);
        setEditando(null);
        return cargar();
      }
    }
    toast.ok(msg);
    setEditando(null);
    cargar();
  };

  /** La imagen se sube como archivo (se reduce a 256 px en el servidor) y el producto guarda solo su id */
  const imagen = async (file: File) => {
    if (file.size > 8_000_000) return toast.error('Imagen muy grande (máx. 8 MB)');
    try {
      const r = await post<{ id: string }>('/media', { dataUrl: await leerComoDataUrl(file), tipo: 'producto' });
      setEditando((e) => e && { ...e, f: { ...e.f, imagen: r.id } });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const f = editando?.f;
  const set = (k: keyof typeof vacio, v: any) => editando && setEditando({ ...editando, f: { ...editando.f, [k]: v } });

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Productos y precios" ayuda={`${datos.total} ${datos.total === 1 ? 'producto' : 'productos'}`}>
        {gestionar && (
          <>
            <Boton icono={IconoCamara} onClick={() => nav('/admin/alta-rapida')}>Escanear</Boton>
            <Boton icono={IconoHoja} onClick={() => setImportando(true)}>Importar Excel</Boton>
            <Boton onClick={() => setVerCategorias(true)}>Categorías</Boton>
            <Boton icono={IconoImpresora} onClick={() => setRecibos(true)}>Recibos</Boton>
            <Boton variante="primario" icono={IconoMas} onClick={() => abrir()}>
              Nuevo
            </Boton>
          </>
        )}
        {!gestionar && (
          <Boton icono={IconoDescargar} onClick={() => descargar('/catalogo/exportar', 'productos.xlsx').catch((e) => toast.error(e.message))}>Exportar Excel</Boton>
        )}
      </EncabezadoPagina>
      <div className="grid gap-3 sm:grid-cols-[1fr_16rem]">
        <input
          className={inputCls}
          aria-label="Buscar producto"
          placeholder="Buscar por nombre o código"
          value={buscar}
          onChange={(e) => {
            setBuscar(e.target.value);
            setPagina(1);
          }}
        />
        <select
          className={inputCls}
          aria-label="Categoría"
          value={categoria}
          onChange={(e) => {
            setCategoria(e.target.value);
            setPagina(1);
          }}
        >
          <option value="">Todas las categorías</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>
      </div>
      {recibos && <RecibosPorCategoria categorias={categorias} onCerrar={() => setRecibos(false)} onCambio={cargar} />}
      {importando && (
        <ImportarProductos
          onCerrar={() => setImportando(false)}
          onTerminado={() => {
            get('/catalogo/categorias').then(setCategorias);
            cargar();
          }}
        />
      )}

      {verCategorias && (
        <Modal titulo="Categorías" onCerrar={() => setVerCategorias(false)}>
        <div className="flex flex-wrap items-center gap-2">
          {categorias.map((c) => (
            <span key={c.id} className="flex items-center gap-2 rounded-md bg-slate-100 px-3 py-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color ?? '#64748b' }} />
              {c.nombre}
            </span>
          ))}
          <input className={`${inputCls} w-48`} placeholder="Nueva categoría" value={nuevaCat} onChange={(e) => setNuevaCat(e.target.value)} />
          <Boton
            onClick={async () => {
              if (!nuevaCat.trim()) return;
              try {
                await post('/catalogo/categorias', { nombre: nuevaCat.trim(), color: '#475569', orden: categorias.length + 1 });
                setNuevaCat('');
                setCategorias(await get('/catalogo/categorias'));
              } catch (e: any) {
                toast.error(e.message);
              }
            }}
          >
            Agregar
          </Boton>
        </div>
        </Modal>
      )}

      <Tabla
        marco
        filas={datos.items}
        clave={(p) => p.id}
        onFila={abrir}
        vacio="No se encontraron productos"
        movil={(p) => (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900">{p.nombre}</div>
              <div className="text-sm text-slate-500">
                {p.categoria?.nombre ?? 'Sin categoría'} · {p.sku}
              </div>
              {!p.activo && <Etiqueta tono="error">Inactivo</Etiqueta>} {p.imprimirRecibo === false && <Etiqueta>Sin recibo</Etiqueta>}
            </div>
            <div className="shrink-0 text-right">
              <div className="font-bold text-slate-900">{dinero(p.precio)}</div>
              {p.precioCaja && <div className="text-sm text-slate-600">Caja {dinero(p.precioCaja)}</div>}
              <div className="text-sm text-slate-600">Hay {existencia(p)}</div>
            </div>
          </div>
        )}
        columnas={[
          { titulo: 'Código', celda: (p) => <span className="font-mono text-sm">{p.sku}</span> },
          {
            titulo: 'Nombre',
            celda: (p) => (
              <>
                <span className="font-medium text-slate-900">{p.nombre}</span> {p.pesable && <Etiqueta>Peso{p.plu ? ` · PLU ${p.plu}` : ''}</Etiqueta>}{' '}
                {p.imprimirRecibo === false && <Etiqueta>Sin recibo</Etiqueta>}
              </>
            ),
          },
          { titulo: 'Categoría', celda: (p) => p.categoria?.nombre },
          { titulo: 'Códigos de barras', celda: (p) => <span className="font-mono text-sm">{p.codigos.map((c) => c.codigo).join(', ')}</span> },
          { titulo: 'Precio', derecha: true, className: 'whitespace-nowrap font-medium', celda: (p) => <>{dinero(p.precio)}{p.precioCaja && <span className="block text-sm font-normal text-slate-500">caja {dinero(p.precioCaja)}</span>}</> },
          { titulo: 'Costo', derecha: true, className: 'whitespace-nowrap text-slate-500', celda: (p) => dinero(p.costo) },
          { titulo: 'Existencia', derecha: true, className: 'whitespace-nowrap', celda: existencia },
          { titulo: 'Estado', celda: (p) => (p.activo ? <Etiqueta tono="ok">Activo</Etiqueta> : <Etiqueta tono="error">Inactivo</Etiqueta>) },
        ]}
      />
      <div className="flex justify-center gap-2">
        <Boton aria-label="Página anterior" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>
          <IconoIzquierda />
        </Boton>
        <span className="self-center">Página {pagina}</span>
        <Boton aria-label="Página siguiente" disabled={pagina * 50 >= datos.total} onClick={() => setPagina(pagina + 1)}>
          <IconoDerecha />
        </Boton>
      </div>

      {editando && f && (
        <Modal titulo={editando.id ? 'Editar producto' : 'Nuevo producto'} onCerrar={() => setEditando(null)} ancho="max-w-4xl">
          <fieldset disabled={!gestionar} className="mb-4">
            <legend className="mb-2 text-lg font-semibold text-slate-900">¿Cómo se vende?</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {FORMAS.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  aria-pressed={f.forma === x.id}
                  onClick={() => setEditando({ ...editando, f: { ...f, forma: x.id, pesable: x.id === 'PESO', caja: x.id === 'CAJA' && f.forma !== 'CAJA' && Number(f.costo) > Number(f.precio) ? { ...f.caja, costoCaja: String(Number(f.costo)) } : f.caja } })}
                  className={`rounded-xl border-2 p-3 text-left ${f.forma === x.id ? 'border-marca-600 bg-marca-50 text-marca-800' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}
                >
                  <span className="block font-semibold">{x.texto}</span>
                  <span className="text-sm text-slate-600">{x.ayuda}</span>
                </button>
              ))}
            </div>
            {f.forma === 'CAJA' && (
              <div className="mt-3">
                <CamposCaja valor={f.caja} onChange={(v) => set('caja', v)} precio={Number(f.precio) > 0 ? f.precio : ''} onPrecio={(v) => set('precio', v)} />
              </div>
            )}
          </fieldset>
          {f.forma !== '' && (
          <fieldset disabled={!gestionar} className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Campo etiqueta={editando.id ? 'Código interno' : 'Código interno (opcional)'}>
              <input
                className={inputCls}
                placeholder="Automático"
                value={f.sku}
                onChange={(e) => set('sku', e.target.value)}
              />
            </Campo>
            <div className="md:col-span-2">
              <Campo etiqueta="Nombre">
                <input className={inputCls} value={f.nombre} onChange={(e) => set('nombre', e.target.value)} />
              </Campo>
            </div>
            <Campo etiqueta="Categoría">
              <select className={inputCls} value={f.categoriaId ?? ''} onChange={(e) => set('categoriaId', e.target.value || null)}>
                <option value="">(Sin categoría)</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            {f.forma !== 'CAJA' && (
            <>
            <Campo etiqueta="Precio de venta (con impuesto)">
              <input className={inputCls} type="number" step={parametros().regional.decimales === 0 ? '1' : '0.01'} value={f.precio} onChange={(e) => set('precio', e.target.value)} />
            </Campo>
            <Campo etiqueta={`Costo de ${unidadCosto(f)}`}>
              <input className={inputCls} type="number" step="0.0001" value={f.costo} onChange={(e) => set('costo', e.target.value)} />
            </Campo>
            </>
            )}
            <Campo etiqueta="Impuesto">
              <select
                className={inputCls}
                value={f.impuestoCodigo ?? ''}
                onChange={(e) => {
                  const imp = impuestos.find((i) => i.codigo === e.target.value);
                  if (imp) setEditando((ed) => ed && { ...ed, f: { ...ed.f, impuestoCodigo: imp.codigo, tasaImpuesto: String(imp.tasa) } });
                }}
              >
                {!f.impuestoCodigo && <option value="">{Number(f.tasaImpuesto)}% (sin configurar)</option>}
                {impuestos.map((i) => (
                  <option key={i.codigo} value={i.codigo}>
                    {i.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Stock mínimo (unidades)">
              <input className={inputCls} type="number" value={f.stockMinimo} onChange={(e) => set('stockMinimo', e.target.value)} />
            </Campo>
            {f.forma !== 'CAJA' && (
            <Campo etiqueta={f.pesable ? 'Precio por (KG o LB)' : 'Unidad'}>
              <select className={inputCls} value={f.pesable ? (f.unidad === 'LB' ? 'LB' : 'KG') : f.unidad} onChange={(e) => set('unidad', e.target.value)}>
                {(f.pesable ? ['KG', 'LB'] : ['UND', 'KG', 'LT', 'PAQ', 'CJA']).map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </Campo>
            )}
            {f.pesable && (
              <Campo etiqueta="PLU de balanza etiquetadora">
                <input className={inputCls} value={f.plu} onChange={(e) => set('plu', e.target.value)} placeholder="ej. 00001" />
              </Campo>
            )}
            <label className="flex items-center gap-3 text-lg">
              <input type="checkbox" className="h-7 w-7" checked={f.favorito} onChange={(e) => set('favorito', e.target.checked)} />
              Mostrar en Favoritos de la caja
            </label>
            <label className="flex items-center gap-3 text-lg">
              <input type="checkbox" className="h-7 w-7" checked={f.imprimirRecibo} onChange={(e) => set('imprimirRecibo', e.target.checked)} />
              Imprimir recibo al venderlo
            </label>
            <label className="flex items-center gap-3 text-lg">
              <input type="checkbox" className="h-7 w-7" checked={f.activo} onChange={(e) => set('activo', e.target.checked)} />
              Activo
            </label>
            <Campo etiqueta="Color del botón">
              <input type="color" className="h-12 w-24" value={f.color || '#94a3b8'} onChange={(e) => set('color', e.target.value)} />
            </Campo>
            <div className="md:col-span-2">
              <Campo etiqueta="Códigos de barras (uno por línea)">
                <textarea className="h-28 rounded-lg border border-slate-300 p-2 font-mono" value={f.codigos} onChange={(e) => set('codigos', e.target.value)} />
              </Campo>
            </div>
            <div>
              <Campo etiqueta="Imagen (opcional)">
                <input className="w-full" type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && imagen(e.target.files[0])} />
              </Campo>
              {f.imagen && (
                <div className="mt-2 flex items-center gap-2">
                  <img src={urlMedia(f.imagen)!} className="h-20 rounded" />
                  <Boton variante="peligro" className="h-10 min-h-0" onClick={() => set('imagen', null)}>
                    Quitar
                  </Boton>
                </div>
              )}
            </div>
            <div className="md:col-span-3">
              <div className="mb-1 text-sm font-semibold text-slate-600">Precio por tienda (opcional, reemplaza el precio general)</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {sucursales.map((s) => {
                  const ps = f.preciosSucursal.find((x) => x.sucursalId === s.id);
                  return (
                    <Campo key={s.id} etiqueta={s.nombre}>
                      <input
                        className={inputCls}
                        type="number"
                        step="0.01"
                        placeholder="(precio general)"
                        value={ps?.precio ?? ''}
                        onChange={(e) => {
                          const otros = f.preciosSucursal.filter((x) => x.sucursalId !== s.id);
                          set('preciosSucursal', e.target.value ? [...otros, { sucursalId: s.id, precio: e.target.value }] : otros);
                        }}
                      />
                    </Campo>
                  );
                })}
              </div>
            </div>
            {verExistencia && (
              <div className="md:col-span-3 rounded-lg bg-slate-50 p-3">
                <div className="mb-2 text-sm font-semibold text-slate-700">
                  Existencia {ajustarExistencia && <span className="font-normal">· escriba la cantidad real para corregirla (vacío = no cambiar)</span>}
                </div>
                {f.forma === 'CAJA' && <p className="mb-2 text-slate-700">Se cuenta siempre en unidades. Si lo que aparece aquí eran cajas, escriba cuántas cajas y unidades sueltas hay.</p>}
                {!existencias ? (
                  <div className="text-sm text-slate-500">Cargando…</div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {existencias.map((s) => (
                      <Campo key={s.id} etiqueta={`${s.nombre}: ${cantidad(s.stock)}${f.unidad !== 'UND' ? ' ' + f.unidad.toLowerCase() : ''}`}>
                        {f.forma === 'CAJA' && Number(f.caja.unidadesPorCaja) >= 2 ? (
                          <CantidadCajas key={f.caja.unidadesPorCaja} unidades={Number(f.caja.unidadesPorCaja)} onChange={(v) => ajustarExistencia && setNuevaExistencia((x) => ({ ...x, [s.id]: v }))} />
                        ) : (
                        <input
                          className={inputCls}
                          type="number"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          placeholder={`Nueva cantidad (hoy ${cantidad(s.stock)})`}
                          disabled={!ajustarExistencia}
                          value={nuevaExistencia[s.id] ?? ''}
                          onChange={(e) => setNuevaExistencia((x) => ({ ...x, [s.id]: e.target.value }))}
                        />
                        )}
                        {s.pendiente !== null && (
                          <div className="mt-1 text-xs text-amber-700">Pendiente en la tienda: {cantidad(s.pendiente)} (se aplica al sincronizar)</div>
                        )}
                      </Campo>
                    ))}
                  </div>
                )}
              </div>
            )}
          </fieldset>
          )}
          {gestionar && f.forma !== '' && (
            <div className="mt-5 flex justify-between">
              {editando.id ? (
                <Boton
                  variante="peligro"
                  onClick={async () => {
                    if (!confirm('¿Eliminar el producto?')) return;
                    await del(`/catalogo/productos/${editando.id}`).catch((e) => toast.error(e.message));
                    setEditando(null);
                    cargar();
                  }}
                >
                  Eliminar
                </Boton>
              ) : (
                <span />
              )}
              <Boton variante="primario" className="min-w-36 sm:w-48" onClick={guardar}>
                Guardar
              </Boton>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
