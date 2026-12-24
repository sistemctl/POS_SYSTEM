import { ReactNode, useEffect } from 'react';
import { create } from 'zustand';
import { IconoBorrar, IconoCerrar, type Icono } from './iconos';

type Variante = 'primario' | 'secundario' | 'peligro' | 'alerta' | 'neutro' | 'info';

const estilos: Record<Variante, string> = {
  primario: 'bg-marca-600 text-white hover:bg-marca-700',
  secundario: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50',
  peligro: 'bg-red-600 text-white hover:bg-red-700',
  alerta: 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200',
  neutro: 'bg-slate-700 text-white hover:bg-slate-800',
  info: 'bg-sky-700 text-white hover:bg-sky-800',
};

/** Opción elegida dentro de un grupo de botones (pestañas, filtros, unidades) */
export const elegidoCls = '!border-marca-600 !bg-marca-50 !text-marca-800';

/** Botones discretos sobre el encabezado de color (caja e inicio de sesión) */
export const botonEncabezado = 'h-12 min-h-0 !border-white/25 !bg-transparent !text-white hover:!bg-white/15';

export function Boton({
  children,
  variante = 'secundario',
  className = '',
  atajo,
  icono: Icono,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante; atajo?: string; icono?: Icono }) {
  return (
    <button type="button" {...props} className={`btn-touch px-4 select-none ${estilos[variante]} ${className}`}>
      <span className="flex flex-col items-center justify-center leading-tight">
        {Icono ? (
          <span className="flex items-center justify-center gap-2">
            <Icono />
            <span>{children}</span>
          </span>
        ) : (
          children
        )}
        {atajo && <span className="text-[11px] font-normal opacity-70">{atajo}</span>}
      </span>
    </button>
  );
}

export function Modal({
  titulo,
  children,
  onCerrar,
  ancho = 'max-w-2xl',
  alto,
}: {
  titulo: string;
  children: ReactNode;
  onCerrar?: () => void;
  ancho?: string;
  /**
   * Altura fija (ej. 'h-[95vh]'). Úsela cuando el contenido cambia de tamaño (búsquedas):
   * así la ventana no salta de lugar. El contenido queda en columna y debe tener su propia zona con scroll.
   */
  alto?: string;
}) {
  useEffect(() => {
    if (!onCerrar) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onCerrar]);
  return (
    // aria-modal también le indica a la recarga automática (lib/actualizacion) que hay una ventana abierta
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 max-sm:items-end sm:p-4" role="dialog" aria-modal="true" aria-label={titulo}>
      <div className={`w-full ${ancho} ${alto ?? 'max-h-[95vh]'} flex flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl`}>
        <div className="flex shrink-0 items-center justify-between border-b py-2 pl-5 pr-2">
          <h2 className="text-xl font-bold">{titulo}</h2>
          {onCerrar && (
            <button className="btn-touch flex items-center justify-center text-slate-500 hover:bg-slate-100" onClick={onCerrar} aria-label="Cerrar">
              <IconoCerrar className="h-6 w-6" />
            </button>
          )}
        </div>
        <div className={`flex-1 p-4 ${alto ? 'flex min-h-0 flex-col' : 'scroll-touch'}`}>{children}</div>
      </div>
    </div>
  );
}

/** Pregunta Sí / No con botones grandes (reemplaza la ventana gris del navegador). */
export function ConfirmarModal({
  titulo,
  mensaje,
  textoSi = 'Sí',
  textoNo = 'No, volver',
  peligro = true,
  onSi,
  onNo,
}: {
  titulo: string;
  mensaje?: ReactNode;
  textoSi?: string;
  textoNo?: string;
  peligro?: boolean;
  onSi: () => void;
  onNo: () => void;
}) {
  return (
    <Modal titulo={titulo} onCerrar={onNo} ancho="max-w-lg">
      {mensaje && <div className="mb-5 text-xl text-slate-700">{mensaje}</div>}
      <div className="grid grid-cols-2 gap-3">
        <Boton className="h-20 text-xl" onClick={onNo}>
          {textoNo}
        </Boton>
        <Boton variante={peligro ? 'peligro' : 'primario'} className="h-20 text-xl" onClick={onSi}>
          {textoSi}
        </Boton>
      </div>
    </Modal>
  );
}

