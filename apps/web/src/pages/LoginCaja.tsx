import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { LoginResponse, UsuarioCaja } from '@pos/shared';
import { ApiError, get, post } from '../lib/api';
import { leerConfig } from '../lib/config';
import { useSesion } from '../store/sesion';
import { Boton, botonEncabezado, NumPad } from '../components/ui';
import { IconoAjustes } from '../components/iconos';
import { useParametros } from '../store/parametros';
import { EstadoConexion } from '../components/EstadoConexion';
import { EmblemaMarca, FondoPanal, Reloj } from '../components/MarcaLogin';

const ULTIMO_KEY = 'pos.ultimoCajero';
const ultimoCajero = () => {
  try {
    return localStorage.getItem(ULTIMO_KEY);
  } catch {
    return null;
  }
};

/** Un color fijo por persona, para reconocerse de un vistazo */
const COLORES = [
  'bg-amber-100 text-amber-900',
  'bg-emerald-100 text-emerald-900',
  'bg-sky-100 text-sky-900',
  'bg-rose-100 text-rose-900',
  'bg-violet-100 text-violet-900',
  'bg-orange-100 text-orange-900',
  'bg-teal-100 text-teal-900',
  'bg-indigo-100 text-indigo-900',
];
const colorDe = (id: string) => COLORES[[...id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 0) % COLORES.length];

const LARGO_PIN = 6;
/** Un lector de códigos escribe mucho más rápido que una persona */
const RAFAGA_MS = 35;

function iniciales(nombre: string) {
  return nombre
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
}

