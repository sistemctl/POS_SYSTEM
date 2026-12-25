import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Decimal from 'decimal.js';
import { PERMISOS, type CrearVentaResponse, type PagoInput, type ProductoCaja } from '@pos/shared';
import { ApiError, del, get, post, put, urlMedia } from '../lib/api';
import { useParametros } from '../store/parametros';
import { cantidad as fmtCantidad, dinero, leerConfig } from '../lib/config';
import { abrirCajon, actualizarVisor, bridge, errorHardware, imprimirTicket, terminarVenta } from '../lib/hardware';
import { useCatalogo } from '../store/catalogo';
import { useSesion, type Turno } from '../store/sesion';
import { calcularCarrito, useVenta, type DatosVenta } from '../store/venta';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { useShortcuts } from '../hooks/useShortcuts';
import { Boton, botonEncabezado, ConfirmarModal, toast } from '../components/ui';
import {
  IconoBalanza,
  IconoBasura,
  IconoBilletera,
  IconoBuscar,
  IconoCaja,
  IconoCarrito,
  IconoAyuda,
  IconoCerrar,
  IconoDerecha,
  IconoEstrella,
  IconoEtiqueta,
  IconoImpresora,
  IconoIzquierda,
  IconoMas,
  IconoMenos,
  IconoMenu,
  IconoNumeral,
  IconoPausa,
  IconoPersonas,
  IconoPorcentaje,
  IconoRecibo,
  IconoRecuperar,
  IconoSalir,
  IconoVisto,
} from '../components/iconos';
import { conAutorizacion, solicitarAutorizacion } from '../components/Autorizacion';
import { EstadoConexion } from '../components/EstadoConexion';
import { ATAJOS } from './shortcuts';
import { BuscarModal } from './BuscarModal';
import { AbonoModal } from './AbonoModal';
import { CobroModal } from './CobroModal';
import { ModalNumero } from './ModalNumero';
import { PesarModal } from './PesarModal';
import { UnidadOCajaModal } from './UnidadOCajaModal';
import {
  AyudaModal,
  CerrarTurnoModal,
  MasOpcionesModal,
  MovimientoCajaModal,
  SuspendidasModal,
  VentasTurnoModal,
  type OpcionCaja,
} from './ModalesCaja';
import AbrirTurno from '../pages/AbrirTurno';

type ModalAbierto =
  | { tipo: 'buscar'; aviso?: string }
  | { tipo: 'masOpciones' }
  | { tipo: 'ayuda' }
  | { tipo: 'cancelar' }
  | { tipo: 'cobro' }
  | { tipo: 'pesar'; producto: ProductoCaja }
  | { tipo: 'cantidad' }
  | { tipo: 'descuento' }
  | { tipo: 'precio' }
  | { tipo: 'ventas' }
  | { tipo: 'movimiento' }
  | { tipo: 'abono' }
  | { tipo: 'unidadOCaja'; producto: ProductoCaja }
  | { tipo: 'suspendidas' }
  | { tipo: 'cerrarTurno' }
  | null;

const BORRADOR_KEY = (cajaId: string) => `pos.borrador.${cajaId}`;
const POR_PAGINA_GRILLA = 40;