/** Teclado numérico táctil grande */
export function NumPad({
  valor,
  onChange,
  onEnter,
  decimales = true,
  maxLen = 12,
  textoEnter = 'Aceptar',
  varianteEnter = 'primario',
  codigo = false,
}: {
  valor: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  decimales?: boolean;
  maxLen?: number;
  textoEnter?: React.ReactNode;
  /** 'neutro' cuando la ventana ya tiene otro botón principal */
  varianteEnter?: 'primario' | 'neutro';
  /** PIN o código: conserva los ceros del comienzo */
  codigo?: boolean;
}) {
  const tecla = (k: string) => {
    if (k === '⌫') return onChange(valor.slice(0, -1));
    if (k === 'C') return onChange('');
    if (k === '.') {
      if (!decimales || valor.includes('.')) return;
      return onChange((valor || '0') + '.');
    }
    if (valor.length >= maxLen) return;
    if (valor.includes('.') && valor.split('.')[1].length >= 3) return;
    onChange(valor === '0' && !codigo ? k : valor + k);
  };
  const teclas = ['7', '8', '9', '4', '5', '6', '1', '2', '3', decimales ? '.' : 'C', '0', '⌫'];
  return (
    <div className="grid grid-cols-3 gap-2">
      {teclas.map((k) => (
        <button key={k} type="button" onClick={() => tecla(k)} className="btn-touch h-[clamp(2.75rem,7.5vh,4rem)] border border-slate-300 bg-white text-2xl text-slate-800 hover:bg-slate-50" aria-label={k === '⌫' ? 'Borrar' : k}>
          {k === '⌫' ? <IconoBorrar className="mx-auto h-7 w-7" /> : k}
        </button>
      ))}
      {onEnter && (
        <button type="button" onClick={onEnter} className={`btn-touch col-span-3 h-[clamp(2.75rem,7.5vh,4rem)] text-xl ${estilos[varianteEnter]}`}>
          {textoEnter}
        </button>
      )}
    </div>
  );
}

// ───── Notificaciones ─────
interface Toast {
  id: number;
  texto: string;
  tipo: 'ok' | 'error' | 'info';
}
export const useToasts = create<{ items: Toast[]; push: (t: Omit<Toast, 'id'>) => void }>((set) => ({
  items: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set((s) => ({ items: [...s.items, { ...t, id }] }));
    setTimeout(() => set((s) => ({ items: s.items.filter((x) => x.id !== id) })), t.tipo === 'error' ? 6000 : 3000);
  },
}));
export const toast = {
  ok: (texto: string) => useToasts.getState().push({ texto, tipo: 'ok' }),
  error: (texto: string) => {
    useToasts.getState().push({ texto, tipo: 'error' });
    // Todo error que ve el cajero queda registrado en el servidor para poder diagnosticarlo
    import('../lib/logs').then((m) => m.reportarError(texto, undefined, 'warn')).catch(() => undefined);
  },
  info: (texto: string) => useToasts.getState().push({ texto, tipo: 'info' }),
};

