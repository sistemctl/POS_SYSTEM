import { useSearchParams } from 'react-router-dom';
import { BotonRapido } from '../components/Periodo';
import ErroresCaja from './ErroresCaja';
import { Monitoreo } from './Supervision';

/** Conexión de las tiendas y errores de las cajas, en un solo lugar */
export default function EstadoErrores() {
  const [q, setQ] = useSearchParams();
  const errores = q.get('ver') === 'errores';
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <BotonRapido activo={!errores} onClick={() => setQ({})}>
          Tiendas
        </BotonRapido>
        <BotonRapido activo={errores} onClick={() => setQ({ ver: 'errores' })}>
          Errores de caja
        </BotonRapido>
      </div>
      {errores ? <ErroresCaja /> : <Monitoreo />}
    </div>
  );
}
