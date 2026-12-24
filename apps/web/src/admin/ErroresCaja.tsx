import { useEffect, useState } from 'react';
import { get } from '../lib/api';
import { Boton, EncabezadoPagina, Etiqueta, toast } from '../components/ui';
import { useModoServidor } from './AdminLayout';

interface Log {
  id: string;
  nivel: string;
  mensaje: string;
  detalle: string | null;
  pantalla: string | null;
  version: string | null;
  cajaId: string | null;
  equipo: string | null;
  creadoEn: string;
}

/** Errores que reportaron las cajas de esta tienda (sirve para diagnosticar problemas a distancia) */
export default function ErroresCaja() {
  const modo = useModoServidor();
  const [logs, setLogs] = useState<Log[]>([]);
  const [cajas, setCajas] = useState<Record<string, string>>({});
  const [abierto, setAbierto] = useState<string | null>(null);

  const cargar = () => get<Log[]>('/logs/cliente?limite=300').then(setLogs).catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
    get('/cajas')
      .then((c: any[]) => setCajas(Object.fromEntries(c.map((x) => [x.id, x.nombre]))))
      .catch(() => undefined);
  }, []);

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Errores de caja">
        <Boton onClick={cargar}>Actualizar</Boton>
      </EncabezadoPagina>
      {modo === 'central' && (
        <div className="rounded-xl bg-sky-50 p-3 text-sky-800">
          Cada tienda guarda los errores de sus cajas. Para verlos, conecte la administración al servidor de esa tienda. El panel «Estado de las tiendas»
          muestra cuántos hubo en las últimas 24 h.
        </div>
      )}
      <div className="overflow-hidden rounded-xl border bg-white">
        {logs.map((l) => (
          <div key={l.id} className="border-b">
            <button className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-slate-50" onClick={() => setAbierto(abierto === l.id ? null : l.id)}>
              <Etiqueta tono={l.nivel === 'error' ? 'error' : 'alerta'}>{l.nivel === 'error' ? 'Error' : 'Aviso'}</Etiqueta>
              <span className="text-sm sm:w-40 text-slate-500">{new Date(l.creadoEn).toLocaleString('es')}</span>
              <span className="truncate sm:w-28 text-sm">{(l.cajaId && cajas[l.cajaId]) || l.equipo || '—'}</span>
              <span className="min-w-0 flex-1 truncate max-sm:basis-full max-sm:whitespace-normal">{l.mensaje}</span>
            </button>
            {abierto === l.id && (
              <pre className="whitespace-pre-wrap break-words bg-slate-50 px-4 py-3 text-xs">
                {`Pantalla: ${l.pantalla ?? '—'}   Versión: ${l.version ?? '—'}   Equipo: ${l.equipo ?? '—'}\n\n${l.mensaje}\n\n${l.detalle ?? ''}`}
              </pre>
            )}
          </div>
        ))}
        {!logs.length && <div className="p-6 text-center text-slate-500">Sin errores registrados.</div>}
      </div>
    </div>
  );
}
