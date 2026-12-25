import { PERMISOS } from '@pos/shared';
import { useEffect, useState } from 'react';
import { get } from '../lib/api';
import { dinero } from '../lib/config';
import { diaIso, diaRelativo } from '../lib/fechas';
import { parametros } from '../store/parametros';
import { useSesion } from '../store/sesion';
import { Boton, Modal, toast } from '../components/ui';
import { BotonRapido } from '../components/Periodo';
import { nombreMetodo } from '../pos/metodos';

async function armar(dia: string, central: boolean): Promise<string> {
  const { puede } = useSesion.getState();
  const q = `desde=${dia}&hasta=${dia}`;
  const [r, m, turnos, gastos] = await Promise.all([
    get(`/reportes/resumen?${q}`),
    get(`/reportes/margen?${q}`),
    puede(PERMISOS.TURNO_VER_TODOS) ? get<any[]>(`/turnos?desde=${new Date(`${dia}T00:00:00`).toISOString()}&hasta=${new Date(`${dia}T23:59:59.999`).toISOString()}`) : [],
    central ? get<any[]>(`/gastos?${q}`) : [],
  ]);
  const suma = (l: any[], k: string) => l.reduce((s, x) => s + Number(x[k]), 0);
  const total = suma(r.diario, 'total');
  const recibos = suma(r.diario, 'tickets');
  const sinCosto = suma(m.productos, 'ventaSinCosto');
  const gasto = suma(gastos, 'monto');
  const fecha = new Date(`${dia}T00:00:00`).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  return [
    `*${parametros().marca.nombreComercial}*`,
    `Resumen del ${fecha}`,
    '',
    `Ventas: *${dinero(total)}* (${recibos} ${recibos === 1 ? 'recibo' : 'recibos'})`,
    ...r.metodos.map((x: any) => `  ${nombreMetodo(x.metodo)}: ${dinero(x.total)}`),
    `Ganancia: *${dinero(suma(m.productos, 'ganancia'))}*${sinCosto > 0 ? ` (sin contar ${dinero(sinCosto)} vendidos sin costo)` : ''}`,
    ...(gasto > 0 ? [`Gastos: ${dinero(gasto)}`] : []),
    ...(turnos.length ? ['', 'Cajas:'] : []),
    ...turnos.map((t) => {
      const d = Number(t.diferencia);
      return `  ${t.caja ?? 'Caja'} (${t.cajero ?? '—'}): ${t.estado === 'ABIERTO' ? 'abierta' : d === 0 ? 'cuadrada' : `${d > 0 ? 'sobraron' : 'faltaron'} ${dinero(Math.abs(d))}`}`;
    }),
    ...(r.productos.length ? ['', 'Lo más vendido:', ...r.productos.slice(0, 3).map((p: any) => `  ${p.producto.trim()}: ${dinero(p.total)}`)] : []),
  ].join('\n');
}

/** Texto del día listo para enviar por WhatsApp. No se envía nada hasta que la persona elige a quién. */
export default function ResumenDia({ central, onCerrar }: { central: boolean; onCerrar: () => void }) {
  const [ayer, setAyer] = useState(false);
  const [texto, setTexto] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setTexto(null);
    armar(diaIso(ayer ? diaRelativo(-1) : new Date()), central)
      .then((t) => vivo && setTexto(t))
      .catch((e) => toast.error(e.message));
    return () => {
      vivo = false;
    };
  }, [ayer]);
  return (
    <Modal titulo="Resumen del día" onCerrar={onCerrar}>
      <div className="mb-3 flex gap-2">
        <BotonRapido activo={!ayer} onClick={() => setAyer(false)}>
          Hoy
        </BotonRapido>
        <BotonRapido activo={ayer} onClick={() => setAyer(true)}>
          Ayer
        </BotonRapido>
      </div>
      <pre className="select-text whitespace-pre-wrap break-words rounded-xl bg-slate-100 p-4 font-sans text-slate-900">{texto?.replaceAll('*', '') ?? 'Consultando…'}</pre>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Boton
          disabled={!texto}
          onClick={() =>
            navigator.clipboard
              .writeText(texto!)
              .then(() => toast.ok('Copiado'))
              .catch(() => toast.error('No se pudo copiar'))
          }
        >
          Copiar
        </Boton>
        <Boton variante="primario" disabled={!texto} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(texto!)}`, '_blank', 'noopener')}>
          WhatsApp
        </Boton>
      </div>
    </Modal>
  );
}