/** Inicio de sesión táctil: el cajero toca su nombre y escribe su PIN. Funciona sin internet. */
export default function LoginCaja() {
  const nav = useNavigate();
  const cfg = leerConfig();
  const marca = useParametros((s) => s.p.marca);
  const iniciar = useSesion((s) => s.iniciar);
  const mensaje = useSesion((s) => s.mensaje);
  const [usuarios, setUsuarios] = useState<UsuarioCaja[]>([]);
  const [elegido, setElegido] = useState<UsuarioCaja | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(mensaje);
  const [cargando, setCargando] = useState(false);
  /** Cuenta los intentos fallidos para repetir el temblor de los puntos */
  const [fallos, setFallos] = useState(0);
  /** Error al traer la lista de usuarios (p. ej. el servidor todavía está arrancando); se reintenta solo */
  const [errorCarga, setErrorCarga] = useState<string | null>(null);

  useEffect(() => {
    if (!cfg.cajaId) {
      nav('/config');
      return;
    }
    // Reintenta cada 3 s mientras el servidor no responda (arranque de Windows, corte de red);
    // ya conectado, refresca la lista cada minuto.
    let vivo = true;
    let t: number | undefined;
    const cargar = async () => {
      try {
        const u = await get<UsuarioCaja[]>('/auth/usuarios-caja');
        if (!vivo) return;
        // El último que entró en esta caja, primero
        const ultimo = ultimoCajero();
        setUsuarios([...u].sort((a, b) => Number(b.id === ultimo) - Number(a.id === ultimo)));
        setErrorCarga(null);
        t = window.setTimeout(cargar, 60_000);
      } catch (e: any) {
        if (!vivo) return;
        setErrorCarga(
          e instanceof ApiError && e.sinConexion ? 'Conectando con el servidor de la tienda… (reintentando)' : e.message,
        );
        t = window.setTimeout(cargar, 3_000);
      }
    };
    cargar();
    return () => {
      vivo = false;
      window.clearTimeout(t);
    };
  }, []);

  const entrar = async () => {
    if (!elegido || cargando) return;
    if (pin.length < 4) return setError('El PIN tiene de 4 a 6 números');
    setCargando(true);
    setError(null);
    try {
      const r = await post<LoginResponse>('/auth/login-pin', { usuarioId: elegido.id, pin, cajaId: cfg.cajaId });
      try {
        localStorage.setItem(ULTIMO_KEY, elegido.id);
      } catch {
        /* sin almacenamiento */
      }
      iniciar(r.token, r.usuario);
      nav('/venta');
    } catch (e: any) {
      setError(e.message);
      setPin('');
      setFallos((n) => n + 1);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (pin.length === LARGO_PIN) entrar();
  }, [pin]);

  const escribir = (v: string) => {
    if (!elegido || cargando) return;
    setError(null);
    setPin(v);
  };

  // Teclado físico. Se descarta lo que escribe un lector de códigos: contaría como PIN errado y bloquearía al cajero.
  const refTecla = useRef<(e: KeyboardEvent) => void>(() => undefined);
  const tecleo = useRef({ hora: 0, antes: '', rafaga: false });
  refTecla.current = (e) => {
    if (!elegido || e.ctrlKey || e.altKey || e.metaKey) return;
    const t = tecleo.current;
    const seguida = e.timeStamp - t.hora < RAFAGA_MS;
    t.hora = e.timeStamp;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!seguida) entrar();
    } else if (e.key === 'Backspace') {
      escribir(pin.slice(0, -1));
    } else if (e.key.length === 1) {
      if (seguida) {
        if (!t.rafaga) escribir(t.antes);
        t.rafaga = true;
        return;
      }
      t.rafaga = false;
      t.antes = pin;
      if (/^\d$/.test(e.key) && pin.length < LARGO_PIN) escribir(pin + e.key);
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => refTecla.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <header className="relative flex shrink-0 items-center justify-between gap-3 overflow-hidden bg-marca-800 px-6 py-3 text-white max-md:px-4">
        <FondoPanal />
        <div className="relative flex min-w-0 items-center gap-4">
          <EmblemaMarca className="h-14 max-md:h-10" />
          <div className="min-w-0 leading-tight">
            <div className="text-2xl font-bold max-md:text-base">{marca.nombreComercial}</div>
            <div className="text-white/80">{cfg.cajaNombre ?? 'Caja'}</div>
          </div>
        </div>
        <div className="relative flex shrink-0 items-center gap-3">
          <div className="max-md:hidden">
            <EstadoConexion />
          </div>
          <Boton className={`${botonEncabezado} max-md:hidden`} onClick={() => nav('/admin-login')}>
            Administración
          </Boton>
          <Boton className={botonEncabezado} aria-label="Configurar equipo" onClick={() => nav('/config')}>
            <IconoAjustes className="h-5 w-5" />
          </Boton>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-6 p-6 max-md:flex-col max-md:overflow-y-auto max-md:p-4">
        <div className="scroll-touch flex-1 max-md:flex-none">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-3xl font-bold text-slate-900">¿Quién va a usar la caja?</h1>
              <p className="text-lg text-slate-600">Toque su nombre y escriba su PIN</p>
            </div>
            <Reloj className="text-right max-md:hidden" />
          </div>
          {errorCarga && <div className="mb-4 rounded-xl bg-amber-100 p-4 text-lg font-semibold text-amber-900">{errorCarga}</div>}
          <div className="grid grid-cols-2 gap-4 p-1 lg:grid-cols-3">
            {usuarios.map((u) => (
              <button
                key={u.id}
                disabled={cargando}
                aria-pressed={elegido?.id === u.id}
                onClick={() => {
                  setElegido(u);
                  setPin('');
                  setError(null);
                }}
                className={`btn-touch flex min-h-44 flex-col items-center justify-center gap-2 border px-3 py-4 ${
                  elegido?.id === u.id ? 'border-marca-600 bg-marca-50 ring-2 ring-marca-600' : 'border-slate-300 bg-white hover:bg-slate-50'
                }`}
              >
                {u.foto ? (
                  <img src={u.foto} alt="" className="h-20 w-20 rounded-full object-cover" />
                ) : (
                  <div className={`flex h-20 w-20 items-center justify-center rounded-full text-3xl font-bold ${colorDe(u.id)}`}>{iniciales(u.nombre)}</div>
                )}
                <div className="text-xl leading-tight">{u.nombre}</div>
                <div className="text-sm font-normal text-slate-500">{u.roles.join(', ')}</div>
              </button>
            ))}
          </div>
          {!usuarios.length && !errorCarga && <div className="text-slate-500">Cargando usuarios…</div>}
        </div>

        <div className="w-[360px] shrink-0 self-start rounded-2xl border bg-white p-5 max-md:w-full">
          <div className="text-center">
            <div className="truncate text-xl font-bold text-slate-900">{elegido ? `Hola, ${elegido.nombre}` : 'Primero toque su nombre'}</div>
            <div className="text-slate-600">{elegido ? 'Escriba su PIN' : 'Después escriba su PIN aquí'}</div>
          </div>
          <div key={fallos} role="img" aria-label={`${pin.length} números escritos`} className={`my-4 flex h-10 items-center justify-center gap-4 ${fallos && !pin ? 'temblor' : ''}`}>
            {Array.from({ length: LARGO_PIN }, (_, i) => (
              <span key={i} className={`h-5 w-5 rounded-full border-2 ${i < pin.length ? 'border-acento bg-acento' : 'border-slate-300'}`} />
            ))}
          </div>
          <fieldset disabled={!elegido || cargando}>
            <NumPad codigo valor={pin} onChange={escribir} decimales={false} maxLen={LARGO_PIN} onEnter={entrar} textoEnter={cargando ? 'Entrando…' : 'Entrar'} />
          </fieldset>
          {error && (
            <div role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-center font-semibold text-red-700">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
