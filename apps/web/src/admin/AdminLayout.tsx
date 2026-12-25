import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { PERMISOS, type Permiso } from '@pos/shared';
import { get, urlMedia } from '../lib/api';
import { useParametros } from '../store/parametros';
import { AsistenteInicial } from './Sistema';
import { bridge } from '../lib/hardware';
import { leerConfig } from '../lib/config';
import { useSesion } from '../store/sesion';
import { Boton, toast } from '../components/ui';
import {
  IconoActividad,
  IconoAjustes,
  IconoBalanza,
  IconoBillete,
  IconoBilletera,
  IconoCaja,
  IconoBarras,
  IconoBodega,
  IconoCamion,
  IconoCarrito,
  IconoCerrar,
  IconoEscudo,
  IconoEtiqueta,
  IconoGanancia,
  IconoLista,
  IconoMenu,
  IconoPersonas,
  IconoPorcentaje,
  IconoReloj,
  IconoRespaldo,
  IconoSalir,
  IconoTienda,
  type Icono,
} from '../components/iconos';
import { EstadoConexion } from '../components/EstadoConexion';

interface ItemMenu {
  ruta: string;
  icono: Icono;
  texto: string;
  /** Explicación corta que aparece al dejar el puntero encima */
  ayuda: string;
  permiso: Permiso;
  /** Solo existe en el servidor central */
  soloCentral?: boolean;
}

/** Menú agrupado por tarea, para que cada persona encuentre rápido lo que necesita. */
const MENU: { grupo: string; items: ItemMenu[] }[] = [
  {
    grupo: '',
    items: [{ ruta: 'inicio', icono: IconoTienda, texto: 'Inicio', ayuda: 'Cómo va el día y qué hay que atender', permiso: PERMISOS.PRODUCTO_VER }],
  },
  {
    grupo: 'Dinero',
    items: [
      { ruta: 'reportes', icono: IconoBarras, texto: 'Ventas', ayuda: 'Cuánto se vendió, por día, cajero y forma de pago', permiso: PERMISOS.REPORTE_SUCURSAL },
      { ruta: 'margenes', icono: IconoGanancia, texto: 'Ganancias', ayuda: 'Cuánto se ganó con cada producto', permiso: PERMISOS.REPORTE_SUCURSAL },
      { ruta: 'fiados', icono: IconoPersonas, texto: 'Fiados', ayuda: 'Quién debe y cuánto', permiso: PERMISOS.VENTA_CREAR },
      { ruta: 'gastos', icono: IconoBilletera, texto: 'Gastos', ayuda: 'Arriendo, servicios, sueldos y ganancia real', permiso: PERMISOS.REPORTE_SUCURSAL, soloCentral: true },
      { ruta: 'inversion', icono: IconoBillete, texto: 'Inversión', ayuda: 'Dinero invertido en la mercancía que hay', permiso: PERMISOS.REPORTE_SUCURSAL },
      { ruta: 'turnos', icono: IconoReloj, texto: 'Cierres de caja', ayuda: 'Turnos, arqueos y diferencias', permiso: PERMISOS.TURNO_VER_TODOS },
    ],
  },
  {
    grupo: 'Mercancía',
    items: [
      { ruta: 'productos', icono: IconoEtiqueta, texto: 'Productos y precios', ayuda: 'Crear, importar de Excel, cambiar precios', permiso: PERMISOS.PRODUCTO_VER },
      { ruta: 'inventario', icono: IconoBodega, texto: 'Inventario', ayuda: 'Cuánto hay de cada producto', permiso: PERMISOS.INVENTARIO_VER },
      { ruta: 'compras', icono: IconoCarrito, texto: 'Lista de compras', ayuda: 'Qué pedir según lo que se vende', permiso: PERMISOS.INVENTARIO_VER },
      { ruta: 'costos', icono: IconoBalanza, texto: 'Corregir costos', ayuda: 'Productos y ventas con un costo equivocado', permiso: PERMISOS.PRODUCTO_GESTIONAR, soloCentral: true },
      { ruta: 'recibir', icono: IconoCamion, texto: 'Recibir mercancía', ayuda: 'Entrada de pedidos de proveedores', permiso: PERMISOS.COMPRA_REGISTRAR },
      { ruta: 'promociones', icono: IconoPorcentaje, texto: 'Promociones', ayuda: '2x1, % de descuento, precio por cantidad', permiso: PERMISOS.PRODUCTO_VER },
    ],
  },
  {
    grupo: 'Equipo',
    items: [
      { ruta: 'usuarios', icono: IconoPersonas, texto: 'Usuarios', ayuda: 'Cajeros, supervisores, claves y PIN', permiso: PERMISOS.USUARIO_GESTIONAR },
      { ruta: 'roles', icono: IconoEscudo, texto: 'Permisos', ayuda: 'Qué puede hacer cada cargo', permiso: PERMISOS.USUARIO_GESTIONAR },
      { ruta: 'auditoria', icono: IconoLista, texto: 'Historial de acciones', ayuda: 'Quién autorizó descuentos y anulaciones', permiso: PERMISOS.REPORTE_SUCURSAL },
    ],
  },
  {
    grupo: 'Sistema',
    items: [
      { ruta: 'sistema', icono: IconoAjustes, texto: 'Configuración', ayuda: 'País, IVA, logo, recibo y caja', permiso: PERMISOS.PRODUCTO_VER },
      { ruta: 'sucursales', icono: IconoCaja, texto: 'Tiendas y cajas', ayuda: 'Tiendas, cajas, impresora y báscula', permiso: PERMISOS.SUCURSAL_GESTIONAR },
      { ruta: 'monitoreo', icono: IconoActividad, texto: 'Estado y errores', ayuda: 'Conexión de las tiendas y problemas de las cajas', permiso: PERMISOS.MONITOREO_VER },
      { ruta: 'backups', icono: IconoRespaldo, texto: 'Copias de seguridad', ayuda: 'Respaldos de la base de datos', permiso: PERMISOS.BACKUP_GESTIONAR },
    ],
  },
];

