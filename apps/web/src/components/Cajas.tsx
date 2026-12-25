import { costoPorUnidad, enCajas } from '@pos/shared';
import { useState } from 'react';
import { dinero } from '../lib/config';
import { confirmarCostos } from '../lib/costos';
import { Campo, inputCls, toast } from './ui';

/** Lo que se escribe para vender un producto también por caja */
export interface DatosCaja {
  unidadesPorCaja: string;
  precioCaja: string;
  costoCaja: string;
  codigoCaja: string;
}
export const CAJA_VACIA: DatosCaja = { unidadesPorCaja: '', precioCaja: '', costoCaja: '', codigoCaja: '' };

const num = (v: string) => v.replace(',', '.').replace(/[^0-9.]/g, '');

/** Revisa los datos de la caja. Devuelve lo que se envía al servidor, o null si falta algo (ya avisado). */
export function revisarCaja(c: DatosCaja, nombre: string, precioUnidad: string) {
  const n = Number(c.unidadesPorCaja);
  if (!(Number.isInteger(n) && n >= 2)) return toast.error('Escriba cuántas unidades trae la caja'), null;
  if (!(Number(c.precioCaja) > 0)) return toast.error('Escriba el precio de la caja'), null;
  if (!(Number(precioUnidad) > 0)) return toast.error('Escriba el precio de la unidad'), null;
  const costo = Number(c.costoCaja) > 0 ? costoPorUnidad(c.costoCaja, n) : '0';
  if (!confirmarCostos([{ nombre, costo, precio: precioUnidad }, { nombre: `${nombre} (caja completa)`, costo: c.costoCaja, precio: c.precioCaja }])) return null;
  return { unidadesPorCaja: n, precioCaja: c.precioCaja, codigoCaja: c.codigoCaja.trim() || null, costo };
}

/** Unidades, precios y costo de la caja, con la cuenta por unidad a la vista. */
export function CamposCaja({
  valor,
  onChange,
  precio,
  onPrecio,
  sinCodigo = false,
}: {
  valor: DatosCaja;
  onChange: (v: DatosCaja) => void;
  precio: string;
  onPrecio: (v: string) => void;
  sinCodigo?: boolean;
}) {
  const set = (k: keyof DatosCaja) => (e: { target: { value: string } }) => onChange({ ...valor, [k]: k === 'codigoCaja' ? e.target.value : k === 'unidadesPorCaja' ? e.target.value.replace(/\D/g, '') : num(e.target.value) });
  const n = Number(valor.unidadesPorCaja);
  const caja = Number(valor.precioCaja);
  const costo = Number(valor.costoCaja);
  const unidad = Number(precio);
  return (
    <div className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Campo etiqueta="¿Cuántas unidades trae la caja?">
          <input className={inputCls} inputMode="numeric" placeholder="Está en el empaque" value={valor.unidadesPorCaja} onChange={set('unidadesPorCaja')} />
        </Campo>
        <Campo etiqueta="¿Cuánto le cuesta la caja?">
          <input className={inputCls} inputMode="decimal" value={valor.costoCaja} onChange={set('costoCaja')} />
        </Campo>
        <Campo etiqueta="Precio de venta de la caja">
          <input className={inputCls} inputMode="decimal" value={valor.precioCaja} onChange={set('precioCaja')} />
        </Campo>
        <Campo etiqueta="Precio de venta de una unidad">
          <input className={inputCls} inputMode="decimal" value={precio} onChange={(e) => onPrecio(num(e.target.value))} />
        </Campo>
        {!sinCodigo && (
          <div className="sm:col-span-2">
            <Campo etiqueta="Código de barras de la caja (si tiene)">
              <input className={`${inputCls} font-mono`} value={valor.codigoCaja} onChange={set('codigoCaja')} />
            </Campo>
          </div>
        )}
      </div>
      {n >= 2 && costo > 0 && (
        <p className="text-slate-700">
          Cada unidad le cuesta <b>{dinero(costoPorUnidad(costo, n))}</b>.
          {unidad > 0 && <Gana v={unidad - costo / n} que="por unidad" />}
          {caja > 0 && <Gana v={caja - costo} que="por caja" />}
        </p>
      )}
      {n >= 2 && caja > 0 && unidad > 0 && caja > unidad * n && (
        <p className="text-amber-800">
          La caja sale más cara que {n} unidades sueltas ({dinero(unidad * n)}). Revise los precios.
        </p>
      )}
    </div>
  );
}
/** Sin descontar el impuesto: es una guía al poner el precio */
const Gana = ({ v, que }: { v: number; que: string }) => (
  <>
    {' '}
    {v < 0 ? 'Pierde' : 'Le quedan'} <b className={v < 0 ? 'text-red-700' : 'text-marca-800'}>{dinero(Math.abs(v))}</b> {que}.
  </>
);

/** Escribir una cantidad como cajas y unidades sueltas. Entrega siempre el total en unidades ('' si está vacío). */
export function CantidadCajas({ unidades, inicial = '', onChange, autoFocus }: { unidades: number; inicial?: string; onChange: (total: string) => void; autoFocus?: boolean }) {
  const [v, setV] = useState(() => {
    const t = Number(inicial);
    return inicial === '' || !(t >= 0) ? { cajas: '', sueltas: '' } : { cajas: String(Math.floor(t / unidades)), sueltas: String(t % unidades) };
  });
  const total = v.cajas === '' && v.sueltas === '' ? '' : String(Number(v.cajas) * unidades + Number(v.sueltas));
  const cambiar = (k: 'cajas' | 'sueltas') => (e: { target: { value: string } }) => {
    const x = { ...v, [k]: e.target.value.replace(/\D/g, '') };
    setV(x);
    onChange(x.cajas === '' && x.sueltas === '' ? '' : String(Number(x.cajas) * unidades + Number(x.sueltas)));
  };
  return (
    <div>
      <div className="grid grid-cols-2 gap-3">
        <Campo etiqueta={`Cajas de ${unidades}`}>
          <input className={`${inputCls} text-center text-xl`} inputMode="numeric" autoFocus={autoFocus} value={v.cajas} onChange={cambiar('cajas')} />
        </Campo>
        <Campo etiqueta="Unidades sueltas">
          <input className={`${inputCls} text-center text-xl`} inputMode="numeric" value={v.sueltas} onChange={cambiar('sueltas')} />
        </Campo>
      </div>
      {total !== '' && (
        <p className="mt-1 text-sm text-slate-600">
          Son <b>{Number(total).toLocaleString('es')}</b> unidades
        </p>
      )}
    </div>
  );
}

/** «2 cajas y 5 und» en pequeño, solo si el producto se vende por caja */
export const EnCajas = ({ cantidad, unidades }: { cantidad: string | number; unidades?: number | null }) => (unidades ? <span className="block text-sm font-normal text-slate-500">{enCajas(cantidad, unidades)}</span> : null);
