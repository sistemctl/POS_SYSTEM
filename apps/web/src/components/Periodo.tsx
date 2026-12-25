import { rangosRapidos } from '../lib/fechas';
import { Campo, filaDeslizable, inputCls } from './ui';

/** Botón de atajo (Hoy, Ayer…) */
export function BotonRapido({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={activo}
      className={`min-h-10 whitespace-nowrap rounded-lg border px-4 max-md:min-h-11 ${activo ? 'border-marca-600 bg-marca-50 font-semibold text-marca-800' : 'border-slate-300 bg-white hover:bg-slate-50'}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Periodo de un informe: atajos y fechas. Consulta al cambiar, sin botón. */
export function Periodo({
  desde,
  hasta,
  onCambio,
  children,
}: {
  desde: string;
  hasta: string;
  onCambio: (desde: string, hasta: string) => void;
  /** Otros filtros (tienda, cajero…) */
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-3 overflow-hidden rounded-xl border bg-white p-3 md:p-4">
      <div className={filaDeslizable}>
        {rangosRapidos().map((a) => (
          <BotonRapido key={a.t} activo={a.desde === desde && a.hasta === hasta} onClick={() => onCambio(a.desde, a.hasta)}>
            {a.t}
          </BotonRapido>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:items-end">
        <Campo etiqueta="Desde">
          <input type="date" className={inputCls} value={desde} onChange={(e) => e.target.value && onCambio(e.target.value, e.target.value > hasta ? e.target.value : hasta)} />
        </Campo>
        <Campo etiqueta="Hasta">
          <input type="date" className={inputCls} value={hasta} onChange={(e) => e.target.value && onCambio(e.target.value < desde ? e.target.value : desde, e.target.value)} />
        </Campo>
        {children}
      </div>
    </div>
  );
}
