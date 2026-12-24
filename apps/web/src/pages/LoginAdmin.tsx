import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { LoginResponse } from '@pos/shared';
import { ApiError, post } from '../lib/api';
import { leerConfig } from '../lib/config';
import { useSesion } from '../store/sesion';
import { Boton, Campo, inputCls } from '../components/ui';
import { IconoAjustes, IconoIzquierda, IconoNoVer, IconoTeclado, IconoVer } from '../components/iconos';
import { EstadoConexion } from '../components/EstadoConexion';
import { EmblemaMarca, FondoPanal } from '../components/MarcaLogin';
import { useParametros } from '../store/parametros';
import { TecladoVirtual } from '../components/TecladoVirtual';

/** En celular no se abre el teclado hasta tocar un campo */
const conRaton = window.matchMedia('(pointer: fine)').matches;
const enlaceCls = 'flex min-h-11 items-center gap-2 whitespace-nowrap rounded-lg px-2 text-slate-600 hover:bg-slate-100';

export default function LoginAdmin() {
  const nav = useNavigate();
  const marca = useParametros((s) => s.p.marca);
  const iniciar = useSesion((s) => s.iniciar);
  const [usuario, setUsuario] = useState('');
  const [password, setPassword] = useState('');
  const [ver, setVer] = useState(false);
  const [campo, setCampo] = useState<'usuario' | 'password'>('usuario');
  const [teclado, setTeclado] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refUsuario = useRef<HTMLInputElement>(null);
  const refPassword = useRef<HTMLInputElement>(null);

  const entrar = async () => {
    if (cargando) return;
    if (!usuario.trim()) {
      setError('Escriba su usuario');
      return refUsuario.current?.focus();
    }
    if (!password) {
      setError('Escriba su contraseña');
      return refPassword.current?.focus();
    }
    setError(null);
    setCargando(true);
    try {
      const r = await post<LoginResponse>('/auth/login', { usuario: usuario.trim(), password });
      iniciar(r.token, r.usuario);
      nav('/admin');
    } catch (e: any) {
      setError(e instanceof ApiError && e.sinConexion ? `${e.message} (${leerConfig().servidor})` : e.message);
      setCargando(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="scroll-touch flex min-h-0 flex-1 flex-col bg-white lg:flex-row">
        <div className="relative flex shrink-0 flex-col items-center justify-center gap-4 overflow-hidden bg-marca-800 px-6 pb-14 pt-10 text-center text-white lg:w-[45%] lg:py-10">
          <FondoPanal />
          <EmblemaMarca className="relative h-20 lg:h-32" />
          <h1 className="relative max-w-md text-balance text-2xl font-bold lg:text-4xl">{marca.nombreComercial}</h1>
          <div className="relative h-1 w-16 rounded-full bg-acento" />
        </div>

        <div className="relative -mt-6 flex flex-1 flex-col items-center rounded-t-3xl bg-white px-6 py-8 lg:mt-0 lg:rounded-none lg:py-3">
          <form
            className="w-full max-w-sm space-y-4 lg:mt-auto"
            onSubmit={(e) => {
              e.preventDefault();
              entrar();
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-2xl font-bold text-slate-900">Bienvenido</h2>
                {!teclado && <p className="text-slate-600">Entre a la administración</p>}
              </div>
              <div className="text-slate-600">
                <EstadoConexion />
              </div>
            </div>
            <Campo etiqueta="Usuario">
              <input
                ref={refUsuario}
                className={inputCls}
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
                onFocus={() => setCampo('usuario')}
                autoFocus={conRaton}
              />
            </Campo>
            <div className="relative">
              <Campo etiqueta="Contraseña">
                <input
                  ref={refPassword}
                  className={`${inputCls} pr-14`}
                  name="password"
                  type={ver ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onFocus={() => setCampo('password')}
                />
              </Campo>
              <button
                type="button"
                className="absolute bottom-0 right-0 flex h-12 w-12 items-center justify-center text-slate-500"
                aria-label={ver ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                aria-pressed={ver}
                onClick={() => setVer(!ver)}
              >
                {ver ? <IconoNoVer className="h-5 w-5" /> : <IconoVer className="h-5 w-5" />}
              </button>
            </div>
            {error && (
              <div role="alert" className="break-words rounded-lg bg-red-50 p-3 font-semibold text-red-700">
                {error}
              </div>
            )}
            <Boton type="submit" variante="primario" className="w-full text-lg" disabled={cargando}>
              {cargando ? 'Entrando…' : 'Entrar'}
            </Boton>
          </form>

          <div className={`flex w-full max-w-md flex-wrap items-center justify-center gap-x-2 text-sm lg:mb-auto ${teclado ? 'mt-1' : 'mt-6'}`}>
            {leerConfig().cajaId && (
              <button type="button" className={enlaceCls} onClick={() => nav('/login')}>
                <IconoIzquierda /> Volver a caja
              </button>
            )}
            <button type="button" className={`${enlaceCls} max-lg:hidden`} aria-pressed={teclado} onClick={() => setTeclado(!teclado)}>
              <IconoTeclado /> {teclado ? 'Ocultar teclado' : 'Teclado en pantalla'}
            </button>
            <button type="button" className={enlaceCls} onClick={() => nav('/config')}>
              <IconoAjustes /> Configurar equipo
            </button>
          </div>
        </div>
      </div>
      {teclado && (
        <div className="hidden shrink-0 justify-center border-t bg-slate-100 p-3 lg:flex">
          <div className="w-full max-w-4xl">
            <TecladoVirtual
              valor={campo === 'usuario' ? usuario : password}
              onChange={campo === 'usuario' ? setUsuario : setPassword}
              onEnter={() => (campo === 'usuario' ? refPassword.current?.focus() : entrar())}
            />
          </div>
        </div>
      )}
    </div>
  );
}
