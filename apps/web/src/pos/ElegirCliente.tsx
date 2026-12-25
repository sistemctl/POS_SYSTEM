import { useEffect, useMemo, useState } from 'react';
import { get, post } from '../lib/api';
import { dinero } from '../lib/config';
import { Boton, toast } from '../components/ui';
import { TecladoVirtual } from '../components/TecladoVirtual';

export interface ClienteFiado {
  id: string;
  nombre: string;
  telefono: string | null;
  saldo: number;
}
const llano = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Buscar un cliente por nombre o teléfono; si no existe, crearlo con lo que se escribió. */
export function ElegirCliente({ onElegir, soloConDeuda = false }: { onElegir: (c: ClienteFiado) => void; soloConDeuda?: boolean }) {
  const [clientes, setClientes] = useState<ClienteFiado[] | null>(null);
  const [q, setQ] = useState('');
  const [telefono, setTelefono] = useState<string | null>(null);
  const [creando, setCreando] = useState(false);
  useEffect(() => {
    get<ClienteFiado[]>('/fiados')
      .then(setClientes)
      .catch((e) => toast.error(e.message));
  }, []);
  const t = llano(q.trim());
  const lista = useMemo(
    () => (clientes ?? []).filter((c) => (!soloConDeuda || c.saldo > 0) && (llano(c.nombre).includes(t) || (c.telefono ?? '').includes(t))),
    [clientes, t, soloConDeuda],
  );
  const crear = async () => {
    setCreando(true);
    try {
      onElegir(await post<ClienteFiado>('/fiados/clientes', { nombre: q.trim(), telefono: telefono ?? '' }));
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setCreando(false);
    }
  };
  const campo = 'h-14 w-full rounded-xl border border-slate-300 px-3 text-xl';

  if (telefono !== null)
    return (
      <div className="space-y-3">
        <div className="text-lg">
          Cliente nuevo: <b>{q.trim()}</b>
        </div>
        <input className={campo} autoFocus placeholder="Teléfono (opcional)" value={telefono} onChange={(e) => setTelefono(e.target.value)} />
        <TecladoVirtual valor={telefono} onChange={setTelefono} onEnter={crear} />
        <div className="flex gap-2">
          <Boton className="flex-1" onClick={() => setTelefono(null)}>
            Atrás
          </Boton>
          <Boton variante="primario" className="flex-1" disabled={creando} onClick={crear}>
            Crear cliente
          </Boton>
        </div>
      </div>
    );
  return (
    <div className="space-y-3">
      <input className={campo} autoFocus placeholder="Nombre o teléfono del cliente" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="h-48 overflow-y-auto rounded-xl border">
        {!clientes && <p className="p-4 text-slate-500">Consultando…</p>}
        {clientes && !lista.length && <p className="p-4 text-slate-500">{t ? 'No hay un cliente con ese nombre.' : soloConDeuda ? 'Nadie debe nada.' : 'Escriba el nombre para crear el primer cliente.'}</p>}
        {lista.map((c) => (
          <button key={c.id} type="button" className="flex min-h-14 w-full items-center justify-between gap-3 border-b px-4 py-2 text-left text-lg last:border-0 hover:bg-slate-50" onClick={() => onElegir(c)}>
            <span className="min-w-0 truncate font-medium">{c.nombre}</span>
            <span className="shrink-0 text-slate-600">{c.saldo > 0 ? `Debe ${dinero(c.saldo)}` : c.saldo < 0 ? `A favor ${dinero(-c.saldo)}` : 'Al día'}</span>
          </button>
        ))}
      </div>
      <TecladoVirtual valor={q} onChange={setQ} onEnter={() => lista.length === 1 && onElegir(lista[0])} />
      {!soloConDeuda && (
        <Boton className="w-full" disabled={q.trim().length < 3} onClick={() => setTelefono('')}>
          {q.trim().length < 3 ? 'Cliente nuevo: escriba el nombre' : `Crear cliente «${q.trim()}»`}
        </Boton>
      )}
    </div>
  );
}
