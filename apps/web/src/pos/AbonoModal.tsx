import { newId, type MetodoPago } from '@pos/shared';
import { useEffect, useRef, useState } from 'react';
import { get, post } from '../lib/api';
import { dinero } from '../lib/config';
import { abrirCajon, errorHardware } from '../lib/hardware';
import { useParametros } from '../store/parametros';
import { useSesion } from '../store/sesion';
import { Boton, elegidoCls, Modal, NumPad, toast } from '../components/ui';
import { conAutorizacion } from '../components/Autorizacion';
import { ElegirCliente, type ClienteFiado } from './ElegirCliente';
import { METODOS_PAGO } from './metodos';

/** Recibir un pago de un cliente que debe. El efectivo entra al turno y se cuenta en el cierre. */
export function AbonoModal({ onCerrar }: { onCerrar: () => void }) {
  const caja = useParametros((s) => s.p.caja);
  const dec = useParametros((s) => s.p.regional.decimales);
  const turno = useSesion((s) => s.turno);
  const metodos = METODOS_PAGO.filter((m) => m.id !== 'FIADO' && caja.formasPago.includes(m.id));
  const [cliente, setCliente] = useState<ClienteFiado | null>(null);
  const [recientes, setRecientes] = useState<any[]>([]);
  const [metodo, setMetodo] = useState<MetodoPago>(metodos[0]?.id ?? 'EFECTIVO');
  const [monto, setMonto] = useState('');
  const [guardando, setGuardando] = useState(false);
  // El mismo número en cada reintento: si la respuesta se perdió, el abono no se repite
  const id = useRef(newId());

  const abrir = async (c: { id: string }) => {
    try {
      const d = await get(`/fiados/${c.id}`);
      setCliente(d);
      setRecientes(d.movimientos.filter((m: any) => m.tipo === 'ABONO' && !m.anulado && m.turnoId === turno?.id));
    } catch (e: any) {
      toast.error(e.message);
    }
  };
  useEffect(() => {
    id.current = newId();
  }, [cliente?.id, metodo, monto]);

  if (!cliente)
    return (
      <Modal titulo="Recibir abono de un fiado" onCerrar={onCerrar} ancho="max-w-4xl">
        <ElegirCliente soloConDeuda onElegir={abrir} />
      </Modal>
    );

  const registrar = async () => {
    if (!(Number(monto) > 0) || guardando) return;
    setGuardando(true);
    try {
      const r = await post(`/fiados/${cliente.id}/abonos`, { id: id.current, metodo, monto });
      toast.ok(r.saldo > 0 ? `Abono registrado. ${cliente.nombre} queda debiendo ${dinero(r.saldo)}` : `Abono registrado. ${cliente.nombre} quedó al día`);
      onCerrar();
      if (metodo === 'EFECTIVO') await abrirCajon().catch((e) => toast.error(`El abono quedó registrado, pero no se pudo abrir el cajón: ${errorHardware(e)}`));
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };
  const anular = async (a: any) => {
    if (!confirm(`¿Anular el abono de ${dinero(a.monto)}?`)) return;
    try {
      const r = await conAutorizacion((ids) => post(`/fiados/abonos/${a.id}/anular`, { autorizacionIds: ids }));
      if (!r) return;
      toast.ok('Abono anulado');
      await abrir(cliente);
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <Modal titulo={`Abono de ${cliente.nombre}`} onCerrar={onCerrar} ancho="max-w-4xl">
      <div className="grid grid-cols-[1fr_320px] gap-5">
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-100 p-4">
            <div className="text-slate-600">Debe</div>
            <div className="text-4xl font-bold">{dinero(cliente.saldo)}</div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {metodos.map((m) => (
              <Boton key={m.id} icono={m.icono} aria-pressed={metodo === m.id} className={metodo === m.id ? elegidoCls : ''} onClick={() => setMetodo(m.id)}>
                {m.nombre}
              </Boton>
            ))}
          </div>
          <Boton className="w-full" disabled={cliente.saldo <= 0} onClick={() => setMonto(String(cliente.saldo))}>
            Paga todo
          </Boton>
          {recientes.length > 0 && (
            <div className="rounded-xl border">
              {recientes.map((a) => (
                <div key={a.id} className="flex items-center justify-between border-b px-4 py-2 last:border-0">
                  <span>
                    Abono de hoy: <b>{dinero(a.monto)}</b>
                  </span>
                  <Boton className="h-11 min-h-0" onClick={() => anular(a)}>
                    Anular
                  </Boton>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-300 p-3 text-right text-3xl font-bold">{dinero(monto || 0)}</div>
          <NumPad valor={monto} onChange={setMonto} decimales={dec > 0} varianteEnter="neutro" onEnter={registrar} />
          <Boton variante="primario" className="h-16 w-full text-xl" disabled={!(Number(monto) > 0) || guardando} onClick={registrar}>
            {guardando ? 'Registrando…' : 'Registrar abono'}
          </Boton>
        </div>
      </div>
    </Modal>
  );
}
