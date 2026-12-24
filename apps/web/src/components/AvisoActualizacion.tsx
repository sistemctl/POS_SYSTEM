import { useEffect, useState } from 'react';
import { hayTrabajoAbierto, iniciarAutoActualizacion, recargarAhora, useActualizacion } from '../lib/actualizacion';

/** Aviso de versión nueva; la recarga automática la decide lib/actualizacion */
export function AvisoActualizacion() {
  const disponible = useActualizacion((s) => s.disponible);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => iniciarAutoActualizacion(), []);
  useEffect(() => {
    if (!disponible) return;
    const t = window.setInterval(() => setOcupado(hayTrabajoAbierto()), 2_000);
    return () => window.clearInterval(t);
  }, [disponible]);
  if (!disponible) return null;
  return (
    <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-2xl bg-slate-900 px-5 py-3 text-white shadow-2xl">
      <div>
        <div className="font-bold">Hay una versión nueva del sistema</div>
        <div className="text-sm text-slate-300">
          {ocupado ? 'Se actualizará sola cuando termine lo que está haciendo.' : 'Se actualizará sola en un momento si no usa la pantalla.'}
        </div>
      </div>
      <button className="btn-touch rounded-xl bg-marca-600 px-4 py-2 font-bold hover:bg-marca-700" onClick={recargarAhora}>
        Actualizar ahora
      </button>
    </div>
  );
}