export function useModoServidor() {
  const [modo, setModo] = useState<'central' | 'store' | null>(null);
  useEffect(() => {
    get('/health').then((h) => setModo(h.modo)).catch(() => undefined);
  }, []);
  return modo;
}

export default function AdminLayout() {
  const nav = useNavigate();
  const { usuario, cerrarSesion, puede } = useSesion();
  const modo = useModoServidor();
  const { configurado, cargado, p } = useParametros();
  const { pathname } = useLocation();
  /** Menú desplegado (solo en pantallas angostas; en computador siempre está visible) */
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    if (!menu) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [menu]);
  // En la administración se puede ampliar con los dedos; al salir (caja) vuelve a quedar bloqueado
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta) return;
    const original = meta.content;
    meta.content = 'width=device-width, initial-scale=1.0';
    return () => {
      meta.content = original;
    };
  }, []);
  const [asistenteCerrado, setAsistenteCerrado] = useState(false);
  useEffect(() => {
    if (!usuario) nav('/admin-login');
  }, [usuario]);
  useEffect(() => {
    useParametros.getState().cargar().catch(() => undefined);
  }, []);
  if (!usuario) return null;
  const cfg = leerConfig();
  const mostrarAsistente = cargado && !configurado && !asistenteCerrado && modo === 'central' && puede(PERMISOS.CONFIG_GESTIONAR);

  const actual = MENU.flatMap((g) => g.items).find((m) => pathname.startsWith(`/admin/${m.ruta}`));

  return (
    // Aquí los botones miden lo mismo que los campos; «botones grandes» solo afecta a la caja
    <div className="flex h-full" style={{ ['--boton-alto' as string]: '48px' }}>
      {menu && <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={() => setMenu(false)} />}
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-72 max-w-[85vw] shrink-0 flex-col border-r bg-white lg:static lg:w-64 ${menu ? '' : 'max-lg:hidden'}`}
      >
        <div className="flex items-start gap-2 border-b px-4 py-3">
          <div className="min-w-0 flex-1">
            {p.marca.logoId && <img src={urlMedia(p.marca.logoId)!} alt="" className="mb-2 max-h-12 object-contain object-left" />}
            <div className="truncate font-bold text-slate-900">{p.marca.nombreComercial}</div>
            <div className="text-sm text-slate-500">Servidor {modo === 'central' ? 'central' : modo === 'store' ? 'de tienda' : '…'}</div>
          </div>
          <button className="btn-touch -mr-3 flex min-w-12 items-center justify-center text-slate-500 lg:hidden" aria-label="Cerrar menú" onClick={() => setMenu(false)}>
            <IconoCerrar className="h-6 w-6" />
          </button>
        </div>
        <nav className="scroll-touch flex-1 px-2 py-2">
          {MENU.map((g) => {
            const visibles = g.items.filter((m) => puede(m.permiso) && (!m.soloCentral || modo === 'central'));
            if (!visibles.length) return null;
            return (
              <div key={g.grupo} className="mb-2">
                {g.grupo && <div className="px-3 pb-1 pt-2 text-sm font-semibold text-slate-500">{g.grupo}</div>}
                {visibles.map((m) => (
                  <NavLink
                    key={m.ruta}
                    to={m.ruta}
                    title={m.ayuda}
                    className={({ isActive }) =>
                      `flex min-h-12 items-center gap-3 rounded-lg px-3 lg:min-h-10 ${
                        isActive ? 'bg-marca-50 font-semibold text-marca-800' : 'text-slate-700 hover:bg-slate-100'
                      }`
                    }
                  >
                    <m.icono className="h-5 w-5" />
                    {m.texto}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="flex flex-col gap-2 border-t p-3">
          <div className="truncate px-1 text-sm text-slate-600">{usuario.nombre}</div>
          {cfg.cajaId && usuario.permisos.includes(PERMISOS.VENTA_CREAR) && (
            <Boton variante="primario" icono={IconoCarrito} onClick={() => nav('/venta')}>
              Ir a caja
            </Boton>
          )}
          {bridge() && puede(PERMISOS.KIOSCO_SALIR) && (
            <Boton onClick={() => bridge()!.app.exitKiosk().then(() => toast.info('Modo kiosco desactivado'))}>Salir de kiosco</Boton>
          )}
          <Boton
            icono={IconoSalir}
            onClick={() => {
              cerrarSesion();
              nav(cfg.cajaId ? '/login' : '/admin-login');
            }}
          >
            Cerrar sesión
          </Boton>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-2 border-b bg-white px-2 py-1 lg:hidden">
          <button className="btn-touch flex min-w-12 items-center justify-center text-slate-700" aria-label="Abrir menú" aria-expanded={menu} onClick={() => setMenu(true)}>
            <IconoMenu className="h-6 w-6" />
          </button>
          <div className="min-w-0 flex-1 truncate font-semibold text-slate-900">{actual?.texto ?? 'Administración'}</div>
          <EstadoConexion />
        </header>
        <main className="scroll-touch min-w-0 flex-1 p-4 lg:p-6">
          <div className="mb-2 flex justify-end text-slate-600 max-lg:hidden">
            <EstadoConexion />
          </div>
          {modo === 'store' && (
            <div className="mb-4 rounded-xl bg-sky-50 p-3 text-sky-900">
              Está conectado al servidor de la tienda. Productos, precios, usuarios y permisos se editan en el <b>servidor central</b> y
              llegan aquí por sincronización.
            </div>
          )}
          <Outlet />
        </main>
      </div>
      {mostrarAsistente && <AsistenteInicial onTerminar={() => setAsistenteCerrado(true)} />}
    </div>
  );
}
