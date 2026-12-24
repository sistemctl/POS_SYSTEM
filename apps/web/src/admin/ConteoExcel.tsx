import { useState } from 'react';
import { post, subirArchivo } from '../lib/api';
import { Boton, Modal, toast } from '../components/ui';

interface Item {
  fila: number;
  productoId: string;
  sku: string;
  nombre: string;
  unidad: string;
  sistema: string;
  contado: string;
  diferencia: string;
}

interface Vista {
  archivo: string;
  items: Item[];
  cambios: number;
  noEncontrados: { fila: number; nombre: string | null; codigos: string[]; caja: boolean }[];
  sinCantidad: number;
  problemas: { fila: number; columna?: string; tipo: 'error' | 'aviso'; mensaje: string }[];
}

/** 12, 1,25 kg… (sin "und" para unidades sueltas) */
const cant = (v: string | number, unidad: string) =>
  `${Number(v).toLocaleString('es', { maximumFractionDigits: 3 })}${unidad === 'UND' ? '' : ' ' + unidad.toLowerCase()}`;

/** Se envía por partes para no exceder el tiempo de una transacción con archivos grandes */
const TAM_PARTE = 100;

function csv(nombre: string, filas: string[][]) {
  const texto = filas.map((f) => f.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }));
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Conteo de inventario desde Excel: fija la existencia de cada producto a la cantidad del archivo
 * (columna stock / "UNID CANTIDAD" y, para los productos caja, stock_cajas / "Numero de caja").
 * Repetir la carga con el mismo archivo no suma dos veces.
 */
