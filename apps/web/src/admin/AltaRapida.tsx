import { useEffect, useRef, useState } from 'react';
import { PERMISOS } from '@pos/shared';
import { ApiError, del, get, post, put } from '../lib/api';
import { dinero } from '../lib/config';
import { crearLectorCamara } from '../lib/lectorCamara';
import { useParametros } from '../store/parametros';
import { usePermiso } from '../store/sesion';
import { Boton, Campo, EncabezadoPagina, Etiqueta, inputCls, toast } from '../components/ui';
import { IconoCamara } from '../components/iconos';
import { useModoServidor } from './AdminLayout';
import { CAJA_VACIA, CamposCaja, revisarCaja } from '../components/Cajas';

interface Cargado {
  id: string;
  codigo: string;
  nombre: string;
  precio: string;
  accion: 'creado' | 'actualizado';
}

/** Pitido corto: agudo = OK, grave = error (sin archivos de sonido) */
export function pitido(ok: boolean) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = ok ? 1200 : 300;
    g.gain.value = 0.15;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (ok ? 0.08 : 0.3));
    o.onended = () => ctx.close();
  } catch {
    /* sin audio */
  }
}

const ULTIMO_KEY = 'pos.altaRapida.ultimo';

/**
 * Carga de productos escaneando en la tienda: lector USB/Bluetooth (modo teclado) o cámara del celular.
 * Enter = guardar y quedar listo para el siguiente código.
 */
