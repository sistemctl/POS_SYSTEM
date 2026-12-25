import type { ProductoCaja } from '@pos/shared';
import { dinero } from '../lib/config';
import { Modal } from '../components/ui';

/** El producto se vende de las dos formas: se pregunta una vez, con el precio de cada una. */
export function UnidadOCajaModal({ producto, onElegir, onCerrar }: { producto: ProductoCaja; onElegir: (porCaja: boolean) => void; onCerrar: () => void }) {
  const opcion = 'btn-touch flex h-36 flex-col items-center justify-center gap-1 border-2 border-slate-300 bg-white hover:border-marca-600 hover:bg-marca-50';
  return (
    <Modal titulo={producto.nombre} onCerrar={onCerrar} ancho="max-w-2xl">
      <div className="mb-3 text-lg text-slate-700">¿Qué lleva el cliente?</div>
      <div className="grid grid-cols-2 gap-4">
        <button type="button" className={opcion} onClick={() => onElegir(false)}>
          <span className="text-2xl font-bold text-slate-900">Unidad</span>
          <span className="text-xl text-slate-700">{dinero(producto.precio)}</span>
        </button>
        <button type="button" className={opcion} onClick={() => onElegir(true)}>
          <span className="text-2xl font-bold text-slate-900">Caja</span>
          <span className="text-xl text-slate-700">{dinero(producto.precioCaja!)}</span>
          <span className="text-base text-slate-500">trae {producto.unidadesPorCaja}</span>
        </button>
      </div>
    </Modal>
  );
}