export default function ConteoExcel({ onCerrar, onTerminado }: { onCerrar: () => void; onTerminado: () => void }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [v, setV] = useState<Vista | null>(null);
  const [cargando, setCargando] = useState(false);
  const [aplicando, setAplicando] = useState<number | null>(null);
  const [soloCambios, setSoloCambios] = useState(true);

  const validar = async () => {
    if (!archivo) return;
    setCargando(true);
    try {
      setV(await subirArchivo<Vista>('/inventario/conteo/excel', archivo));
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setCargando(false);
    }
  };

  const aplicar = async () => {
    if (!v) return;
    const items = v.items.filter((i) => Number(i.diferencia) !== 0).map((i) => ({ productoId: i.productoId, contado: i.contado }));
    if (!items.length) return toast.ok('Todo coincide, no hay nada que corregir');
    setAplicando(0);
    try {
      for (let i = 0; i < items.length; i += TAM_PARTE) {
        await post('/inventario/conteo', { motivo: `Inventario desde Excel (${v.archivo})`.slice(0, 300), items: items.slice(i, i + TAM_PARTE) });
        setAplicando(Math.min(i + TAM_PARTE, items.length));
      }
      toast.ok(`Inventario actualizado: ${items.length} productos`);
      onTerminado();
      onCerrar();
    } catch (e: any) {
      // Lo ya enviado quedó guardado; volver a cargar el archivo corrige solo lo que falta
      toast.error(`${e.message}. Vuelva a cargar el archivo para completar lo que faltó.`);
      setAplicando(null);
    }
  };

  const filas = v ? (soloCambios ? v.items.filter((i) => Number(i.diferencia) !== 0) : v.items) : [];
  const enCurso = aplicando !== null;

  return (
    <Modal titulo="Cargar conteo de inventario desde Excel" onCerrar={enCurso ? undefined : onCerrar} ancho="max-w-5xl">
      {!v && (
        <div className="space-y-4">
          <div className="rounded-xl bg-sky-50 p-3 text-sky-900">
            Suba el mismo Excel con el que importó los productos. Se usa la columna <b>stock</b> (o <b>UNID CANTIDAD</b>, <b>cantidad</b>) y, para los
            productos caja, <b>stock_cajas</b> (o <b>Numero de caja</b>). Los productos se buscan por código de barras, SKU o, si no tienen código, por
            nombre. La existencia queda <b>igual a la del archivo</b> (si lo carga dos veces no se suma).
          </div>
          <input type="file" accept=".xlsx,.csv" className="block w-full text-lg" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
          <div className="flex justify-end gap-2">
            <Boton onClick={onCerrar}>Cancelar</Boton>
            <Boton variante="primario" disabled={!archivo || cargando} onClick={validar}>
              {cargando ? 'Revisando…' : 'Revisar archivo'}
            </Boton>
          </div>
        </div>
      )}

      {v && (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-4">
            {(
              [
                ['Productos en el archivo', v.items.length, 'bg-slate-100'],
                ['Cambian', v.cambios, 'bg-marca-50 text-marca-800'],
                ['No encontrados', v.noEncontrados.length, v.noEncontrados.length ? 'bg-amber-100 text-amber-900' : 'bg-slate-100'],
                ['Con error', v.problemas.length, v.problemas.length ? 'bg-red-100 text-red-800' : 'bg-slate-100'],
              ] as const
            ).map(([t, n, cls]) => (
              <div key={t} className={`rounded-lg p-3 ${cls}`}>
                <div className="text-sm">{t}</div>
                <div className="text-2xl font-bold">{n}</div>
              </div>
            ))}
          </div>
          {v.sinCantidad > 0 && <div className="text-sm text-slate-500">{v.sinCantidad} filas sin cantidad no se tocan.</div>}

          {v.noEncontrados.length > 0 && (
            <details className="rounded-lg border border-amber-300 p-3">
              <summary className="cursor-pointer font-semibold text-amber-900">
                {v.noEncontrados.length} productos no existen en esta tienda (impórtelos primero en el central y espere la sincronización)
              </summary>
              <ul className="mt-2 max-h-40 overflow-auto text-sm">
                {v.noEncontrados.map((n) => (
                  <li key={`${n.fila}-${n.caja}`}>
                    Fila {n.fila}: {n.nombre ?? '(sin nombre)'}
                    {n.caja ? ' (caja)' : ''} {n.codigos.length ? `· ${n.codigos.join(', ')}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {v.problemas.length > 0 && (
            <details className="rounded-lg border border-red-300 p-3">
              <summary className="cursor-pointer font-semibold text-red-700">{v.problemas.length} filas con error no se cargan</summary>
              <ul className="mt-2 max-h-40 overflow-auto text-sm text-red-700">
                {v.problemas.map((p, i) => (
                  <li key={i}>
                    Fila {p.fila}: {p.mensaje}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={soloCambios} onChange={(e) => setSoloCambios(e.target.checked)} /> Mostrar solo los que cambian
            </label>
            <div className="flex-1" />
            {(v.noEncontrados.length > 0 || v.problemas.length > 0) && (
              <Boton
                onClick={() =>
                  csv('conteo-pendientes.csv', [
                    ['fila', 'producto', 'motivo'],
                    ...v.noEncontrados.map((n) => [String(n.fila), `${n.nombre ?? ''}${n.caja ? ' (caja)' : ''}`, 'No existe en la tienda']),
                    ...v.problemas.map((p) => [String(p.fila), '', p.mensaje]),
                  ])
                }
              >
                Descargar pendientes
              </Boton>
            )}
          </div>

          <div className="max-h-[45vh] overflow-auto rounded-lg border">
            <div className="divide-y md:hidden">
              {filas.slice(0, 1000).map((i) => {
                const d = Number(i.diferencia);
                return (
                  <div key={i.productoId} className="flex items-start justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <div className="break-words font-medium">{i.nombre}</div>
                      <div className="text-sm text-slate-500">
                        Fila {i.fila} · Sistema {cant(i.sistema, i.unidad)} · Excel {cant(i.contado, i.unidad)}
                      </div>
                    </div>
                    <span className={`shrink-0 font-semibold ${d > 0 ? 'text-marca-800' : d < 0 ? 'text-red-700' : 'text-slate-500'}`}>
                      {d > 0 ? '+' : ''}
                      {cant(i.diferencia, i.unidad)}
                    </span>
                  </div>
                );
              })}
              {!filas.length && <div className="p-4 text-center text-slate-500">No hay diferencias con el inventario actual.</div>}
            </div>
            <table className="w-full text-left max-md:hidden">
              <thead className="sticky top-0 bg-slate-100">
                <tr>
                  <th className="p-2">Fila</th>
                  <th className="p-2">Producto</th>
                  <th className="p-2 text-right">Sistema</th>
                  <th className="p-2 text-right">Excel</th>
                  <th className="p-2 text-right">Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {filas.slice(0, 1000).map((i) => {
                  const d = Number(i.diferencia);
                  return (
                    <tr key={i.productoId} className="border-t">
                      <td className="p-2 text-slate-500">{i.fila}</td>
                      <td className="p-2">
                        {i.nombre} <span className="text-sm text-slate-500">{i.sku}</span>
                      </td>
                      <td className="p-2 text-right">{cant(i.sistema, i.unidad)}</td>
                      <td className="p-2 text-right font-semibold">{cant(i.contado, i.unidad)}</td>
                      <td className={`p-2 text-right font-semibold ${d > 0 ? 'text-marca-800' : d < 0 ? 'text-red-700' : 'text-slate-500'}`}>
                        {d > 0 ? '+' : ''}
                        {cant(i.diferencia, i.unidad)}
                      </td>
                    </tr>
                  );
                })}
                {!filas.length && (
                  <tr>
                    <td colSpan={5} className="p-4 text-center text-slate-500">
                      No hay diferencias con el inventario actual.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {enCurso && (
              <span className="text-slate-600">
                Guardando {aplicando} de {v.cambios}…
              </span>
            )}
            <Boton disabled={enCurso} onClick={() => setV(null)}>
              Otro archivo
            </Boton>
            <Boton variante="primario" disabled={enCurso || v.cambios === 0} onClick={aplicar}>
              Aplicar conteo ({v.cambios})
            </Boton>
          </div>
        </div>
      )}
    </Modal>
  );
}