export default function Venta() {
  const nav = useNavigate();
  const cfg = leerConfig();
  const { usuario, turno, setTurno, cerrarSesion, puede } = useSesion();
  const catalogo = useCatalogo();
  const venta = useVenta();
  const [modal, setModal] = useState<ModalAbierto>(null);
  const [categoria, setCategoria] = useState<string>('favoritos');
  const [procesando, setProcesando] = useState(false);
  const [ultimaVenta, setUltimaVenta] = useState<CrearVentaResponse | null>(null);
  const [cargandoTurno, setCargandoTurno] = useState(true);
  const [paginaGrilla, setPaginaGrilla] = useState(0);
  const [enEspera, setEnEspera] = useState(0);
  const params = useParametros((s) => s.p);

  /** Cuántas ventas hay en espera (para el botón «Recuperar (N)») */
  const contarEnEspera = () =>
    get<unknown[]>('/ventas/suspendidas')
      .then((r) => setEnEspera(r.length))
      .catch(() => undefined);

  // ── Turno y catálogo ──
  useEffect(() => {
    if (!usuario) return nav('/login');
    get<{ turno: Turno | null }>('/turnos/actual')
      .then((r) => {
        if (r.turno && r.turno.usuarioId !== usuario.id) {
          toast.error('Esta caja tiene un turno abierto de otro cajero');
          cerrarSesion();
          return;
        }
        setTurno(r.turno);
      })
      .catch((e) => toast.error(e.message))
      .finally(() => setCargandoTurno(false));
    contarEnEspera();
    catalogo.cargar().catch((e) => {
      // Con copia local se puede seguir vendiendo aunque el servidor no responda
      if (!useCatalogo.getState().cargado) toast.error(`Catálogo: ${e.message}`);
    });
    useParametros.getState().cargar().catch(() => undefined);
    // Cada 5 min solo los cambios (precios del central); cada hora el catálogo completo
    const t = setInterval(() => useCatalogo.getState().cargar().catch(() => undefined), 5 * 60 * 1000);
    const tCompleto = setInterval(() => useCatalogo.getState().cargar(true).catch(() => undefined), 60 * 60 * 1000);
    const tParams = setInterval(() => useParametros.getState().cargar().catch(() => undefined), 5 * 60 * 1000);
    return () => {
      clearInterval(t);
      clearInterval(tCompleto);
      clearInterval(tParams);
    };
  }, []);

  // ── Recuperación de venta en curso (corte de luz / cierre inesperado) ──
  const restaurado = useRef(false);
  useEffect(() => {
    if (!turno || restaurado.current || !cfg.cajaId) return;
    restaurado.current = true;
    if (useVenta.getState().lineas.length) return;
    let local: DatosVenta | null = null;
    try {
      const raw = localStorage.getItem(BORRADOR_KEY(cfg.cajaId));
      if (raw) local = JSON.parse(raw);
    } catch {
      /* ignorar */
    }
    const aplicar = (d: DatosVenta | null) => {
      if (d?.lineas?.length) {
        venta.restaurar(d);
        toast.info('Se recuperó la venta en curso');
      }
    };
    if (local?.lineas?.length) aplicar(local);
    else get<{ data: DatosVenta | null }>('/ventas/borrador').then((r) => aplicar(r.data)).catch(() => undefined);
  }, [turno]);

  // Guardar borrador en cada cambio (local inmediato + servidor con retardo)
  useEffect(() => {
    if (!cfg.cajaId || !turno) return;
    const datos: DatosVenta = { ventaId: venta.ventaId, lineas: venta.lineas, autorizacionIds: venta.autorizacionIds };
    try {
      if (datos.lineas.length) localStorage.setItem(BORRADOR_KEY(cfg.cajaId), JSON.stringify(datos));
      else localStorage.removeItem(BORRADOR_KEY(cfg.cajaId));
    } catch {
      /* ignorar */
    }
    const t = setTimeout(() => {
      (datos.lineas.length ? put('/ventas/borrador', { data: datos }) : del('/ventas/borrador')).catch(() => undefined);
    }, 1000);
    return () => clearTimeout(t);
  }, [venta.lineas, venta.autorizacionIds, venta.ventaId, turno]);

  // ── Totales (misma lógica que la API) ──
  const totales = useMemo(() => {
    try {
      return calcularCarrito(venta.lineas, catalogo.promociones);
    } catch {
      return null;
    }
  }, [venta.lineas, catalogo.promociones]);

  // Visor de cliente (segundo monitor)
  useEffect(() => {
    actualizarVisor({
      lineas: venta.lineas.map((l, i) => ({ nombre: l.nombre, cantidad: fmtCantidad(l.cantidad, l.unidad), total: totales?.lineas[i]?.total ?? '0' })),
      total: totales?.total ?? '0.00',
      ahorro: totales?.descuento ?? '0.00',
      moneda: cfg.moneda,
      vuelto: ultimaVenta?.vuelto ?? null,
    });
  }, [totales, ultimaVenta]);

  // ── Cierre de sesión por inactividad (solo con el carrito vacío) ──
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (!useVenta.getState().lineas.length) cerrarSesion('Sesión cerrada por inactividad');
      }, useParametros.getState().p.caja.inactividadMin * 60_000);
    };
    reset();
    window.addEventListener('pointerdown', reset);
    window.addEventListener('keydown', reset);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, []);

  // ── Agregar productos ──
  const agregarProducto = useCallback(
    /** Sin `porCaja` (se tocó el producto) se pregunta; con el lector ya se sabe por el código */
    (p: ProductoCaja, cant?: number, porCaja?: boolean) => {
      setUltimaVenta(null);
      if (p.pesable && cant === undefined) {
        setModal({ tipo: 'pesar', producto: p });
        return;
      }
      if (p.unidadesPorCaja && p.precioCaja && porCaja === undefined) {
        setModal({ tipo: 'unidadOCaja', producto: p });
        return;
      }
      venta.agregar(p, cant, porCaja);
    },
    [venta],
  );

  useBarcodeScanner(
    (codigo) => {
      const r = catalogo.resolver(codigo);
      if (!r) {
        // En vez de solo un aviso que desaparece, se abre la búsqueda para encontrarlo por nombre
        setModal({ tipo: 'buscar', aviso: `No se encontró el código ${codigo}. Búsquelo por nombre:` });
        import('../lib/logs').then((m) => m.reportarError(`Producto no encontrado: ${codigo}`, undefined, 'warn')).catch(() => undefined);
        return;
      }
      agregarProducto(r.producto, r.cantidad, !!r.porCaja);
    },
    !!turno && (modal === null || modal.tipo === 'buscar'),
  );

  // Avisos del escáner por puerto serie (cable desconectado, puerto ocupado…)
  useEffect(() => bridge()?.scanner?.onError((m) => toast.error(m)), []);

  const lineaSel = venta.lineas.find((l) => l.key === venta.seleccion) ?? null;

  // ── Acciones con permisos ──
  const quitar = async (key: string) => {
    const l = venta.lineas.find((x) => x.key === key);
    if (!l) return;
    if (!puede(PERMISOS.VENTA_ANULAR_ITEM)) {
      const r = await solicitarAutorizacion(PERMISOS.VENTA_ANULAR_ITEM, {
        motivo: `Quitar ${l.nombre}`,
        consumir: true,
        detalle: { productoId: l.productoId, cantidad: l.cantidad, precio: l.precioUnitario },
      });
      if (!r) return;
    }
    venta.quitar(key);
  };

  const cambiarCantidad = async (key: string, delta: number) => {
    const l = venta.lineas.find((x) => x.key === key);
    if (!l) return;
    const nueva = new Decimal(l.cantidad).plus(delta);
    if (nueva.lte(0)) return quitar(key);
    if (delta < 0 && !puede(PERMISOS.VENTA_ANULAR_ITEM)) {
      const r = await solicitarAutorizacion(PERMISOS.VENTA_ANULAR_ITEM, { motivo: `Reducir ${l.nombre}`, consumir: true });
      if (!r) return;
    }
    venta.setCantidad(key, nueva.toString());
  };

  const aplicarDescuento = async (pct: string) => {
    if (!lineaSel) return;
    const n = Number(pct);
    if (n < 0 || n > 100) return toast.error('Porcentaje inválido');
    const propio = puede(PERMISOS.VENTA_DESCUENTO) && n <= (usuario?.descuentoMaximo ?? 0);
    if (n > 0 && !propio) {
      const r = await solicitarAutorizacion(PERMISOS.VENTA_DESCUENTO, { motivo: `${n}% en ${lineaSel.nombre}` });
      if (!r) return;
      if (n > r.descuentoMaximo) return toast.error(`El supervisor puede autorizar hasta ${r.descuentoMaximo}%`);
      venta.agregarAutorizacion(r.autorizacionId);
    }
    venta.setDescuento(lineaSel.key, String(n));
    setModal(null);
  };

  const cambiarPrecio = async (precio: string) => {
    if (!lineaSel) return;
    if (!puede(PERMISOS.PRECIO_MODIFICAR)) {
      const r = await solicitarAutorizacion(PERMISOS.PRECIO_MODIFICAR, { motivo: `${lineaSel.nombre}: ${dinero(lineaSel.precioLista)} → ${dinero(precio)}` });
      if (!r) return;
      venta.agregarAutorizacion(r.autorizacionId);
    }
    venta.setPrecio(lineaSel.key, precio);
    setModal(null);
  };

  const suspender = async () => {
    if (!venta.lineas.length) return;
    try {
      await post('/ventas/suspendidas', {
        etiqueta: `${venta.lineas.length} productos · ${dinero(totales?.total ?? 0)}`,
        data: { ventaId: venta.ventaId, lineas: venta.lineas, autorizacionIds: venta.autorizacionIds },
      });
      venta.limpiar();
      setUltimaVenta(null);
      toast.ok('Venta puesta en espera. Puede atender al siguiente cliente.');
      contarEnEspera();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  /** Se llama después de que el cajero confirma en la ventana «¿Cancelar toda la venta?» */
  const cancelarVenta = async () => {
    setModal(null);
    if (!venta.lineas.length) return;
    if (!puede(PERMISOS.VENTA_ANULAR_ITEM)) {
      const r = await solicitarAutorizacion(PERMISOS.VENTA_ANULAR_ITEM, {
        motivo: 'Cancelar venta completa',
        consumir: true,
        detalle: { lineas: venta.lineas.length, total: totales?.total },
      });
      if (!r) return;
    }
    venta.limpiar();
  };

  // ── Cobro ──
  const cobrar = async (pagos: PagoInput[], clienteId?: string) => {
    if (!turno || !totales) return;
    setProcesando(true);
    try {
      const r = await conAutorizacion(
        (ids) =>
          post<CrearVentaResponse>('/ventas', {
            id: venta.ventaId,
            turnoId: turno.id,
            items: venta.lineas.map((l) => ({
              productoId: l.productoId,
              cantidad: l.cantidad,
              precioUnitario: l.precioUnitario,
              porCaja: !!l.caja,
              descuentoPorcentaje: l.descuentoPorcentaje,
            })),
            pagos: pagos.map((p) => ({ ...p, monto: String(p.monto) })),
            totalEsperado: totales.total,
            clienteId,
            autorizacionIds: ids,
          }),
        venta.autorizacionIds,
      );
      if (!r) return;
      setModal(null);
      setUltimaVenta(r);
      venta.limpiar();
      // El cajón se abre junto con la impresión, o solo si la venta no necesita recibo (pago en efectivo)
      terminarVenta(r.ticket, cfg.moneda, r.imprimirRecibo !== false).catch((e) => toast.error(`Impresora: ${e.message}`));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        toast.error(e.message);
        await catalogo.cargar();
      } else if (e instanceof ApiError && e.sinConexion) {
        toast.error('Sin conexión con el servidor de la tienda. La venta NO se registró; reintente.');
      } else {
        toast.error((e as Error).message);
      }
    } finally {
      setProcesando(false);
    }
  };

  const reimprimirUltima = async () => {
    setModal(null);
    try {
      const t = await get('/ventas/ultima');
      await imprimirTicket(t, cfg.moneda);
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  // ── Opciones que no se usan en cada venta (botón «Más opciones») ──
  const sinSeleccion = 'Primero toque un producto de la lista';
  const opciones: OpcionCaja[] = [
    {
      texto: 'Descuento',
      icono: IconoPorcentaje,
      ayuda: 'Rebajar un % al producto seleccionado',
      atajo: ATAJOS.descuento,
      bloqueada: lineaSel ? null : sinSeleccion,
      onClick: () => setModal({ tipo: 'descuento' }),
    },
    {
      texto: 'Cambiar precio',
      icono: IconoEtiqueta,
      ayuda: 'Cuando el precio de la etiqueta es distinto',
      bloqueada: lineaSel ? null : sinSeleccion,
      onClick: () => setModal({ tipo: 'precio' }),
    },
    {
      texto: 'Ventas del turno',
      icono: IconoRecibo,
      ayuda: 'Ver, reimprimir o anular una venta ya cobrada',
      atajo: ATAJOS.ventas,
      onClick: () => setModal({ tipo: 'ventas' }),
    },
    { texto: 'Reimprimir último recibo', icono: IconoImpresora, ayuda: 'Si el cliente pide otra copia', onClick: reimprimirUltima },
    { texto: 'Retiro / ingreso de efectivo', icono: IconoBilletera, ayuda: 'Sacar o meter dinero al cajón', onClick: () => setModal({ tipo: 'movimiento' }) },
    ...(params.caja.formasPago.includes('FIADO')
      ? [{ texto: 'Abono de un fiado', icono: IconoPersonas, ayuda: 'Un cliente paga lo que debe', onClick: () => setModal({ tipo: 'abono' }) }]
      : []),
    ...(bridge() && puede(PERMISOS.CAJA_ABRIR_CAJON)
      ? [{ texto: 'Abrir cajón', icono: IconoCaja, ayuda: 'Abre el cajón del dinero', onClick: () => { setModal(null); abrirCajon().catch((e) => toast.error(`No se pudo abrir el cajón: ${errorHardware(e)}`)); } }]
      : []),
    { texto: 'Ayuda', icono: IconoAyuda, ayuda: 'Cómo usar la caja y teclas rápidas', atajo: ATAJOS.ayuda, onClick: () => setModal({ tipo: 'ayuda' }) },
    {
      texto: 'Cancelar venta',
      icono: IconoCerrar,
      ayuda: 'Borra todos los productos de esta venta',
      peligro: true,
      bloqueada: venta.lineas.length ? null : 'No hay venta en curso',
      onClick: () => setModal({ tipo: 'cancelar' }),
    },
  ];

  // ── Atajos de teclado ──
  const sinModal = modal === null;
  useShortcuts(
    {
      [ATAJOS.buscar]: () => setModal({ tipo: 'buscar' }),
      [ATAJOS.cantidad]: () => setModal({ tipo: 'cantidad' }),
      [ATAJOS.ayuda]: () => setModal({ tipo: 'ayuda' }),
      [ATAJOS.masOpciones]: () => setModal({ tipo: 'masOpciones' }),
      [ATAJOS.pesar]: () => lineaSel?.pesable && setModal({ tipo: 'pesar', producto: catalogo.porId.get(lineaSel.productoId)! }),
      [ATAJOS.suspender]: suspender,
      [ATAJOS.recuperar]: () => setModal({ tipo: 'suspendidas' }),
      [ATAJOS.descuento]: () => lineaSel && setModal({ tipo: 'descuento' }),
      [ATAJOS.quitar]: () => lineaSel && quitar(lineaSel.key),
      [ATAJOS.cobrar]: () => venta.lineas.length && setModal({ tipo: 'cobro' }),
      [ATAJOS.ventas]: () => setModal({ tipo: 'ventas' }),
      [ATAJOS.cerrarTurno]: () => !venta.lineas.length && setModal({ tipo: 'cerrarTurno' }),
    },
    sinModal,
  );

  if (!usuario) return null;
  if (cargandoTurno) return <div className="p-10 text-2xl">Cargando…</div>;
  if (!turno) return <AbrirTurno />;

  const todosVisibles =
    categoria === 'favoritos'
      ? catalogo.productos.filter((p) => p.favorito)
      : catalogo.productos.filter((p) => p.categoriaId === categoria);
  // Con miles de productos no se dibujan todos los botones: se pagina la grilla
  const totalPaginas = Math.max(1, Math.ceil(todosVisibles.length / POR_PAGINA_GRILLA));
  const pag = Math.min(paginaGrilla, totalPaginas - 1);
  const productosVisibles = todosVisibles.slice(pag * POR_PAGINA_GRILLA, (pag + 1) * POR_PAGINA_GRILLA);
  const columnas = params.caja.columnasGrilla;

  return (
    <div className="flex h-full flex-col">
      {/* Encabezado */}
      <header className="flex items-center gap-3 bg-marca-800 px-4 py-2 text-white">
        {params.marca.logoId ? (
          <img src={urlMedia(params.marca.logoId)!} alt="" className="h-11 max-w-[130px] rounded-md bg-white object-contain p-1" />
        ) : (
          <IconoCarrito className="h-7 w-7" />
        )}
        <div className="leading-tight">
          <div className="text-lg font-bold">{cfg.cajaNombre}</div>
          <div className="text-sm text-white/75">{usuario.nombre}</div>
        </div>
        <div className="flex-1" />
        <EstadoConexion />
        <Reloj />
        <Boton className={botonEncabezado} onClick={() => setModal({ tipo: 'ayuda' })} atajo={ATAJOS.ayuda}>
          Ayuda
        </Boton>
        <Boton
          className={botonEncabezado}
          onClick={() =>
            venta.lineas.length ? toast.info('Termine o ponga en espera la venta antes de cerrar el turno') : setModal({ tipo: 'cerrarTurno' })
          }
          atajo={ATAJOS.cerrarTurno}
        >
          Cerrar turno
        </Boton>
        {puede(PERMISOS.PRODUCTO_GESTIONAR) || puede(PERMISOS.REPORTE_SUCURSAL) ? (
          <Boton className={botonEncabezado} onClick={() => nav('/admin')}>
            Admin
          </Boton>
        ) : null}
        <Boton className={botonEncabezado} icono={IconoSalir} disabled={!!venta.lineas.length} onClick={() => cerrarSesion()}>
          Salir
        </Boton>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Ticket */}
        <section className="m-3 mr-0 flex w-[42%] min-w-[420px] flex-col overflow-hidden rounded-xl border bg-white">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <h1 className="text-lg font-bold text-slate-900">Venta actual</h1>
            <span className="text-base text-slate-500">
              {venta.lineas.length} {venta.lineas.length === 1 ? 'producto' : 'productos'}
            </span>
          </div>
          <div className="scroll-touch flex-1">
            {venta.lineas.map((l, i) => {
              const calc = totales?.lineas[i];
              const sel = l.key === venta.seleccion;
              return (
                <div
                  key={l.key}
                  onClick={() => venta.seleccionar(l.key)}
                  className={`flex items-start gap-3 border-b px-4 py-2 transition-colors ${sel ? 'linea-nueva bg-marca-50' : 'hover:bg-slate-50'}`}
                >
                  {/* Cantidad: ancho fijo para que todos los nombres queden alineados */}
                  <div className={`w-14 shrink-0 text-right text-lg font-bold leading-tight ${sel ? 'text-marca-800' : 'text-slate-700'}`}>
                    {l.pesable ? (
                      <>
                        {Number(l.cantidad).toFixed(3)}
                        <div className="text-sm font-medium text-slate-500">{l.unidad.toLowerCase()}</div>
                      </>
                    ) : (
                      <>{Number(l.cantidad)} ×</>
                    )}
                  </div>
                  {/* Dos renglones: arriba nombre y total (el nombre usa todo el ancho, hasta 2 líneas);
                      abajo precio y botones. Antes iba todo en uno y los botones dejaban el nombre sin espacio. */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-3">
                      <div className="line-clamp-2 min-w-0 flex-1 break-words text-lg font-semibold leading-tight text-slate-900" title={l.nombre}>
                        {l.nombre}
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-lg font-bold leading-tight text-slate-900">{dinero(calc?.total ?? 0)}</div>
                        {calc && Number(calc.descuentoPromocion) + Number(calc.descuentoManual) > 0 && (
                          <div className="text-sm text-marca-700">ahorro {dinero(Number(calc.descuentoPromocion) + Number(calc.descuentoManual))}</div>
                        )}
                      </div>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="min-w-0 flex-1 truncate text-sm text-slate-500">
                        {l.pesable ? `${dinero(l.precioUnitario)} / ${l.unidad.toLowerCase()}` : `${dinero(l.precioUnitario)} ${l.caja ? 'la caja' : 'c/u'}`}
                        {l.precioUnitario !== l.precioLista && <span className="ml-1 text-amber-700">(precio modificado)</span>}
                        {Number(l.descuentoPorcentaje) > 0 && <span className="ml-1 text-amber-700">-{l.descuentoPorcentaje}%</span>}
                        {calc?.promocionId && (
                          <span className="ml-1 font-semibold text-marca-700">
                            {catalogo.promociones.find((p) => p.id === calc.promocionId)?.nombre ?? 'Promo'}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {sel && (
                          <button
                            aria-label={`Quitar ${l.nombre}`}
                            className="btn-touch flex h-11 min-h-0 w-11 min-w-0 items-center justify-center text-red-600 hover:bg-red-50"
                            onClick={(e) => { e.stopPropagation(); quitar(l.key); }}
                          >
                            <IconoBasura className="h-5 w-5" />
                          </button>
                        )}
                        {!l.pesable && (
                          <div className="flex items-center rounded-[var(--radio)] border border-slate-300 bg-white">
                            <button
                              aria-label="Una menos"
                              className="btn-touch flex h-11 min-h-0 w-11 min-w-0 items-center justify-center text-slate-700 hover:bg-slate-100"
                              onClick={(e) => { e.stopPropagation(); cambiarCantidad(l.key, -1); }}
                            >
                              <IconoMenos className="h-5 w-5" />
                            </button>
                            <button
                              aria-label="Una más"
                              className="btn-touch flex h-11 min-h-0 w-11 min-w-0 items-center justify-center border-l text-slate-700 hover:bg-slate-100"
                              onClick={(e) => { e.stopPropagation(); cambiarCantidad(l.key, 1); }}
                            >
                              <IconoMas className="h-5 w-5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {!venta.lineas.length && (
              <div className="flex h-full flex-col items-center justify-center p-6">
                {ultimaVenta ? (
                  <div className="w-full rounded-xl bg-marca-50 p-6 text-center text-slate-800">
                    <div className="flex items-center justify-center gap-2 text-xl font-bold text-marca-800">
                      <IconoVisto className="h-6 w-6" /> Venta registrada
                    </div>
                    <div className="mt-1 text-lg text-slate-600">Recibo {ultimaVenta.numero} · Total {dinero(ultimaVenta.total)}</div>
                    <div className="mt-5 text-lg text-slate-600">Cambio para el cliente</div>
                    <div className="text-6xl font-extrabold text-slate-900">{dinero(ultimaVenta.vuelto)}</div>
                    {ultimaVenta.imprimirRecibo === false && (
                      <div className="mt-5 border-t border-marca-100 pt-4">
                        <div className="mb-2 text-base text-slate-600">Esta venta no imprimió recibo. ¿El cliente lo pide?</div>
                        <Boton
                          icono={IconoImpresora}
                          className="h-14 w-full text-lg"
                          onClick={() => imprimirTicket(ultimaVenta.ticket, cfg.moneda, true).catch((e) => toast.error(`Impresora: ${errorHardware(e)}`))}
                        >
                          Imprimir recibo
                        </Boton>
                      </div>
                    )}
                  </div>
                ) : (
                  <ol className="w-full max-w-sm space-y-4 text-xl text-slate-600">
                    {[
                      'Pase el producto por el lector o tóquelo a la derecha',
                      'Toque el botón COBRAR',
                      'Entregue el cambio y el recibo',
                    ].map((t, i) => (
                      <li key={t} className="flex items-center gap-4">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 font-bold text-slate-700">{i + 1}</span>
                        {t}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </div>

          {/* Totales */}
          <div className="border-t px-5 py-3">
            {venta.multiplicador && (
              <div className="mb-2 rounded-lg bg-amber-100 p-2 text-center text-lg font-bold text-amber-900">Próximo producto × {venta.multiplicador}</div>
            )}
            <div className="flex justify-between text-base text-slate-600">
              <span>Subtotal</span>
              <span>{dinero(totales?.subtotal ?? 0)}</span>
            </div>
            {(params.regional.impuestos.some((i) => i.tasa > 0) || Number(totales?.impuesto ?? 0) > 0) && (
              <div className="flex justify-between text-base text-slate-600">
                <span>{params.regional.nombreImpuesto}</span>
                <span>{dinero(totales?.impuesto ?? 0)}</span>
              </div>
            )}
            {Number(totales?.descuento ?? 0) > 0 && (
              <div className="flex justify-between font-semibold text-marca-700">
                <span>Ahorro</span>
                <span>-{dinero(totales!.descuento)}</span>
              </div>
            )}
            <div className="mt-1 flex items-baseline justify-between text-slate-900">
              <span className="text-2xl font-bold">Total</span>
              <span className="text-6xl font-extrabold tracking-tight">{dinero(totales?.total ?? 0)}</span>
            </div>
          </div>
        </section>

        {/* Productos y acciones */}
        <section className="flex flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 gap-2 overflow-x-auto px-3 pt-3 [scrollbar-width:thin]">
            {[{ id: 'favoritos', nombre: 'Favoritos', color: null as string | null }, ...catalogo.categorias].map((c) => {
              const activa = categoria === c.id;
              return (
                <button
                  key={c.id}
                  aria-pressed={activa}
                  onClick={() => { setCategoria(c.id); setPaginaGrilla(0); }}
                  className={`btn-touch flex shrink-0 items-center gap-2 border px-4 text-lg ${
                    activa ? 'border-marca-600 bg-marca-50 text-marca-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {c.id === 'favoritos' ? (
                    <IconoEstrella className="h-4 w-4" />
                  ) : (
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color ?? '#94a3b8' }} />
                  )}
                  {c.nombre}
                </button>
              );
            })}
          </div>

          <div
            className="scroll-touch grid flex-1 content-start gap-2.5 p-3"
            style={{
              gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))`,
              gridAutoRows: params.caja.tamanoBotones === 'GRANDE' ? '156px' : '124px',
            }}
          >
            {productosVisibles.map((p) => {
              const color = p.color ?? catalogo.categorias.find((c) => c.id === p.categoriaId)?.color ?? '#94a3b8';
              const conImagen = !!p.imagen && params.caja.mostrarImagenes;
              const grande = params.caja.tamanoBotones === 'GRANDE';
              return (
                <button
                  key={p.id}
                  onClick={() => agregarProducto(p)}
                  className="btn-touch flex min-w-0 flex-col overflow-hidden border border-slate-300 bg-white text-left hover:border-slate-400"
                >
                  {/* La foto (o la inicial sobre el color de la categoría) ocupa lo que dejen libre nombre y precio */}
                  {conImagen ? (
                    <img src={urlMedia(p.imagen!)!} alt="" loading="lazy" className="min-h-0 w-full flex-1 object-contain pt-1" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex min-h-0 w-full flex-1 items-center justify-center text-xl font-bold"
                      style={{ backgroundColor: `color-mix(in srgb, ${color} 14%, white)`, color: `color-mix(in srgb, ${color} 70%, black)` }}
                    >
                      {p.nombre.trim().charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="w-full shrink-0 px-2.5 py-1.5">
                    <span className={`line-clamp-2 break-words font-semibold leading-tight text-slate-900 ${grande ? 'text-lg' : 'text-base'}`}>{p.nombre}</span>
                    <span className="mt-0.5 flex items-center justify-between gap-1 text-base font-medium leading-tight text-slate-600">
                      <span className="truncate">
                        {dinero(p.precio)}
                        {p.pesable ? ` / ${p.unidad.toLowerCase()}` : p.unidadesPorCaja ? ' · caja' : ''}
                      </span>
                      {p.pesable && <IconoBalanza className="h-4 w-4 text-slate-500" />}
                    </span>
                  </span>
                </button>
              );
            })}
            {!productosVisibles.length && (
              <div className="col-span-full p-6 text-center text-lg text-slate-500">
                {categoria === 'favoritos' ? 'No hay favoritos. Márquelos en Administración → Productos.' : 'Sin productos en esta categoría.'}
              </div>
            )}
          </div>
          {totalPaginas > 1 && (
            <div className="flex items-center justify-center gap-3 pb-2">
              <Boton className="h-12 min-h-0 w-20" aria-label="Página anterior" disabled={pag === 0} onClick={() => setPaginaGrilla(pag - 1)}>
                <IconoIzquierda className="h-6 w-6" />
              </Boton>
              <span className="text-lg">
                {pag + 1} / {totalPaginas}
              </span>
              <Boton className="h-12 min-h-0 w-20" aria-label="Página siguiente" disabled={pag >= totalPaginas - 1} onClick={() => setPaginaGrilla(pag + 1)}>
                <IconoDerecha className="h-6 w-6" />
              </Boton>
            </div>
          )}

          {/* Barra de acciones táctil */}
          {/* Solo lo que se usa en cada venta; lo demás está en «Más opciones». COBRAR es el único botón de color. */}
          <div className="grid shrink-0 grid-cols-4 gap-2 p-3 pt-1">
            <Boton className="text-lg" icono={IconoBuscar} onClick={() => setModal({ tipo: 'buscar' })} atajo={ATAJOS.buscar}>
              Buscar
            </Boton>
            <Boton className="text-lg" icono={IconoNumeral} onClick={() => setModal({ tipo: 'cantidad' })} atajo={ATAJOS.cantidad}>
              Cantidad
            </Boton>
            <Boton
              className="text-lg"
              icono={IconoBasura}
              onClick={() => (lineaSel ? quitar(lineaSel.key) : toast.info(sinSeleccion))}
              atajo={ATAJOS.quitar}
            >
              Quitar
            </Boton>
            {venta.lineas.length ? (
              <Boton className="text-lg" icono={IconoPausa} onClick={suspender} atajo={ATAJOS.suspender}>
                En espera
              </Boton>
            ) : (
              <Boton className="text-lg" icono={IconoRecuperar} onClick={() => setModal({ tipo: 'suspendidas' })} atajo={ATAJOS.recuperar}>
                Recuperar
                {!!enEspera && <span className="ml-2 rounded-full bg-amber-400 px-2 text-base font-bold text-amber-950">{enEspera}</span>}
              </Boton>
            )}
            <Boton className="!px-2 text-lg" icono={IconoMenu} onClick={() => setModal({ tipo: 'masOpciones' })} atajo={ATAJOS.masOpciones}>
              Más opciones
            </Boton>
            <Boton
              variante="primario"
              className="col-span-3 min-h-[80px] text-3xl font-extrabold"
              disabled={!venta.lineas.length || !totales}
              onClick={() => setModal({ tipo: 'cobro' })}
              atajo={ATAJOS.cobrar}
            >
              COBRAR {totales && venta.lineas.length ? dinero(totales.total) : ''}
            </Boton>
          </div>
        </section>
      </div>

      {/* Modales */}
      {modal?.tipo === 'masOpciones' && <MasOpcionesModal opciones={opciones} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'ayuda' && <AyudaModal onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'cancelar' && (
        <ConfirmarModal
          titulo="¿Cancelar toda la venta?"
          mensaje={
            <>
              Se borrarán <b>{venta.lineas.length} productos</b> por <b>{dinero(totales?.total ?? 0)}</b>.
              {!puede(PERMISOS.VENTA_ANULAR_ITEM) && <div className="mt-2 text-base text-slate-500">Necesitará la autorización de un supervisor.</div>}
            </>
          }
          textoSi="Sí, cancelar venta"
          onSi={cancelarVenta}
          onNo={() => setModal(null)}
        />
      )}
      {modal?.tipo === 'buscar' && (
        <BuscarModal
          key={modal.aviso ?? ''}
          aviso={modal.aviso}
          onCerrar={() => setModal(null)}
          onElegir={(p) => {
            setModal(null);
            agregarProducto(p);
          }}
        />
      )}
      {modal?.tipo === 'unidadOCaja' && (
        <UnidadOCajaModal
          producto={modal.producto}
          onCerrar={() => setModal(null)}
          onElegir={(porCaja) => {
            venta.agregar(modal.producto, undefined, porCaja);
            setModal(null);
          }}
        />
      )}
      {modal?.tipo === 'pesar' && (
        <PesarModal
          producto={modal.producto}
          onCerrar={() => setModal(null)}
          onAceptar={(kg) => {
            venta.agregar(modal.producto, kg);
            setModal(null);
          }}
        />
      )}
      {modal?.tipo === 'cantidad' && (
        <ModalNumero
          titulo={lineaSel && !lineaSel.pesable ? `¿${lineaSel.caja ? 'Cuántas cajas' : 'Cuántas unidades'} de ${lineaSel.caja ? lineaSel.nombre.replace(/^CAJA x\d+ /, '') : lineaSel.nombre}?` : '¿Cuántas unidades del próximo producto?'}
          descripcion={
            lineaSel && !lineaSel.pesable
              ? `Ahora hay ${fmtCantidad(lineaSel.cantidad, lineaSel.unidad)}. Escriba la cantidad total y toque Aceptar.`
              : 'Escriba el número, toque Aceptar y luego pase el producto por el lector.'
          }
          onCerrar={() => setModal(null)}
          onAceptar={async (v) => {
            const n = Number(v);
            if (n <= 0) return;
            if (lineaSel && !lineaSel.pesable) {
              const delta = n - Number(lineaSel.cantidad);
              setModal(null);
              if (delta !== 0) await cambiarCantidad(lineaSel.key, delta);
            } else {
              venta.setMultiplicador(Math.round(n));
              setModal(null);
            }
          }}
          decimales={false}
        />
      )}
      {modal?.tipo === 'descuento' && lineaSel && (
        <ModalNumero titulo={`Descuento: ${lineaSel.nombre}`} sufijo="%" onCerrar={() => setModal(null)} onAceptar={aplicarDescuento} />
      )}
      {modal?.tipo === 'precio' && lineaSel && (
        <ModalNumero titulo={`Nuevo precio: ${lineaSel.nombre}`} descripcion={`Precio de lista: ${dinero(lineaSel.precioLista)}`} onCerrar={() => setModal(null)} onAceptar={cambiarPrecio} />
      )}
      {modal?.tipo === 'cobro' && totales && (
        <CobroModal total={totales.total} procesando={procesando} onCerrar={() => setModal(null)} onCobrar={cobrar} />
      )}
      {modal?.tipo === 'ventas' && <VentasTurnoModal onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'abono' && <AbonoModal onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'movimiento' && <MovimientoCajaModal onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'suspendidas' && (
        <SuspendidasModal
          onCerrar={() => {
            setModal(null);
            contarEnEspera();
          }}
          onRecuperar={(d) => {
            if (venta.lineas.length) {
              toast.error('Termine o ponga en espera la venta actual primero');
              return;
            }
            venta.restaurar(d);
            setUltimaVenta(null);
            setModal(null);
            contarEnEspera();
          }}
        />
      )}
      {modal?.tipo === 'cerrarTurno' && (
        <CerrarTurnoModal
          onCerrar={() => setModal(null)}
          onVerEnEspera={() => setModal({ tipo: 'suspendidas' })}
          onCerrado={() => {
            setModal(null);
            setTurno(null);
            cerrarSesion('Turno cerrado');
          }}
        />
      )}
    </div>
  );
}

/** Hora y fecha en el encabezado de la caja */
function Reloj() {
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="mx-2 text-right leading-tight">
      <div className="text-lg font-bold">{ahora.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</div>
      <div className="text-sm text-white/75 first-letter:uppercase">{ahora.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'short' })}</div>
    </div>
  );
}
