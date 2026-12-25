import { useEffect, useRef, useState } from 'react';
import { costoPorCaja, costoPorPeso, costoPorUnidad, enCajas, PERMISOS, unidadCosto, unidadVentaPeso } from '@pos/shared';
import { ApiError, get, post } from '../lib/api';
import { dinero } from '../lib/config';
import { confirmarCostos } from '../lib/costos';
import { CAJA_VACIA, CamposCaja, CantidadCajas, revisarCaja, type DatosCaja } from '../components/Cajas';
import { useParametros } from '../store/parametros';
import { usePermiso } from '../store/sesion';
import { Boton, Campo, EncabezadoPagina, inputCls, Modal, NumPad, toast } from '../components/ui';
import { BotonRapido } from '../components/Periodo';
import { IconoBasura, IconoCamara, IconoMas } from '../components/iconos';
import { useModoServidor } from './AdminLayout';
import { Camara, pitido } from './AltaRapida';

interface Linea {
  productoId: string;
  nombre: string;
  unidad: string;
  pesable: boolean;
  stock: string;
  cantidad: string;
  costo: string;
  /** Precio de venta, para avisar si el costo no es creíble */
  precio?: string;
  /** Se vende por caja: la cantidad y el costo se guardan por unidad, pero se muestran y escriben por caja */
  caja?: number;
  /** Por peso: total pagado. Si está, el costo sale de dividirlo entre la cantidad */
  pagado?: string;
}
interface Borrador {
  lineas: Linea[];
  proveedor: string;
  factura: string;
}
interface Nuevo {
  codigo: string;
  nombre: string;
  precio: string;
  costo: string;
  cantidad: string;
  pesable: boolean;
  categoriaId: string;
  impuestoCodigo: string;
  masDatos: boolean;
  porCaja: boolean;
  caja: DatosCaja;
  /** El código escaneado es el de la caja completa */
  codigoEsCaja: boolean;
}

const BORRADOR_KEY = 'pos.compra.borrador';
const PROVEEDORES_KEY = 'pos.compra.proveedores';
const ULTIMO_KEY = 'pos.altaRapida.ultimo';

function leer<T>(key: string, def: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') ?? def;
  } catch {
    return def;
  }
}
function escribir(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* sin almacenamiento local */
  }
}
const num = (v: string) => v.replace(',', '.').replace(/[^0-9.]/g, '');
/** Con el total pagado escrito, el costo se recalcula cada vez que cambia el peso */
const conCosto = (l: Linea): Linea => (l.pagado ? { ...l, costo: costoPorPeso(l.pagado, l.cantidad) } : l);
const cant = (v: string | number) => Number(v || 0).toLocaleString('es', { maximumFractionDigits: 3 });

/**
 * Recibir mercancía: se escanea cada producto de la factura, se ajustan cantidades y se guarda todo junto.
 * Si un código no existe, se crea el producto ahí mismo (nombre + precio) sin salir de la pantalla.
 */
