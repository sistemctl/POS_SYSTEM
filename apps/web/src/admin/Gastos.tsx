import { useEffect, useRef, useState } from 'react';
import { del, get, post, put } from '../lib/api';
import { dinero } from '../lib/config';
import { diaIso, rangosRapidos } from '../lib/fechas';
import { Boton, Campo, EncabezadoPagina, Indicador, inputCls, Modal, toast } from '../components/ui';
import { IconoMas } from '../components/iconos';
import { Periodo } from '../components/Periodo';

interface Gasto {
  id: string;
  fecha: string;
  categoria: string;
  descripcion: string | null;
  monto: number;
}
const CATEGORIAS = ['Arriendo', 'Luz', 'Agua', 'Internet y teléfono', 'Sueldos', 'Transporte', 'Bolsas y aseo', 'Impuestos', 'Arreglos', 'Otro'];

/** Gastos que no son mercancía, y lo que de verdad queda después de pagarlos */
export default function Gastos() {
  const [rango, setRango] = useState(() => {
    const { desde, hasta } = rangosRapidos()[3];
    return { desde, hasta };
  });
  const [gastos, setGastos] = useState<Gasto[] | null>(null);
  const [ganancia, setGanancia] = useState<{ total: number; sinCosto: number } | null>(null);
  const [ed, setEd] = useState<{ id?: string; fecha: string; categoria: string; descripcion: string; monto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const consulta = useRef(0);
  const cargar = async () => {
    const n = ++consulta.current;
    const q = `desde=${rango.desde}&hasta=${rango.hasta}`;
    try {
      const [g, m] = await Promise.all([get<Gasto[]>(`/gastos?${q}`), get(`/reportes/margen?${q}`)]);
      if (n !== consulta.current) return;
      setGastos(g);
      setGanancia({ total: m.productos.reduce((s: number, p: any) => s + p.ganancia, 0), sinCosto: m.productos.reduce((s: number, p: any) => s + p.ventaSinCosto, 0) });
    } catch (e: any) {
      toast.error(e.message);
    }
  };
  useEffect(() => {
    setGastos(null);
    setGanancia(null);
    cargar();
  }, [rango]);

  const total = gastos?.reduce((s, g) => s + g.monto, 0) ?? 0;
  const real = (ganancia?.total ?? 0) - total;
  const guardar = async () => {
    if (!ed) return;
    if (!(Number(ed.monto) > 0)) return toast.error('Escriba cuánto pagó');
    setGuardando(true);
    try {
      const { id, ...cuerpo } = ed;
      id ? await put(`/gastos/${id}`, cuerpo) : await post('/gastos', cuerpo);
      toast.ok('Gasto guardado');
      setEd(null);
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGuardando(false);
    }
  };
  const eliminar = async () => {
    if (!confirm('¿Eliminar este gasto?')) return;
    try {
      await del(`/gastos/${ed!.id}`);
      setEd(null);
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Gastos" ayuda="Lo que se paga aparte de la mercancía">
        <Boton variante="primario" icono={IconoMas} onClick={() => setEd({ fecha: diaIso(new Date()), categoria: CATEGORIAS[0], descripcion: '', monto: '' })}>
          Anotar gasto
        </Boton>
      </EncabezadoPagina>
      <Periodo desde={rango.desde} hasta={rango.hasta} onCambio={(desde, hasta) => setRango({ desde, hasta })} />
      {!gastos || !ganancia ? (
        <p role="status" className="text-slate-500">
          Consultando…
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Indicador t="Ganancia de la mercancía" v={dinero(ganancia.total)} tono={ganancia.total < 0 ? 'perdida' : undefined} />
            <Indicador t="Gastos" v={dinero(total)} />
            <Indicador className="max-lg:col-span-2" t="Ganancia real" v={dinero(real)} sub="Ganancia de la mercancía menos gastos" tono={real < 0 ? 'perdida' : undefined} />
          </div>
          {ganancia.sinCosto > 0 && <p className="text-sm text-slate-600">No cuenta {dinero(ganancia.sinCosto)} vendidos sin costo registrado. Corríjalos en «Corregir costos».</p>}
          <div className="overflow-hidden rounded-xl border bg-white">
            {!gastos.length && <p className="p-6 text-center text-slate-500">No hay gastos anotados en estas fechas.</p>}
            {gastos.map((g) => (
              <button key={g.id} type="button" onClick={() => setEd({ ...g, descripcion: g.descripcion ?? '', monto: String(g.monto) })} className="flex w-full items-center gap-4 border-t px-4 py-3 text-left first:border-t-0 hover:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-slate-900">{g.categoria}</span>
                  <span className="break-words text-sm text-slate-600">
                    {new Date(`${g.fecha}T00:00:00`).toLocaleDateString('es')}
                    {g.descripcion && ` · ${g.descripcion}`}
                  </span>
                </span>
                <b className="shrink-0 text-lg text-slate-900">{dinero(g.monto)}</b>
              </button>
            ))}
          </div>
          <p className="text-sm text-slate-500">No anote aquí la compra de mercancía: su costo ya se descuenta al venderla.</p>
        </>
      )}
      {ed && (
        <Modal titulo={ed.id ? 'Cambiar gasto' : 'Anotar gasto'} onCerrar={() => setEd(null)}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="¿Qué pagó?">
              <select className={inputCls} value={ed.categoria} onChange={(e) => setEd({ ...ed, categoria: e.target.value })}>
                {[...new Set([...CATEGORIAS, ed.categoria])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="¿Cuánto?">
              <input className={inputCls} inputMode="decimal" autoFocus value={ed.monto} onChange={(e) => setEd({ ...ed, monto: e.target.value.replace(',', '.').replace(/[^0-9.]/g, '') })} />
            </Campo>
            <Campo etiqueta="Fecha">
              <input type="date" className={inputCls} value={ed.fecha} onChange={(e) => e.target.value && setEd({ ...ed, fecha: e.target.value })} />
            </Campo>
            <Campo etiqueta="Nota (opcional)">
              <input className={inputCls} maxLength={200} value={ed.descripcion} onChange={(e) => setEd({ ...ed, descripcion: e.target.value })} />
            </Campo>
          </div>
          {Number(ed.monto) > 0 && <p className="mt-3 text-slate-600">Se anotará {dinero(ed.monto)}</p>}
          <div className="mt-5 flex justify-between gap-3">
            {ed.id ? (
              <Boton variante="peligro" onClick={eliminar}>
                Eliminar
              </Boton>
            ) : (
              <span />
            )}
            <Boton variante="primario" className="min-w-36" disabled={guardando} onClick={guardar}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </Boton>
          </div>
        </Modal>
      )}
    </div>
  );
}
