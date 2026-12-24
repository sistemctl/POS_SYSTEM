import { useEffect, useState } from 'react';
import { descargar, get } from '../lib/api';
import { dinero } from '../lib/config';
import { Boton, Indicador, Modal, toast } from '../components/ui';
import { IconoDescargar } from '../components/iconos';

interface ProductoInversion {
  id: string;
  sku: string;
  nombre: string;
  unidad: string;
  stock: number;
  costo: number;
  precio: number;
  inversion: number;
}

interface DatosInversion {
  inversion: number;
  /** Productos con existencia */
  productos: number;
  /** Venta y ganancia si se vende todo; solo productos con un costo confiable */
  venta: number;
  ganancia: number;
  categorias: { nombre: string; productos: number; inversion: number }[];
  mayores: ProductoInversion[];
  /** Con existencia pero sin costo: no suman a la inversión */
  sinCosto: ProductoInversion[];
  /** El costo es mayor que el precio de venta: suele ser el costo de la caja completa */
  porRevisar: ProductoInversion[];
  inversionPorRevisar: number;
}

const cantidad = (p: ProductoInversion) =>
  `${p.stock.toLocaleString('es', { maximumFractionDigits: 3 })}${p.unidad === 'UND' ? '' : ' ' + p.unidad.toLowerCase()}`;
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

type Vista = 'categorias' | 'mayores' | 'revisar' | 'sinCosto';

/** Dinero invertido en la mercancía que hay ahora (existencia × costo) */
export default function Inversion({ version }: { version: number }) {
  const [d, setD] = useState<DatosInversion | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [descargando, setDescargando] = useState(false);
  const exportar = async () => {
    setDescargando(true);
    const h = new Date();
    const fecha = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
    try {
      await descargar('/inventario/inversion/excel', `inversion-${fecha}.xlsx`);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setDescargando(false);
    }
  };
  useEffect(() => {
    get<DatosInversion>('/inventario/inversion')
      .then(setD)
      .catch((e) => toast.error(e.message));
  }, [version]);
  if (!d) return null;

  const vistas: [Vista, string][] = [
    ['categorias', 'Por categoría'],
    ['mayores', 'Donde hay más dinero'],
    ...(d.porRevisar.length ? [['revisar', `Costo por revisar (${d.porRevisar.length})`] as [Vista, string]] : []),
    ...(d.sinCosto.length ? [['sinCosto', `Sin costo (${d.sinCosto.length})`] as [Vista, string]] : []),
  ];
  const lista = vista === 'mayores' ? d.mayores : vista === 'revisar' ? d.porRevisar : vista === 'sinCosto' ? d.sinCosto : [];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Indicador className="max-lg:col-span-2" t="Invertido en mercancía" v={dinero(d.inversion)} sub={`${plural(d.productos, 'producto', 'productos')} con existencia, al costo`} />
        <Indicador t="Si vende todo" v={dinero(d.venta)} sub="A precio de venta" />
        <Indicador t="Ganancia posible" v={dinero(d.ganancia)} sub="Venta sin impuesto menos costo" />
      </div>
      {(d.porRevisar.length > 0 || d.sinCosto.length > 0) && (
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900">
          <b>La cifra no es exacta todavía.</b>{' '}
          {d.porRevisar.length > 0 &&
            `${plural(d.porRevisar.length, 'producto tiene', 'productos tienen')} un costo mayor que su precio y ${d.porRevisar.length === 1 ? 'suma' : 'suman'} ${dinero(d.inversionPorRevisar)}. `}
          {d.sinCosto.length > 0 && `${plural(d.sinCosto.length, 'producto no tiene', 'productos no tienen')} costo y no ${d.sinCosto.length === 1 ? 'suma' : 'suman'}. `}
          La venta y la ganancia no los incluyen.
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Boton className="max-sm:w-full" onClick={() => setVista(d.porRevisar.length ? 'revisar' : 'categorias')}>
          Ver detalle de la inversión
        </Boton>
        <Boton className="max-sm:w-full" icono={IconoDescargar} disabled={descargando} onClick={exportar}>
          {descargando ? 'Preparando…' : 'Exportar Excel'}
        </Boton>
      </div>

      {vista && (
        <Modal titulo="Detalle de la inversión" onCerrar={() => setVista(null)} ancho="max-w-3xl">
          <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {vistas.map(([v, t]) => (
              <button
                key={v}
                type="button"
                aria-pressed={vista === v}
                onClick={() => setVista(v)}
                className={`btn-touch border px-3 text-base leading-tight ${vista === v ? 'border-marca-600 bg-marca-50 text-marca-800' : 'border-slate-300 bg-white text-slate-700'}`}
              >
                {t}
              </button>
            ))}
          </div>
          {vista === 'revisar' && (
            <p className="mb-3 text-slate-700">
              Suele pasar cuando se guardó el costo de la <b>caja completa</b> en vez del costo de <b>una unidad</b>, o cuando falta el precio. Corríjalo en «Productos y precios».
            </p>
          )}
          {vista === 'sinCosto' && <p className="mb-3 text-slate-700">Escriba el costo de una unidad en «Productos y precios» para que sumen a la inversión.</p>}
          <div className="overflow-hidden rounded-xl border">
            {vista === 'categorias' &&
              d.categorias.map((c) => (
                <div key={c.nombre} className="flex items-center gap-4 border-t px-4 py-3 first:border-t-0">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{c.nombre}</span>
                    <span className="text-sm text-slate-500">
                      {plural(c.productos, 'producto', 'productos')}
                      {d.inversion > 0 && ` · ${((c.inversion / d.inversion) * 100).toLocaleString('es', { maximumFractionDigits: 1 })} % del total`}
                    </span>
                  </span>
                  <span className="shrink-0 text-lg font-bold">{dinero(c.inversion)}</span>
                </div>
              ))}
            {lista.map((p) => (
              <div key={p.id} className="flex items-center gap-4 border-t px-4 py-3 first:border-t-0">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{p.nombre}</span>
                  <span className="text-sm text-slate-500">
                    Hay {cantidad(p)} · costo {vista === 'sinCosto' ? 'sin registrar' : dinero(p.costo)} · precio {p.precio > 0 ? dinero(p.precio) : 'sin registrar'}
                  </span>
                </span>
                {vista !== 'sinCosto' && <span className="shrink-0 text-lg font-bold">{dinero(p.inversion)}</span>}
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