export function Toasts() {
  const items = useToasts((s) => s.items);
  return (
    <div className="pointer-events-none fixed right-4 top-4 z-[60] flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          className={`rounded-xl px-4 py-3 text-lg font-medium text-white shadow-lg ${
            t.tipo === 'ok' ? 'bg-marca-600' : t.tipo === 'error' ? 'bg-red-600' : 'bg-slate-700'
          }`}
        >
          {t.texto}
        </div>
      ))}
    </div>
  );
}

export function Campo({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-semibold text-slate-600">{etiqueta}</span>
      {children}
    </label>
  );
}

export const inputCls = 'h-12 min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-lg focus:border-marca-600 focus:outline-none focus:ring-2 focus:ring-marca-100';

// ───── Piezas de página ─────

/** Fila de botones: en celular se desliza de lado hasta el borde (dentro de un contenedor con p-4); en computador baja de línea. */
export const filaDeslizable =
  'flex gap-2 md:flex-wrap max-md:-mx-4 max-md:overflow-x-auto max-md:px-4 max-md:[scrollbar-width:none] [&>button]:shrink-0 [&>button]:whitespace-nowrap';

/** Título de la pantalla con sus filtros y botones a la derecha (debajo, en celular). */
export function EncabezadoPagina({ titulo, ayuda, children }: { titulo: ReactNode; ayuda?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[12rem] flex-1">
        <h1 className="text-2xl font-bold text-slate-900">{titulo}</h1>
        {ayuda && <p className="text-sm text-slate-500">{ayuda}</p>}
      </div>
      {children && (
        <div className="flex flex-wrap items-end gap-2 max-sm:w-full max-sm:*:flex-auto [&>label]:max-sm:basis-[45%]">{children}</div>
      )}
    </div>
  );
}

export function Tarjeta({ titulo, className = '', children }: { titulo?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`rounded-xl border bg-white p-4 ${className}`}>
      {titulo && <h2 className="mb-2 text-lg font-bold text-slate-900">{titulo}</h2>}
      {children}
    </section>
  );
}

/** Cifra importante: ventas, tickets, ganancia… */
export function Indicador({ t, v, sub, tono, className = '' }: { t: string; v: string; sub?: string; tono?: 'perdida'; className?: string }) {
  return (
    <div className={`min-w-0 rounded-xl border bg-white p-4 max-sm:p-3 ${className}`}>
      <div className="text-sm text-slate-600">{t}</div>
      <div className={`break-words text-xl font-bold sm:text-2xl xl:text-3xl ${tono === 'perdida' ? 'text-red-700' : 'text-slate-900'}`}>{v}</div>
      {sub && <div className="mt-1 text-sm text-slate-500">{sub}</div>}
    </div>
  );
}

const tonos = {
  neutro: 'bg-slate-100 text-slate-700',
  ok: 'bg-marca-50 text-marca-800',
  alerta: 'bg-amber-100 text-amber-900',
  error: 'bg-red-50 text-red-700',
};

/** Estado corto: «Pagada», «Inactivo», «En línea»… */
export function Etiqueta({ tono = 'neutro', children }: { tono?: keyof typeof tonos; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-sm font-semibold ${tonos[tono]}`}>{children}</span>;
}

/** Mensaje cuando una lista no tiene nada que mostrar. */
export function Vacio({ children }: { children: ReactNode }) {
  return <div className="p-6 text-center text-slate-500">{children}</div>;
}

export interface Columna<T> {
  titulo: ReactNode;
  celda: (fila: T) => ReactNode;
  /** Números y dinero */
  derecha?: boolean;
  className?: string;
}

/** Tabla con desplazamiento horizontal propio: la página nunca se ensancha en el celular. */
export function Tabla<T>({
  columnas,
  filas,
  clave,
  onFila,
  claseFila,
  movil,
  marco = false,
  vacio = 'Sin datos',
}: {
  columnas: Columna<T>[];
  filas: T[];
  clave?: (fila: T, i: number) => string | number;
  onFila?: (fila: T) => void;
  claseFila?: (fila: T) => string;
  /** En celular, cada fila se muestra como tarjeta con este contenido en vez de la tabla */
  movil?: (fila: T) => ReactNode;
  /** Con borde y fondo propios (cuando no va dentro de una Tarjeta) */
  marco?: boolean;
  vacio?: ReactNode;
}) {
  const clase = (c: Columna<T>) => `px-3 py-2.5 ${c.derecha ? 'text-right' : 'text-left'} ${c.className ?? ''}`;
  return (
    <div className={`overflow-x-auto ${marco ? 'rounded-xl border bg-white' : ''}`}>
      {movil && (
        <div className="divide-y md:hidden">
          {filas.map((f, i) => {
            const cls = `block w-full px-4 py-3 text-left ${claseFila?.(f) ?? ''}`;
            const k = clave ? clave(f, i) : i;
            return onFila ? (
              <button key={k} type="button" className={`${cls} active:bg-slate-100`} onClick={() => onFila(f)}>
                {movil(f)}
              </button>
            ) : (
              <div key={k} className={cls}>
                {movil(f)}
              </div>
            );
          })}
        </div>
      )}
      <table className={`w-full ${movil ? 'max-md:hidden' : ''}`}>
        <thead className="text-sm text-slate-500">
          <tr>
            {columnas.map((c, i) => (
              <th key={i} className={`whitespace-nowrap font-semibold ${clase(c)}`}>
                {c.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={clave ? clave(f, i) : i} className={`border-t ${onFila ? 'cursor-pointer hover:bg-slate-50' : ''} ${claseFila?.(f) ?? ''}`} onClick={onFila && (() => onFila(f))}>
              {columnas.map((c, j) => (
                <td key={j} className={clase(c)}>
                  {c.celda(f)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!filas.length && <Vacio>{vacio}</Vacio>}
    </div>
  );
}
