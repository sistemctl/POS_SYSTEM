import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PERMISOS } from '@pos/shared';
import { get, put } from '../lib/api';
import { dinero } from '../lib/config';
import { useParametros } from '../store/parametros';
import { usePermiso } from '../store/sesion';
import { useModoServidor } from './AdminLayout';
import { Boton, Campo, EncabezadoPagina, Etiqueta, Indicador, inputCls, Modal, toast } from '../components/ui';
import { BotonRapido } from '../components/Periodo';
import { nombreMetodo } from '../pos/metodos';

interface Cliente {
  id: string;
  nombre: string;
  telefono: string | null;
  saldo: number;
  ultimoFiado: string | null;
  ultimoAbono: string | null;
}
const dia = (f: string) => new Date(f).toLocaleDateString('es');

/** Quién debe y cuánto. Fiar y recibir abonos se hace en la caja. */
export default function Fiados() {
  const nav = useNavigate();
  const activo = useParametros((s) => s.p.caja.formasPago.includes('FIADO'));
  const configura = usePermiso(PERMISOS.CONFIG_GESTIONAR);
  const [clientes, setClientes] = useState<Cliente[] | null>(null);
  const [todos, setTodos] = useState(false);
  const [q, setQ] = useState('');
  const [abierto, setAbierto] = useState<string | null>(null);
  const cargar = () => get<Cliente[]>('/fiados').then(setClientes).catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
  }, []);
  const deben = clientes?.filter((c) => c.saldo > 0) ?? [];
  const lista = (todos ? (clientes ?? []) : deben)
    .filter((c) => c.nombre.toLowerCase().includes(q.trim().toLowerCase()) || (c.telefono ?? '').includes(q.trim()))
    .sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre, 'es'));

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Fiados" ayuda="Quién debe y cuánto. Los abonos se reciben en la caja" />
      {!activo && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <span>La caja todavía no permite fiar. Se activa en Configuración → Caja → «Formas de pago habilitadas».</span>
          {configura && <Boton onClick={() => nav('/admin/configuracion')}>Ir a Configuración</Boton>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Indicador t="Por cobrar" v={clientes ? dinero(deben.reduce((s, c) => s + c.saldo, 0)) : '…'} />
        <Indicador t="Clientes que deben" v={clientes ? String(deben.length) : '…'} />
      </div>
      <div className="flex flex-wrap gap-2">
        <input className={`${inputCls} w-full sm:w-72`} placeholder="Buscar cliente" value={q} onChange={(e) => setQ(e.target.value)} />
        <BotonRapido activo={!todos} onClick={() => setTodos(false)}>
          Deben
        </BotonRapido>
        <BotonRapido activo={todos} onClick={() => setTodos(true)}>
          Todos
        </BotonRapido>
      </div>
      <div className="overflow-hidden rounded-xl border bg-white">
        {clientes && !lista.length && <p className="p-6 text-center text-slate-500">{q ? 'No hay clientes con ese nombre.' : todos ? 'Todavía no hay clientes. Se crean en la caja al fiar.' : 'Nadie debe nada.'}</p>}
        {lista.map((c) => (
          <button key={c.id} type="button" onClick={() => setAbierto(c.id)} className="flex w-full items-center gap-4 border-t px-4 py-3 text-left first:border-t-0 hover:bg-slate-50">
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-slate-900">{c.nombre}</span>
              <span className="text-sm text-slate-600">
                {[c.telefono, c.ultimoAbono ? `último abono ${dia(c.ultimoAbono)}` : c.ultimoFiado ? `fiado ${dia(c.ultimoFiado)}, sin abonos` : null].filter(Boolean).join(' · ')}
              </span>
            </span>
            <Saldo v={c.saldo} />
          </button>
        ))}
      </div>
      {abierto && (
        <Cuenta
          id={abierto}
          onCerrar={() => {
            setAbierto(null);
            cargar();
          }}
        />
      )}
    </div>
  );
}

const Saldo = ({ v }: { v: number }) => <b className="shrink-0 text-lg text-slate-900">{v < 0 ? `A favor ${dinero(-v)}` : v === 0 ? 'Al día' : dinero(v)}</b>;

function Cuenta({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const enTienda = useModoServidor() === 'store';
  const [d, setD] = useState<any>(null);
  const [ed, setEd] = useState<{ nombre: string; telefono: string } | null>(null);
  const cargar = () => get(`/fiados/${id}`).then(setD).catch((e) => toast.error(e.message));
  useEffect(() => {
    cargar();
  }, [id]);
  const guardar = async () => {
    try {
      await put(`/fiados/clientes/${id}`, ed);
      setEd(null);
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    }
  };
  return (
    <Modal titulo={d?.nombre ?? 'Cuenta'} onCerrar={onCerrar}>
      {!d ? (
        <p className="text-slate-500">Consultando…</p>
      ) : ed ? (
        <div className="space-y-4">
          <Campo etiqueta="Nombre">
            <input className={inputCls} maxLength={80} value={ed.nombre} onChange={(e) => setEd({ ...ed, nombre: e.target.value })} />
          </Campo>
          <Campo etiqueta="Teléfono">
            <input className={inputCls} inputMode="tel" maxLength={30} value={ed.telefono} onChange={(e) => setEd({ ...ed, telefono: e.target.value })} />
          </Campo>
          <Boton variante="primario" className="w-full" disabled={ed.nombre.trim().length < 3} onClick={guardar}>
            Guardar
          </Boton>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-lg">
              {d.saldo > 0 && 'Debe '}
              <Saldo v={d.saldo} />
            </span>
            {enTienda && <Boton onClick={() => setEd({ nombre: d.nombre, telefono: d.telefono ?? '' })}>Cambiar datos</Boton>}
          </div>
          <div className="overflow-hidden rounded-xl border">
            {!d.movimientos.length && <p className="p-4 text-slate-500">Sin movimientos.</p>}
            {d.movimientos.map((m: any) => (
              <div key={m.id} className="flex items-center gap-3 border-t px-4 py-3 first:border-t-0">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-slate-900">
                    {m.tipo === 'FIADO' ? `Fiado, recibo ${m.texto}` : `Abono, ${nombreMetodo(m.texto)}`} {m.anulado && <Etiqueta tono="error">Anulado</Etiqueta>}
                  </span>
                  <span className="text-sm text-slate-600">{new Date(m.fecha).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })}</span>
                </span>
                <b className={`shrink-0 ${m.anulado ? 'text-slate-400 line-through' : m.tipo === 'ABONO' ? 'text-marca-800' : 'text-slate-900'}`}>
                  {m.tipo === 'ABONO' ? '− ' : '+ '}
                  {dinero(m.monto)}
                </b>
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
