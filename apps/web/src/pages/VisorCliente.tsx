import { useEffect, useState } from 'react';
import { urlMedia } from '../lib/api';
import { dinero } from '../lib/config';
import { useParametros } from '../store/parametros';

interface EstadoVisor {
  lineas: { nombre: string; cantidad: string; total: string }[];
  total: string;
  ahorro: string;
  moneda: string;
  vuelto: string | null;
}

declare global {
  interface Window {
    visor?: { onUpdate(cb: (e: EstadoVisor) => void): void };
  }
}

/** Pantalla para el segundo monitor (visor de cliente). Electron la abre en una segunda ventana. */
export default function VisorCliente() {
  const [e, setE] = useState<EstadoVisor | null>(null);
  useEffect(() => {
    window.visor?.onUpdate(setE);
  }, []);
  const marca = useParametros((s) => s.p.marca);
  const m = e?.moneda ?? '$';
  const cambio = !!e?.vuelto && !e.lineas.length;
  return (
    <div className="flex h-full flex-col bg-white text-slate-900">
      <div className="flex items-center gap-4 border-b px-10 py-5">
        {marca.logoId && <img src={urlMedia(marca.logoId)!} alt="" className="h-16 max-w-[220px] object-contain" />}
        <div className="text-3xl font-bold">{marca.nombreComercial}</div>
      </div>
      <div className="flex-1 overflow-hidden px-10 py-4">
        {e?.lineas.length ? (
          e.lineas.slice(-12).map((l, i) => (
            <div key={i} className="flex justify-between gap-6 border-b py-2.5 text-2xl">
              <span className="min-w-0 truncate">
                <span className="text-slate-500">{l.cantidad} ×</span> {l.nombre}
              </span>
              <span className="shrink-0 font-semibold">{dinero(l.total, m)}</span>
            </div>
          ))
        ) : (
          <div className="flex h-full items-center justify-center text-5xl font-bold text-slate-700">{cambio ? '¡Gracias por su compra!' : '¡Bienvenido!'}</div>
        )}
      </div>
      <div className="bg-marca-50 px-10 py-6">
        {e && Number(e.ahorro) > 0 && <div className="text-right text-2xl font-semibold text-marca-800">Usted ahorra {dinero(e.ahorro, m)}</div>}
        <div className="flex items-baseline justify-between">
          <span className="text-4xl font-bold">{cambio ? 'Su cambio' : 'Total'}</span>
          <span className="text-8xl font-extrabold tracking-tight">{dinero(cambio ? e!.vuelto! : (e?.total ?? 0), m)}</span>
        </div>
      </div>
    </div>
  );
}
