import { useState } from 'react';
import { post } from '../lib/api';
import { useParametros } from '../store/parametros';
import { useSesion, type Turno } from '../store/sesion';
import { Boton, NumPad, toast } from '../components/ui';
import { EmblemaMarca, FondoPanal, Reloj } from '../components/MarcaLogin';
import { dinero, leerConfig } from '../lib/config';

export default function AbrirTurno() {
  const usuario = useSesion((s) => s.usuario);
  const setTurno = useSesion((s) => s.setTurno);
  const cerrarSesion = useSesion((s) => s.cerrarSesion);
  const [monto, setMonto] = useState('');
  const decimales = useParametros((s) => s.p.regional.decimales);

  const [abriendo, setAbriendo] = useState(false);
  const abrir = async (valor = monto) => {
    if (abriendo) return;
    setAbriendo(true);
    try {
      const t = await post<Turno>('/turnos/abrir', { montoInicial: valor || '0' });
      setTurno(t);
      toast.ok('Turno abierto');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setAbriendo(false);
    }
  };

  return (
    <div className="flex h-full overflow-auto p-4">
      <div className="m-auto w-full max-w-[860px] overflow-hidden rounded-2xl border bg-white">
        <div className="relative flex items-center gap-4 overflow-hidden bg-marca-800 px-6 py-4 text-white">
          <FondoPanal />
          <EmblemaMarca className="relative h-14" />
          <div className="relative min-w-0">
            <h1 className="text-2xl font-bold">Hola, {usuario?.nombre}</h1>
            <div className="text-white/80">Abrir turno · {leerConfig().cajaNombre ?? 'Caja'}</div>
          </div>
        </div>
        <div className="grid gap-6 p-6 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <Reloj />
            <p className="text-lg text-slate-600">
              Cuente el dinero con el que empieza la caja (<b>base de caja</b>), escríbalo y toque <b>Abrir turno</b>.
            </p>
            <div className="rounded-xl border-2 border-acento p-3 text-right text-4xl font-bold">{dinero(monto || 0)}</div>
            <Boton className="w-full" disabled={abriendo} onClick={() => abrir('0')}>
              Empezar sin base ({dinero(0)})
            </Boton>
            <Boton className="w-full" onClick={() => cerrarSesion()}>
              Cerrar sesión
            </Boton>
          </div>
          <NumPad valor={monto} onChange={setMonto} decimales={decimales > 0} onEnter={() => abrir()} textoEnter={abriendo ? 'Abriendo…' : 'Abrir turno'} />
        </div>
      </div>
    </div>
  );
}