export default function AltaRapida() {
  const modo = useModoServidor();
  const puede = usePermiso(PERMISOS.PRODUCTO_GESTIONAR) && modo === 'central';
  const p = useParametros((s) => s.p);
  const impuestos = p.regional.impuestos;

  const [codigo, setCodigo] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [existente, setExistente] = useState<any | null>(null);
  const [nuevo, setNuevo] = useState<string | null>(null);
  const [categorias, setCategorias] = useState<any[]>([]);
  const ultimo = (() => {
    try {
      return JSON.parse(localStorage.getItem(ULTIMO_KEY) ?? '{}');
    } catch {
      return {};
    }
  })();
  const [form, setForm] = useState({
    nombre: '',
    precio: '',
    categoriaId: (ultimo.categoriaId as string) ?? '',
    impuestoCodigo: (ultimo.impuestoCodigo as string) ?? p.regional.impuestoPorDefecto,
    pesable: false,
    unidadPeso: 'KG' as 'KG' | 'LB',
    favorito: false,
    porCaja: false,
    caja: CAJA_VACIA,
    codigoEsCaja: true,
  });
  const [guardando, setGuardando] = useState(false);
  const [sesion, setSesion] = useState<Cargado[]>([]);
  const [camara, setCamara] = useState(false);

  const refCodigo = useRef<HTMLInputElement>(null);
  const refNombre = useRef<HTMLInputElement>(null);
  const refPrecio = useRef<HTMLInputElement>(null);

  useEffect(() => {
    get('/catalogo/categorias').then(setCategorias);
    refCodigo.current?.focus();
  }, []);

  const listo = () => {
    setExistente(null);
    setNuevo(null);
    setCodigo('');
    setTimeout(() => refCodigo.current?.focus(), 50);
  };

  // Escáner por puerto serie / USB-COM (Datalogic Magellan): el código llega por el puente de Electron
  const refProcesar = useRef<(cod: string) => void>(() => undefined);
  useEffect(
    () =>
      window.pos?.scanner?.onCode((c) => {
        setCodigo(c);
        refProcesar.current(c);
      }),
    [],
  );

  const procesar = async (cod: string) => {
    cod = cod.trim();
    if (!cod || buscando) return;
    setBuscando(true);
    setExistente(null);
    setNuevo(null);
    try {
      const r = await get<{ producto: { id: string } }>(`/catalogo/codigo/${encodeURIComponent(cod)}`);
      const prod = await get(`/catalogo/productos/${r.producto.id}`);
      setExistente(prod);
      setForm((f) => ({ ...f, nombre: prod.nombre, precio: String(Number(prod.precio)), categoriaId: prod.categoriaId ?? '', impuestoCodigo: prod.impuestoCodigo ?? f.impuestoCodigo, pesable: prod.pesable, favorito: prod.favorito }));
      pitido(true);
      setTimeout(() => refPrecio.current?.select(), 50);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        if (/^2\d{12}$/.test(cod)) toast.info('Parece una etiqueta de balanza: los productos pesados se registran con su PLU, no con este código.');
        setNuevo(cod);
        setForm((f) => ({ ...f, nombre: '', precio: '', pesable: false, favorito: false, porCaja: false, caja: CAJA_VACIA, codigoEsCaja: true }));
        pitido(true);
        setTimeout(() => refNombre.current?.focus(), 50);
      } else {
        pitido(false);
        toast.error((e as Error).message);
      }
    } finally {
      setBuscando(false);
    }
  };
  refProcesar.current = procesar;

  const guardar = async () => {
    if (guardando) return;
    const precio = form.precio.replace(',', '.');
    if (!form.nombre.trim()) return toast.error('Escriba el nombre');
    if (!precio || isNaN(Number(precio)) || Number(precio) < 0) return toast.error('Precio inválido');
    const imp = impuestos.find((i) => i.codigo === form.impuestoCodigo) ?? impuestos[0];
    const caja = nuevo && form.porCaja ? revisarCaja(form.caja, form.nombre, precio) : null;
    if (nuevo && form.porCaja && !caja) return;
    const deCaja = !!caja && form.codigoEsCaja;
    setGuardando(true);
    try {
      localStorage.setItem(ULTIMO_KEY, JSON.stringify({ categoriaId: form.categoriaId, impuestoCodigo: form.impuestoCodigo }));
      if (existente) {
        const r = await put(`/catalogo/productos/${existente.id}`, {
          ...existente,
          nombre: form.nombre.trim(),
          precio,
          categoriaId: form.categoriaId || null,
          impuestoCodigo: imp.codigo,
          tasaImpuesto: String(imp.tasa),
          favorito: form.favorito,
          codigos: existente.codigos.map((c: any) => c.codigo),
          preciosSucursal: existente.precios.map((x: any) => ({ sucursalId: x.sucursalId, precio: String(x.precio) })),
        });
        setSesion((s) => [{ id: r.id, codigo: existente.codigos[0]?.codigo ?? existente.sku, nombre: r.nombre, precio, accion: 'actualizado' as const }, ...s.filter((x) => x.id !== r.id)]);
      } else if (nuevo) {
        const r = await post('/catalogo/productos', {
          ...(caja && { ...caja, codigoCaja: deCaja ? nuevo : null }),
          sku: deCaja ? '' : nuevo,
          nombre: form.nombre.trim(),
          categoriaId: form.categoriaId || null,
          unidad: form.pesable ? form.unidadPeso : 'UND',
          pesable: form.pesable,
          precio,
          tasaImpuesto: String(imp.tasa),
          impuestoCodigo: imp.codigo,
          favorito: form.favorito,
          codigos: deCaja ? [] : [nuevo],
        });
        setSesion((s) => [{ id: r.id, codigo: nuevo, nombre: r.nombre, precio, accion: 'creado' as const }, ...s]);
      }
      pitido(true);
      toast.ok('Guardado');
      listo();
    } catch (e: any) {
      pitido(false);
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const deshacer = async (c: Cargado) => {
    if (c.accion !== 'creado' || !confirm(`¿Eliminar "${c.nombre}"?`)) return;
    try {
      await del(`/catalogo/productos/${c.id}`);
      setSesion((s) => s.filter((x) => x.id !== c.id));
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const enter = (e: React.KeyboardEvent, fn: () => void) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      fn();
    }
    if (e.key === 'Escape') listo();
  };

  if (modo === 'store') {
    return (
      <div className="rounded-xl bg-amber-50 p-6 text-lg text-amber-900">
        En la tienda, los productos nuevos se crean desde <b>Recibir mercancía</b>: escanee el código y, si no existe, el sistema le pide nombre y
        precio ahí mismo. Para editar precios o datos de productos existentes, abra esta pantalla conectada al servidor central.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <EncabezadoPagina titulo="Cargar productos escaneando">
        <div className="text-slate-600">{sesion.length} en esta sesión</div>
      </EncabezadoPagina>
      {!puede && <div className="rounded-xl bg-amber-50 p-3 text-amber-900">Necesita el permiso «Crear/editar productos».</div>}

      <div className="rounded-xl border bg-white p-4">
        <div className="flex flex-wrap gap-2">
          <input
            ref={refCodigo}
            className="h-16 min-w-0 flex-1 max-sm:basis-full rounded-xl border border-slate-300 px-4 text-2xl focus:border-marca-600 focus:outline-none focus:ring-2 focus:ring-marca-100 max-sm:text-lg"
            placeholder="Escanee o escriba el código"
            inputMode="numeric"
            value={codigo}
            disabled={!puede}
            onChange={(e) => setCodigo(e.target.value)}
            onKeyDown={(e) => enter(e, () => procesar(codigo))}
          />
          <Boton variante="primario" className="h-16 w-32" disabled={!puede || !codigo || buscando} onClick={() => procesar(codigo)}>
            {buscando ? '…' : 'Buscar'}
          </Boton>
          <Boton className="h-16" icono={IconoCamara} disabled={!puede} onClick={() => setCamara(!camara)}>
            Cámara
          </Boton>
        </div>
        {camara && (
          <Camara
            onCodigo={(c) => {
              setCamara(false);
              setCodigo(c);
              procesar(c);
            }}
          />
        )}
        <div className="mt-2 text-sm text-slate-500">
          Con lector USB o Bluetooth: escanee y el producto aparece solo. Enter guarda; Esc cancela.
        </div>
      </div>

      {(existente || nuevo) && (
        <div className={`rounded-xl border p-4 ${existente ? 'bg-sky-50' : 'bg-marca-50'}`}>
          <div className="mb-3 text-xl font-bold">
            {existente ? `Ya existe · ${existente.sku}` : `Producto nuevo · código ${nuevo}`}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Campo etiqueta="Nombre">
              <input ref={refNombre} className={inputCls} value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} onKeyDown={(e) => enter(e, () => refPrecio.current?.focus())} />
            </Campo>
            <Campo etiqueta={`Precio de venta con ${p.regional.nombreImpuesto}${form.pesable ? (form.unidadPeso === 'LB' ? ' (por libra)' : ' (por kilo)') : ''}`}>
              <input
                ref={refPrecio}
                className={`${inputCls} text-2xl font-bold`}
                inputMode="decimal"
                value={form.precio}
                onChange={(e) => setForm({ ...form, precio: e.target.value })}
                onKeyDown={(e) => enter(e, guardar)}
              />
            </Campo>
            <Campo etiqueta="Categoría">
              <select className={inputCls} value={form.categoriaId} onChange={(e) => setForm({ ...form, categoriaId: e.target.value })}>
                <option value="">(Sin categoría)</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Impuesto">
              <select className={inputCls} value={form.impuestoCodigo} onChange={(e) => setForm({ ...form, impuestoCodigo: e.target.value })}>
                {impuestos.map((i) => (
                  <option key={i.codigo} value={i.codigo}>
                    {i.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            {nuevo && (
              <label className="flex items-center gap-3 text-lg">
                <input type="checkbox" className="h-7 w-7" checked={form.pesable} onChange={(e) => setForm({ ...form, pesable: e.target.checked, porCaja: false })} />
                Se vende por peso
              </label>
            )}
            {nuevo && (
              <label className="flex items-center gap-3 text-lg">
                <input type="checkbox" className="h-7 w-7" checked={form.porCaja} onChange={(e) => setForm({ ...form, porCaja: e.target.checked, pesable: false })} />
                Se vende por caja y por unidad
              </label>
            )}
            {nuevo && form.porCaja && (
              <div className="space-y-3 md:col-span-2">
                <CamposCaja sinCodigo valor={form.caja} onChange={(caja) => setForm({ ...form, caja })} precio={form.precio} onPrecio={(precio) => setForm({ ...form, precio })} />
                <Campo etiqueta="El código escaneado es de">
                  <select className={inputCls} value={form.codigoEsCaja ? 'CAJA' : 'UNIDAD'} onChange={(e) => setForm({ ...form, codigoEsCaja: e.target.value === 'CAJA' })}>
                    <option value="CAJA">La caja completa</option>
                    <option value="UNIDAD">Una unidad</option>
                  </select>
                </Campo>
              </div>
            )}
            {nuevo && form.pesable && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(['KG', 'LB'] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setForm({ ...form, unidadPeso: u })}
                    className={`btn-touch h-14 text-lg border ${form.unidadPeso === u ? 'border-marca-600 bg-marca-50 text-marca-800' : 'border-slate-300 bg-white text-slate-800'}`}
                  >
                    Precio por {u === 'KG' ? 'kilo' : 'libra'}
                  </button>
                ))}
              </div>
            )}
            <label className="flex items-center gap-3 text-lg">
              <input type="checkbox" className="h-7 w-7" checked={form.favorito} onChange={(e) => setForm({ ...form, favorito: e.target.checked })} />
              Favorito en la caja
            </label>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Boton onClick={listo}>Cancelar (Esc)</Boton>
            <Boton variante="primario" className="w-56" disabled={guardando} onClick={guardar}>
              {guardando ? 'Guardando…' : 'Guardar y siguiente (Enter)'}
            </Boton>
          </div>
        </div>
      )}

      {sesion.length > 0 && (
        <div className="rounded-xl border bg-white">
          {sesion.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2">
              <Etiqueta tono={c.accion === 'creado' ? 'ok' : 'neutro'}>{c.accion === 'creado' ? 'Nuevo' : 'Editado'}</Etiqueta>
              <span className="w-40 truncate font-mono text-sm">{c.codigo}</span>
              <span className="min-w-0 flex-1 truncate text-lg max-sm:basis-full">{c.nombre}</span>
              <span className="font-semibold">{dinero(c.precio)}</span>
              <Boton className="h-11 min-h-0" onClick={() => procesar(c.codigo)}>
                Editar
              </Boton>
              {c.accion === 'creado' && (
                <Boton className="h-11 min-h-0 !text-red-700" onClick={() => deshacer(c)}>
                  Deshacer
                </Boton>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Lector con la cámara del celular (Android y iPhone). Requiere HTTPS o localhost. */
export function Camara({ onCodigo }: { onCodigo: (c: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!window.isSecureContext || !navigator.mediaDevices) {
      setError('La cámara solo funciona con HTTPS. Configure el certificado (scripts\\crear-certificado.ps1) o use un lector Bluetooth.');
      return;
    }
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let activo = true;
    const lector = crearLectorCamara();
    lector.catch(() => activo && setError('No se pudo cargar el lector de códigos. Revise la conexión e intente de nuevo.'));
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } })
      .then((s) => {
        stream = s;
        // Se cerró mientras se pedía permiso: apagar la cámara
        if (!video.current || !activo) return s.getTracks().forEach((t) => t.stop());
        video.current.srcObject = s;
        video.current.play().catch(() => undefined); // se interrumpe si se cierra enseguida
        // Cada lectura espera a la anterior, para no saturar los celulares lentos
        const leer = async () => {
          try {
            const detectar = await lector;
            const codigo = video.current && video.current.readyState >= 2 ? await detectar(video.current) : null;
            if (codigo && activo) {
              activo = false;
              return onCodigo(codigo);
            }
          } catch {
            /* seguir intentando */
          }
          if (activo) timer = setTimeout(leer, 150);
        };
        leer();
      })
      .catch(() => activo && setError('No se pudo abrir la cámara (permiso denegado o sin cámara).'));
    return () => {
      activo = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  if (error) return <div className="mt-3 rounded-xl bg-amber-50 p-3 text-amber-900">{error}</div>;
  return <video ref={video} className="mt-3 max-h-72 w-full rounded-xl bg-black object-cover" muted playsInline />;
}
