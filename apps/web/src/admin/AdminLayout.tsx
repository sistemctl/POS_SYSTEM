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
  IconoAlerta,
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
}

/** Menú agrupado por tarea, para que cada persona encuentre rápido lo que necesita. */
const MENU: { grupo: string; items: ItemMenu[] }[] = [
  {
    grupo: 'Ventas',
    items: [
      { ruta: 'reportes', icono: IconoBarras, texto: 'Informes de ventas', ayuda: 'Cuánto se vendió hoy y por cajero', permiso: PERMISOS.REPORTE_SUCURSAL },
      { ruta: 'margenes', icono: IconoGanancia, texto: 'Margen de ganancia', ayuda: 'Precio de venta, costo y ganancia por producto y mes', permiso: PERMISOS.REPORTE_SUCURSAL },
      { ruta: 'turnos', icono: IconoReloj, texto: 'Cierres de caja', ayuda: 'Turnos, arqueos y diferencias', permiso: PERMISOS.TURNO_VER_TODOS },
    ],
  },
  {
    grupo: 'Productos y bodega',
    items: [
      { ruta: 'productos', icono: IconoEtiqueta, texto: 'Productos y precios', ayuda: 'Crear, importar de Excel, cambiar precios', permiso: PERMISOS.PRODUCTO_VER },
      { ruta: 'promociones', icono: IconoPorcentaje, texto: 'Promociones', ayuda: '2x1, % de descuento, precio por cantidad', permiso: PERMISOS.PRODUCTO_VER },
      { ruta: 'recibir', icono: IconoCamion, texto: 'Recibir mercancía', ayuda: 'Entrada de pedidos de proveedores', permiso: PERMISOS.COMPRA_REGISTRAR },
      { ruta: 'inventario', icono: IconoBodega, texto: 'Inventario', ayuda: 'Existencias y ajustes', permiso: PERMISOS.INVENTARIO_VER },
    ],
  },
  {
    grupo: 'Personal',
    items: [
      { ruta: 'usuarios', icono: IconoPersonas, texto: 'Usuarios', ayuda: 'Cajeros, supervisores, claves y PIN', permiso: PERMISOS.USUARIO_GESTIONAR },
      { ruta: 'roles', icono: IconoEscudo, texto: 'Roles y permisos', ayuda: 'Qué puede hacer cada cargo', permiso: PERMISOS.USUARIO_GESTIONAR },
    ],
  },
  {
    grupo: 'Tiendas y control',
    items: [
      { ruta: 'sucursales', icono: IconoTienda, texto: 'Tiendas y cajas', ayuda: 'Sucursales, cajas, impresora y báscula', permiso: PERMISOS.SUCURSAL_GESTIONAR },
      { ruta: 'monitoreo', icono: IconoActividad, texto: 'Estado de las tiendas', ayuda: 'Conexión y sincronización', permiso: PERMISOS.MONITOREO_VER },
      { ruta: 'errores', icono: IconoAlerta, texto: 'Errores de caja', ayuda: 'Problemas que vieron los cajeros', permiso: PERMISOS.MONITOREO_VER },
      { ruta: 'auditoria', icono: IconoLista, texto: 'Auditoría', ayuda: 'Quién autorizó descuentos y anulaciones', permiso: PERMISOS.REPORTE_SUCURSAL },
    ],
  },
  {
    grupo: 'Sistema',
    items: [
      { ruta: 'sistema', icono: IconoAjustes, texto: 'Configuración', ayuda: 'País, IVA, logo, recibo y caja', permiso: PERMISOS.PRODUCTO_VER },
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
            const visibles = g.items.filter((m) => puede(m.permiso));
            if (!visibles.length) return null;
            return (
              <div key={g.grupo} className="mb-2">
                <div className="px-3 pb-1 pt-2 text-sm font-semibold text-slate-500">{g.grupo}</div>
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
              Está conectado al servidor de la tienda. Productos, precios, usuarios y roles se editan en el <b>servidor central</b> y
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
