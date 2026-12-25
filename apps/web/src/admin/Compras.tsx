import { enCajas, PERMISOS } from '@pos/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { descargar, get } from '../lib/api';
import { dinero } from '../lib/config';
import { diaIso } from '../lib/fechas';
import { usePermiso } from '../store/sesion';
import { Boton, Campo, EncabezadoPagina, Etiqueta, Indicador, inputCls, toast } from '../components/ui';
import { IconoDescargar } from '../components/iconos';

interface Sugerido {
  id: string;
  sku: string;
  nombre: string;
  categoria: string;
  unidad: string;
  unidadesPorCaja: number | null;
  existencia: number;
  vendidos: number;
  pedir: number;
  costo: number;
  total: number;
}
const num = (v: number) => v.toLocaleString('es', { maximumFractionDigits: 3 });

/** Qué pedir y cuánto, según lo que se vende y lo que queda */
export default function Compras() {
  const verCostos = usePermiso(PERMISOS.REPORTE_SUCURSAL);
  const [dias, setDias] = useState(30);
  const [cubrir, setCubrir] = useState(15);
  const [categoria, setCategoria] = useState('');
  const [d, setD] = useState<{ dias: number; productos: Sugerido[] } | null>(null);
  const [descargando, setDescargando] = useState(false);
  const consulta = useRef(0);
  const q = `dias=${dias}&cubrir=${cubrir}`;
  useEffect(() => {
    const n = ++consulta.current;
    setD(null);
    get(`/compras/sugeridas?${q}`)
      .then((x) => n === consulta.current && setD(x))
      .catch((e) => toast.error(e.message));
  }, [q]);
  const categorias = useMemo(() => [...new Set(d?.productos.map((p) => p.categoria))], [d]);
  const lista = d?.productos.filter((p) => !categoria || p.categoria === categoria) ?? [];
  const sinCosto = lista.filter((p) => p.costo <= 0).length;

  return (
    <div className="space-y-4">
      <EncabezadoPagina titulo="Lista de compras" ayuda="Qué pedir según lo que se vende y lo que queda">
        <Boton
          icono={IconoDescargar}
          disabled={!d?.productos.length || descargando}
          onClick={async () => {
            setDescargando(true);
            await descargar(`/compras/sugeridas/excel?${q}`, `lista-de-compras-${diaIso(new Date())}.xlsx`).catch((e) => toast.error(e.message));
            setDescargando(false);
          }}
        >
          {descargando ? 'Preparando…' : 'Exportar Excel'}
        </Boton>
      </EncabezadoPagina>
      <div className="grid grid-cols-2 gap-3 rounded-xl border bg-white p-3 md:grid-cols-3">
        <Campo etiqueta="Que alcance para">
          <select className={inputCls} value={cubrir} onChange={(e) => setCubrir(Number(e.target.value))}>
            {[3, 7, 15, 30].map((n) => (
              <option key={n} value={n}>
                {n} días
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Según lo vendido en">
          <select className={inputCls} value={dias} onChange={(e) => setDias(Number(e.target.value))}>
            {[7, 15, 30, 60].map((n) => (
              <option key={n} value={n}>
                {n} días
              </option>
            ))}
          </select>
        </Campo>
        <div className="max-md:col-span-2">
          <Campo etiqueta="Categoría">
            <select className={inputCls} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
              <option value="">Todas</option>
              {categorias.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Campo>
        </div>
      </div>
      {!d ? (
        <p role="status" className="text-slate-500">
          Consultando…
        </p>
      ) : (
        <>
          <div className={`grid gap-3 ${verCostos ? 'grid-cols-2' : ''}`}>
            <Indicador t="Productos por pedir" v={String(lista.length)} />
            {verCostos && <Indicador t="Costo aproximado" v={dinero(lista.reduce((s, p) => s + p.total, 0))} sub={sinCosto ? `Sin contar ${sinCosto} sin costo` : undefined} />}
          </div>
          {d.dias < dias && <p className="text-sm text-slate-500">La tienda lleva {d.dias} días con ventas en ese periodo; el promedio se saca con esos.</p>}
          <div className="overflow-hidden rounded-xl border bg-white">
            {!lista.length && <p className="p-6 text-center text-slate-500">No hace falta pedir nada.</p>}
            {lista.map((p, i) => (
              <div key={p.id}>
                {p.categoria !== lista[i - 1]?.categoria && <h2 className="border-t bg-slate-50 px-4 py-2 font-semibold text-slate-700">{p.categoria}</h2>}
                <div className="flex items-center gap-4 border-t px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-slate-900">{p.nombre}</span>
                    <span className="text-sm text-slate-600">
                      Hay {p.unidadesPorCaja ? enCajas(p.existencia, p.unidadesPorCaja) : num(p.existencia)} · vendidos {num(p.vendidos)}
                      {verCostos && p.costo > 0 && ` · ${dinero(p.total)}`}
                    </span>{' '}
                    {p.existencia < 0 && <Etiqueta tono="alerta">Cuente antes de pedir</Etiqueta>}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm text-slate-500">Pedir</span>
                    <b className="text-xl text-slate-900">
                      {p.unidadesPorCaja ? enCajas(p.pedir, p.unidadesPorCaja) : `${num(p.pedir)} ${p.unidad === 'UND' ? '' : p.unidad.toLowerCase()}`}
                    </b>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
