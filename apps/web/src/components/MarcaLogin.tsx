import { useEffect, useId, useState } from 'react';
import { urlMedia } from '../lib/api';
import { useParametros } from '../store/parametros';

const HEXAGONO = 'M14 1 26 8v14l-12 7L2 22V8Z';

/** Panal tenue para fondos de color. El contenedor debe ser «relative overflow-hidden». */
export function FondoPanal() {
  const id = useId();
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full text-acento opacity-20">
      <defs>
        <pattern id={id} width="56" height="97" patternUnits="userSpaceOnUse">
          <path d="M28 65 0 49V17L28 1l28 16v32ZM28 65v32M0 49v0M56 49v0" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

/** Logo de la tienda; si no se ha cargado uno, tres celdas de panal color miel */
export function EmblemaMarca({ className = 'h-20' }: { className?: string }) {
  const marca = useParametros((s) => s.p.marca);
  if (marca.logoId) return <img src={urlMedia(marca.logoId)!} alt="" className={`${className} max-w-[220px] rounded-xl bg-white object-contain p-2`} />;
  return (
    <svg viewBox="0 0 56 54" aria-hidden="true" className={`${className} shrink-0 text-acento`}>
      <path d={HEXAGONO} transform="translate(14 0)" fill="currentColor" />
      <path d={HEXAGONO} transform="translate(0.5 22.5)" fill="currentColor" opacity=".75" />
      <path d={HEXAGONO} transform="translate(27.5 22.5)" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** Hora y fecha del equipo */
export function Reloj({ className = '' }: { className?: string }) {
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setAhora(new Date()), 5_000);
    return () => window.clearInterval(t);
  }, []);
  const fecha = ahora.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div className={className}>
      <div className="text-4xl font-bold text-slate-900">{ahora.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true })}</div>
      <div className="text-lg text-slate-600">{fecha.charAt(0).toUpperCase() + fecha.slice(1)}</div>
    </div>
  );
}