export default function RecibirMercancia() {
  const modo = useModoServidor();
  const puedeCrear = usePermiso(PERMISOS.PRODUCTO_GESTIONAR);
  const p = useParametros((s) => s.p);
  const impuestos = p.regional.impuestos;

  const [b, setB] = useState<Borrador>(() => leer(BORRADOR_KEY, { lineas: [], proveedor: '', factura: '' }));
  const [codigo, setCodigo] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [resultados, setResultados] = useState<any[] | null>(null);
  const [nuevo, setNuevo] = useState<Nuevo | null>(null);
  const [editar, setEditar] = useState<{ i: number; campo: 'cantidad' | 'costo' | 'pagado'; valor: string } | null>(null);
  const [camara, setCamara] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [categorias, setCategorias] = useState<any[]>([]);
  const proveedores = leer<string[]>(PROVEEDORES_KEY, []);
  const refCodigo = useRef<HTMLInputElement>(null);

  // El borrador se guarda en este equipo: si se cierra la pantalla a mitad de factura no se pierde
  useEffect(() => escribir(BORRADOR_KEY, b), [b]);
  useEffect(() => {
    get('/catalogo/categorias').then(setCategorias).catch(() => undefined);
  }, []);

  const foco = () => setTimeout(() => refCodigo.current?.focus(), 50);

  /** Agrega el producto arriba de la lista; si ya estaba, suma (o pide los kilos si es por peso). */
  const agregar = (prod: any, cantidad?: string) => {
    const previa = b.lineas.find((l) => l.productoId === prod.id);
    const resto = b.lineas.filter((l) => l.productoId !== prod.id);
    const caja: number | undefined = prod.unidadesPorCaja || undefined;
    // Con el código de la caja, o al elegirlo por nombre, llega una caja; con el de la unidad, una unidad
    const una = caja && prod.esCaja !== false ? caja : 1;
    let linea: Linea;
    if (previa) {
      linea = prod.pesable && !cantidad ? previa : conCosto({ ...previa, cantidad: String(Number(previa.cantidad || 0) + Number(cantidad ?? una)) });
    } else {
      linea = {
        productoId: prod.id,
        nombre: prod.nombre,
        unidad: prod.unidad,
        pesable: prod.pesable,
        stock: prod.stock ?? '0',
        cantidad: cantidad ?? (prod.pesable ? '' : String(una)),
        costo: Number(prod.costo) > 0 ? String(Number(prod.costo)) : '',
        precio: prod.precio ? String(prod.precio) : undefined,
        caja,
      };
    }
    setB({ ...b, lineas: [linea, ...resto] });
    // Los productos por peso necesitan que se escriban los kilos
    if (prod.pesable && !cantidad) setEditar({ i: 0, campo: 'cantidad', valor: linea.cantidad });
  };

  const abrirNuevo = (cod: string) => {
    const ultimo = leer<any>(ULTIMO_KEY, {});
    setNuevo({
      codigo: cod,
      nombre: '',
      precio: '',
      costo: '',
      cantidad: '1',
      pesable: false,
      categoriaId: ultimo.categoriaId ?? '',
      impuestoCodigo: ultimo.impuestoCodigo ?? p.regional.impuestoPorDefecto,
      masDatos: false,
      porCaja: false,
      caja: CAJA_VACIA,
      codigoEsCaja: false,
    });
  };

  const procesar = async (texto: string) => {
    const t = texto.trim();
    if (!t || buscando) return;
    setBuscando(true);
    setResultados(null);
    try {
      const prod = await get(`/inventario/producto/${encodeURIComponent(t)}`);
      agregar(prod);
      pitido(true);
      setCodigo('');
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) {
        pitido(false);
        toast.error((e as Error).message);
      } else if (/^\d{4,}$/.test(t)) {
        // Código de barras que no existe → producto nuevo
        pitido(false);
        setCodigo('');
        if (puedeCrear) abrirNuevo(t);
        else toast.error(`El código ${t} no existe. Pida a un supervisor que cree el producto.`);
      } else {
        // Texto → buscar por nombre
        const r = await get(`/inventario/stock?buscar=${encodeURIComponent(t)}`).catch(() => []);
        if (r.length === 1) {
          agregar(r[0]);
          setCodigo('');
        } else if (r.length) setResultados(r.slice(0, 30));
        else toast.error('No se encontró ningún producto con ese nombre');
      }
    } finally {
      setBuscando(false);
      foco();
    }
  };

  // Escáner por puerto serie (puente de Electron)
  const refProcesar = useRef(procesar);
  refProcesar.current = procesar;
  useEffect(() => window.pos?.scanner?.onCode((c) => refProcesar.current(c)), []);

  const crearProducto = async () => {
    if (!nuevo) return;
    if (!nuevo.nombre.trim()) return toast.error('Escriba el nombre del producto');
    if (!nuevo.precio || Number(nuevo.precio) <= 0) return toast.error('Escriba el precio de venta');
    if (!nuevo.cantidad || Number(nuevo.cantidad) <= 0) return toast.error('Escriba cuántas llegaron');
    const imp = impuestos.find((i) => i.codigo === nuevo.impuestoCodigo) ?? impuestos[0];
    const codigoBarras = nuevo.codigo.trim();
    const caja = nuevo.porCaja ? revisarCaja(nuevo.caja, nuevo.nombre, nuevo.precio) : null;
    if (nuevo.porCaja ? !caja : !confirmarCostos([{ ...nuevo, unidad: 'KG' }])) return;
    const costo = caja ? (Number(caja.costo) > 0 ? caja.costo : '') : nuevo.costo;
    const deCaja = !!caja && nuevo.codigoEsCaja && !!codigoBarras;
    setGuardando(true);
    try {
      escribir(ULTIMO_KEY, { categoriaId: nuevo.categoriaId, impuestoCodigo: imp.codigo });
      const prod = await post('/catalogo/productos/rapido', {
        ...(caja && { unidadesPorCaja: caja.unidadesPorCaja, precioCaja: caja.precioCaja, codigoCaja: deCaja ? codigoBarras : null }),
        sku: deCaja ? '' : codigoBarras, // sin código de barras → el servidor asigna P00001…
        nombre: nuevo.nombre.trim(),
        categoriaId: nuevo.categoriaId || null,
        unidad: nuevo.pesable ? 'KG' : 'UND',
        pesable: nuevo.pesable,
        precio: nuevo.precio,
        costo: costo || undefined,
        tasaImpuesto: String(imp.tasa),
        impuestoCodigo: imp.codigo,
        codigos: codigoBarras && !deCaja ? [codigoBarras] : [],
      });
      agregar({ ...prod, stock: '0', costo: costo || '0' }, nuevo.cantidad);
      pitido(true);
      toast.ok(`Producto "${prod.nombre}" creado`);
      setNuevo(null);
      foco();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const cambiar = (i: number, cambios: Partial<Linea>) => setB((x) => ({ ...x, lineas: x.lineas.map((l, j) => (j === i ? conCosto({ ...l, ...cambios }) : l)) }));
  const aceptarEdicion = () => {
    if (!editar) return;
    const linea = b.lineas[editar.i];
    const n = linea?.caja;
    const valor = editar.campo === 'costo' && n && editar.valor ? costoPorUnidad(editar.valor, n) : editar.valor;
    if (editar.campo === 'pagado') {
      // Vacío sin haber escrito antes un total: se deja el costo que ya tenía
      if (Number(valor) > 0) cambiar(editar.i, { pagado: valor });
      else if (linea?.pagado) cambiar(editar.i, { pagado: undefined, costo: '' });
    } else cambiar(editar.i, editar.campo === 'costo' ? { costo: valor, pagado: undefined } : { cantidad: valor });
    setEditar(null);
    foco();
  };
  const quitar = (i: number) => setB((x) => ({ ...x, lineas: x.lineas.filter((_, j) => j !== i) }));
  const sumar = (i: number, d: number) => {
    const l = b.lineas[i];
    const v = Math.max(0, Number(l.cantidad || 0) + d * (l.caja ?? 1));
    cambiar(i, { cantidad: String(v) });
  };

  const total = b.lineas.reduce((s, l) => s + Number(l.cantidad || 0) * Number(l.costo || 0), 0);
  const unidades = b.lineas.reduce((s, l) => s + (l.pesable ? 0 : Number(l.cantidad || 0)), 0);
  const incompletas = b.lineas.filter((l) => !(Number(l.cantidad) > 0));

  const guardar = async () => {
    if (!b.lineas.length) return toast.error('Escanee al menos un producto');
    if (incompletas.length) return toast.error(`Falta la cantidad de: ${incompletas.map((l) => l.nombre).join(', ')}`);
    if (!confirmarCostos(b.lineas)) return;
    setGuardando(true);
    try {
      await post('/inventario/compras', {
        proveedor: b.proveedor.trim() || null,
        documento: b.factura.trim() ? `Factura ${b.factura.trim()}` : null,
        items: b.lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad, costoUnitario: l.costo || undefined })),
      });
      if (b.proveedor.trim()) escribir(PROVEEDORES_KEY, [b.proveedor.trim(), ...proveedores.filter((x) => x !== b.proveedor.trim())].slice(0, 30));
      toast.ok(`Mercancía recibida: ${b.lineas.length} productos sumados al inventario`);
      setB({ lineas: [], proveedor: '', factura: '' });
      foco();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const descartar = () => {
    if (confirm('¿Descartar esta recepción? Se borran todos los productos escaneados.')) {
      setB({ lineas: [], proveedor: '', factura: '' });
      foco();
    }
  };

  if (modo === 'central') {
    return (
      <div className="space-y-4">
        <EncabezadoPagina titulo="Recibir mercancía" />
        <div className="rounded-xl bg-amber-50 p-6 text-lg text-amber-900">
          La mercancía se recibe en la <b>tienda</b>: abra esta pantalla conectada al servidor de la tienda donde llegó el pedido, para que se sume a
          su inventario.
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-56 sm:pb-40">
      <EncabezadoPagina titulo="Recibir mercancía" ayuda="Entrada de un pedido: se suma al inventario">
        {b.lineas.length > 0 && (
          <Boton className="!text-red-700" onClick={descartar}>
            Descartar
          </Boton>
        )}
      </EncabezadoPagina>

      {/* Paso 1: escanear */}
      <div className="rounded-xl border bg-white p-4">
        <div className="flex flex-wrap gap-2">
          <input
            ref={refCodigo}
            autoFocus
            className="h-16 min-w-0 flex-1 max-sm:basis-full rounded-xl border border-slate-300 px-4 text-2xl focus:border-marca-600 focus:outline-none focus:ring-2 focus:ring-marca-100 max-sm:text-lg"
            placeholder="Escanee el producto o escriba su nombre"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && procesar(codigo)}
          />
          <Boton variante="primario" className="h-16 w-28" disabled={!codigo || buscando} onClick={() => procesar(codigo)}>
            {buscando ? '…' : 'Agregar'}
          </Boton>
          <Boton className="h-16" aria-label="Usar la cámara" onClick={() => setCamara(!camara)}>
            <IconoCamara className="h-6 w-6" />
          </Boton>
          {puedeCrear && (
            <Boton className="h-16" icono={IconoMas} onClick={() => abrirNuevo('')}>
              Producto sin código
            </Boton>
          )}
        </div>
        {camara && (
          <Camara
            onCodigo={(c) => {
              setCamara(false);
              procesar(c);
            }}
          />
        )}
        <p className="mt-2 text-sm text-slate-500">
          Escanee cada producto de la factura. Si escanea el mismo dos veces, se suma 1. Si el código no existe, podrá crearlo aquí mismo.
        </p>

        {resultados && (
          <div className="mt-3 divide-y rounded-xl border">
            {resultados.map((r) => (
              <button
                key={r.id}
                type="button"
                className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-100"
                onClick={() => {
                  agregar(r);
                  setResultados(null);
                  setCodigo('');
                  foco();
                }}
              >
                <span className="flex-1 text-lg">{r.nombre}</span>
                <span className="text-sm text-slate-500">hay {cant(r.stock)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Paso 2: revisar cantidades */}
      {b.lineas.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-lg text-slate-500">Todavía no hay productos. Empiece escaneando.</div>
      ) : (
        <div className="divide-y rounded-xl border bg-white">
          {b.lineas.map((l, i) => (
            <div key={l.productoId} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${!(Number(l.cantidad) > 0) ? 'bg-amber-50' : ''}`}>
              <div className="min-w-0 flex-1 max-sm:basis-full">
                <div className="truncate text-lg font-medium">{l.nombre}</div>
                <div className="text-sm text-slate-500">
                  Había {cant(l.stock)} · quedarán <b>{cant(Number(l.stock) + Number(l.cantidad || 0))}</b>
                  {l.caja && ` unidades · caja de ${l.caja}`}
                </div>
              </div>
              <div className="flex items-center gap-1">
                {!l.pesable && (
                  <button type="button" className="btn-touch h-14 w-14 border border-slate-300 bg-white text-2xl" onClick={() => sumar(i, -1)}>
                    −
                  </button>
                )}
                <button type="button" className="btn-touch h-14 min-w-[6rem] border border-slate-300 bg-white px-3 text-2xl font-bold" onClick={() => setEditar({ i, campo: 'cantidad', valor: l.cantidad })}>
                  {!l.cantidad ? '?' : l.caja ? <span className="text-lg">{enCajas(l.cantidad, l.caja)}</span> : cant(l.cantidad)}
                  {l.pesable && <span className="ml-1 text-sm font-normal">{unidadVentaPeso(l.unidad).toLowerCase()}</span>}
                </button>
                {!l.pesable && (
                  <button type="button" className="btn-touch h-14 w-14 border border-slate-300 bg-white text-2xl" onClick={() => sumar(i, 1)}>
                    +
                  </button>
                )}
              </div>
              <button type="button" className="btn-touch h-14 w-32 border border-slate-300 bg-white px-2 text-right text-base" onClick={() => setEditar(l.pesable ? { i, campo: 'pagado', valor: l.pagado ?? '' } : { i, campo: 'costo', valor: l.costo && l.caja ? costoPorCaja(l.costo, l.caja) : l.costo })}>
                <span className="block text-xs text-slate-500">{l.caja ? 'costo caja' : l.pesable ? `costo ${unidadCosto(l).split(' ')[1]}` : 'costo c/u'}</span>
                {l.costo ? dinero(l.caja ? costoPorCaja(l.costo, l.caja) : l.costo) : '—'}
              </button>
              <div className="ml-auto text-right font-semibold sm:w-28">{l.costo ? dinero(Number(l.cantidad || 0) * Number(l.costo)) : ''}</div>
              <button type="button" className="btn-touch flex h-14 w-12 items-center justify-center text-red-600 hover:bg-red-50" aria-label="Quitar" onClick={() => quitar(i)}>
                <IconoBasura className="h-5 w-5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Paso 3: guardar */}
      {b.lineas.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-20 border-t bg-white p-3 lg:left-64 lg:p-4">
          <div className="mx-auto flex max-w-5xl flex-wrap items-end gap-3 max-sm:[&>label]:flex-1">
            <Campo etiqueta="Proveedor (opcional)">
              <input className={`${inputCls} w-full sm:w-56`} list="proveedores" value={b.proveedor} onChange={(e) => setB({ ...b, proveedor: e.target.value })} />
              <datalist id="proveedores">
                {proveedores.map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
            </Campo>
            <Campo etiqueta="N.º factura (opcional)">
              <input className={`${inputCls} w-full sm:w-40`} value={b.factura} onChange={(e) => setB({ ...b, factura: e.target.value })} />
            </Campo>
            <div className="flex-1 text-right">
              <div className="text-sm text-slate-500">
                {b.lineas.length} productos{unidades ? ` · ${cant(unidades)} unidades` : ''}
              </div>
              {total > 0 && <div className="text-2xl font-bold">{dinero(total)}</div>}
            </div>
            <Boton variante="primario" className="h-14 text-lg max-sm:w-full sm:h-16 sm:w-64 sm:text-xl" disabled={guardando} onClick={guardar}>
              {guardando ? 'Guardando…' : 'Guardar recepción'}
            </Boton>
          </div>
        </div>
      )}

      {/* Teclado para cantidad / costo */}
      {editar && (
        <Modal titulo={`${editar.campo === 'cantidad' ? 'Cantidad' : editar.campo === 'pagado' ? 'Total pagado' : b.lineas[editar.i]?.pesable ? `Costo de ${unidadCosto(b.lineas[editar.i])}` : b.lineas[editar.i]?.caja ? 'Costo de la caja' : 'Costo por unidad'} · ${b.lineas[editar.i]?.nombre ?? ''}`} onCerrar={() => setEditar(null)} ancho="max-w-sm">
          {editar.campo === 'cantidad' && b.lineas[editar.i]?.caja ? (
            <div className="space-y-4">
              <CantidadCajas autoFocus unidades={b.lineas[editar.i].caja!} inicial={editar.valor} onChange={(valor) => setEditar({ ...editar, valor })} />
              <Boton variante="primario" className="w-full" onClick={aceptarEdicion}>
                Aceptar
              </Boton>
            </div>
          ) : (
          <div className="space-y-3">
            {editar.campo !== 'cantidad' && b.lineas[editar.i]?.pesable && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <BotonRapido activo={editar.campo === 'pagado'} onClick={() => setEditar({ i: editar.i, campo: 'pagado', valor: b.lineas[editar.i].pagado ?? '' })}>
                    Total pagado
                  </BotonRapido>
                  <BotonRapido activo={editar.campo === 'costo'} onClick={() => setEditar({ i: editar.i, campo: 'costo', valor: b.lineas[editar.i].costo })}>
                    {`Costo de ${unidadCosto(b.lineas[editar.i])}`}
                  </BotonRapido>
                </div>
                {editar.campo === 'pagado' && (
                  <p className="text-center text-slate-700">
                    {!(Number(b.lineas[editar.i].cantidad) > 0)
                      ? 'El costo se calcula cuando escriba el peso.'
                      : costoPorPeso(editar.valor, b.lineas[editar.i].cantidad)
                        ? `Sale a ${dinero(costoPorPeso(editar.valor, b.lineas[editar.i].cantidad))} ${unidadCosto(b.lineas[editar.i])}`
                        : `Lo que pagó por ${cant(b.lineas[editar.i].cantidad)} ${unidadVentaPeso(b.lineas[editar.i].unidad).toLowerCase()}`}
                  </p>
                )}
              </>
            )}
            <input
              className={`${inputCls} w-full text-center text-3xl`}
              inputMode="decimal"
              autoFocus
              value={editar.valor}
              onChange={(e) => setEditar({ ...editar, valor: num(e.target.value) })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  aceptarEdicion();
                }
              }}
            />
            <NumPad
              valor={editar.valor}
              onChange={(v) => setEditar({ ...editar, valor: v })}
              decimales={editar.campo !== 'cantidad' || !!b.lineas[editar.i]?.pesable || b.lineas[editar.i]?.unidad !== 'UND'}
              onEnter={aceptarEdicion}
            />
          </div>
          )}
        </Modal>
      )}

      {/* Producto nuevo */}
      {nuevo && (
        <Modal titulo="Producto nuevo" onCerrar={() => (setNuevo(null), foco())} ancho="max-w-xl">
          <div className="space-y-3">
            {nuevo.codigo ? (
              <div className="rounded-xl bg-marca-50 p-3 text-marca-800">
                El código <b className="font-mono">{nuevo.codigo}</b> no está registrado. Complete estos datos y se crea al instante.
              </div>
            ) : (
              <Campo etiqueta="Código de barras (si tiene)">
                <input className={`${inputCls} w-full font-mono`} value={nuevo.codigo} onChange={(e) => setNuevo({ ...nuevo, codigo: e.target.value })} />
              </Campo>
            )}
            <Campo etiqueta="Nombre del producto">
              <input className={`${inputCls} w-full`} autoFocus value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} />
            </Campo>
            <label className="flex items-center gap-3 text-lg">
              <input type="checkbox" className="h-7 w-7" checked={nuevo.porCaja} onChange={(e) => setNuevo({ ...nuevo, porCaja: e.target.checked, pesable: false, cantidad: '', codigoEsCaja: e.target.checked && !!nuevo.codigo })} />
              Se vende por caja y por unidad
            </label>
            {nuevo.porCaja && (
              <>
                <CamposCaja sinCodigo valor={nuevo.caja} onChange={(caja) => setNuevo({ ...nuevo, caja })} precio={nuevo.precio} onPrecio={(precio) => setNuevo({ ...nuevo, precio })} />
                {nuevo.codigo && (
                  <Campo etiqueta="El código escaneado es de">
                    <select className={inputCls} value={nuevo.codigoEsCaja ? 'CAJA' : 'UNIDAD'} onChange={(e) => setNuevo({ ...nuevo, codigoEsCaja: e.target.value === 'CAJA' })}>
                      <option value="CAJA">La caja completa</option>
                      <option value="UNIDAD">Una unidad</option>
                    </select>
                  </Campo>
                )}
                {Number(nuevo.caja.unidadesPorCaja) >= 2 && (
                  <div>
                    <div className="mb-1 text-lg font-semibold">¿Cuánto llegó?</div>
                    <CantidadCajas key={nuevo.caja.unidadesPorCaja} unidades={Number(nuevo.caja.unidadesPorCaja)} onChange={(cantidad) => setNuevo({ ...nuevo, cantidad })} />
                  </div>
                )}
              </>
            )}
            {!nuevo.porCaja && (
            <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Campo etiqueta={`Precio de venta${nuevo.pesable ? ' (kg)' : ''}`}>
                <input className={`${inputCls} w-full text-xl font-bold`} inputMode="decimal" value={nuevo.precio} onChange={(e) => setNuevo({ ...nuevo, precio: num(e.target.value) })} />
              </Campo>
              <Campo etiqueta={nuevo.pesable ? 'Costo de un kilo (opcional)' : 'Costo (opcional)'}>
                <input className={`${inputCls} w-full`} inputMode="decimal" value={nuevo.costo} onChange={(e) => setNuevo({ ...nuevo, costo: num(e.target.value) })} />
              </Campo>
              <Campo etiqueta={`Llegaron${nuevo.pesable ? ' (kg)' : ''}`}>
                <input className={`${inputCls} w-full text-xl font-bold`} inputMode="decimal" value={nuevo.cantidad} onChange={(e) => setNuevo({ ...nuevo, cantidad: num(e.target.value) })} />
              </Campo>
            </div>
            <label className="flex items-center gap-3 text-lg">
              <input type="checkbox" className="h-7 w-7" checked={nuevo.pesable} onChange={(e) => setNuevo({ ...nuevo, pesable: e.target.checked })} />
              Se vende por peso (kg)
            </label>
            </>
            )}
            {!nuevo.masDatos ? (
              <button type="button" className="text-marca-700 underline" onClick={() => setNuevo({ ...nuevo, masDatos: true })}>
                Más datos (categoría, impuesto)
              </button>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Campo etiqueta="Categoría">
                  <select className={`${inputCls} w-full`} value={nuevo.categoriaId} onChange={(e) => setNuevo({ ...nuevo, categoriaId: e.target.value })}>
                    <option value="">(Sin categoría)</option>
                    {categorias.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre}
                      </option>
                    ))}
                  </select>
                </Campo>
                <Campo etiqueta="Impuesto">
                  <select className={`${inputCls} w-full`} value={nuevo.impuestoCodigo} onChange={(e) => setNuevo({ ...nuevo, impuestoCodigo: e.target.value })}>
                    {impuestos.map((i) => (
                      <option key={i.codigo} value={i.codigo}>
                        {i.nombre}
                      </option>
                    ))}
                  </select>
                </Campo>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
              <Boton className="h-14" onClick={() => (setNuevo(null), foco())}>
                Cancelar
              </Boton>
              <Boton variante="primario" className="h-14 text-lg" disabled={guardando} onClick={crearProducto}>
                {guardando ? 'Creando…' : 'Crear y agregar'}
              </Boton>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
