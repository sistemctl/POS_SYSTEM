import { useEffect, useState } from 'react';
import type { EstadoSincronizacion } from '@pos/shared';
import { ApiError, get, post } from '../lib/api';
import { toast } from './ui';

/**
 * Indicador de conexión:
 *  - Servidor de tienda (LAN): si cae, la caja no puede vender.
 *  - Central (internet): si cae, la tienda sigue vendiendo y las ventas quedan pendientes de subir.
 */
export function EstadoConexion() {
  const [servidor, setServidor] = useState(true);
  const [sync, setSync] = useState<EstadoSincronizacion | null>(null);

  useEffect(() => {
    let vivo = true;
    let t: number | undefined;
    const revisar = async () => {
      let hayServidor = true;
      try {
        const s = await get<EstadoSincronizacion>('/sync/estado');
        if (!vivo) return;
        setSync(s);
      } catch (e) {
        // Solo es "sin servidor" si no hubo respuesta; un 401/403 significa que el servidor sí responde
        hayServidor = !(e instanceof ApiError && e.sinConexion);
      }
      if (!vivo) return;
      setServidor(hayServidor);
      // Sin servidor se reintenta seguido para reconectar apenas vuelva
      t = window.setTimeout(revisar, hayServidor ? 15_000 : 3_000);
    };
    revisar();
    return () => {
      vivo = false;
      window.clearTimeout(t);
    };
  }, []);

  const forzar = async () => {
    try {
      const r = await post<{ ok: boolean; estado: EstadoSincronizacion }>('/sync/forzar');
      setSync(r.estado);
      r.ok ? toast.ok('Sincronizado con el central') : toast.error('Sin conexión con el central');
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  if (!servidor) {
    return <span className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-bold text-white">Sin servidor de tienda</span>;
  }
  // Todo bien: discreto, con el color de texto de donde esté. Solo resalta cuando hay un problema.
  const enLinea = (
    <>
      <span className="h-2 w-2 rounded-full bg-emerald-400" /> En línea
    </>
  );
  if (!sync || sync.modo === 'central') {
    return <span className="flex items-center gap-2 px-2 text-sm font-medium">{enLinea}</span>;
  }
  return (
    <button
      onClick={forzar}
      className={`flex min-h-11 items-center gap-2 rounded-md px-2 text-sm font-medium ${sync.online ? '' : 'bg-amber-400 px-3 font-bold text-amber-950'}`}
    >
      {sync.online ? enLinea : 'Sin internet (vendiendo local)'}
      {sync.ventasPendientes > 0 && ` · ${sync.ventasPendientes} por subir`}
    </button>
  );
}
