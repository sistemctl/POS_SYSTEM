import { Fragment, useEffect, useMemo, useState } from "react";
import { descargar, get } from "../lib/api";
import { cantidad as fmtCantidad, dinero } from "../lib/config";
import { Boton, Campo, inputCls, toast } from "../components/ui";

/** Margen por debajo de este % se marca como bajo */
const MARGEN_BAJO = 15;

/** Un mes (AAAA-MM) o un día (AAAA-MM-DD) del detalle */
interface Periodo {
  periodo: string;
  cantidad: number;
  cantidadConCosto: number;
  venta: number;
  ventaConCosto: number;
  costo: number;
  ganancia: number;
  margen: number | null;
  recargo: number | null;
}

interface FilaProducto {
  id: string;
  producto: string;
  sku: string;
  unidad: string;
  categoriaId: string | null;
  categoria: string;
  precioActual: number;
  costoActual: number;
  cantidad: number;
  venta: number;
  ventaConCosto: number;
  ventaSinCosto: number;
  costo: number;
  ganancia: number;
  margen: number | null;
  recargo: number | null;
  precioPromedio: number;
  costoPromedio: number | null;
  periodos: Periodo[];
}

type Modo = "mes" | "dia";

interface Respuesta {
  agrupar: Modo;
  periodos: string[];
  categorias: { id: string; nombre: string }[];
  productos: FilaProducto[];
}

type Estado = "todos" | "perdida" | "bajo" | "sinCosto";
type Orden =
  | "producto"
  | "cantidad"
  | "precioPromedio"
  | "costoPromedio"
  | "gananciaUnidad"
  | "venta"
  | "ganancia"
  | "margen"
  | "recargo";

const mesIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const diaIso = (d: Date) =>
  `${mesIso(d)}-${String(d.getDate()).padStart(2, "0")}`;
/** "2026-12" → "Diciembre de 2026"; "2026-12-23" → "Mié 23/12/2026" */
const periodoTexto = (p: string) => {
  const [y, m, d] = p.split("-").map(Number);
  const t = d
    ? new Date(y, m - 1, d)
        .toLocaleDateString("es", {
          weekday: "short",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        })
        .replace(",", "")
    : new Date(y, m - 1, 1).toLocaleDateString("es", {
        month: "long",
        year: "numeric",
      });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
/** Último día del mes AAAA-MM, sin pasar de hoy */
const finDeMes = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  const fin = new Date(y, mm, 0);
  return diaIso(fin > new Date() ? new Date() : fin);
};
const pct = (v: number | null | undefined) =>
  v == null
    ? "—"
    : `${v.toLocaleString("es", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %`;
const gananciaUnidad = (p: FilaProducto) =>
  p.costoPromedio == null ? null : p.precioPromedio - p.costoPromedio;

/** Atajos de periodo según el modo */
function atajos(modo: Modo) {
  const hoy = new Date();
  if (modo === "dia") {
    const dia = (delta: number) =>
      diaIso(
        new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + delta),
      );
    return [
      { t: "Hoy", desde: dia(0), hasta: dia(0) },
      { t: "Ayer", desde: dia(-1), hasta: dia(-1) },
      { t: "Últimos 7 días", desde: dia(-6), hasta: dia(0) },
      {
        t: "Este mes día a día",
        desde: diaIso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)),
        hasta: dia(0),
      },
    ];
  }
  const mes = (delta: number) =>
    mesIso(new Date(hoy.getFullYear(), hoy.getMonth() + delta, 1));
  return [
    { t: "Este mes", desde: mes(0), hasta: mes(0) },
    { t: "Mes pasado", desde: mes(-1), hasta: mes(-1) },
    { t: "Últimos 3 meses", desde: mes(-2), hasta: mes(0) },
    { t: "Este año", desde: `${hoy.getFullYear()}-01`, hasta: mes(0) },
  ];
}

/** Margen con estado: color + ícono + texto, nunca solo color */
function MargenEtiqueta({
  margen,
  sinCosto,
}: {
  margen: number | null;
  sinCosto?: boolean;
}) {
  if (margen == null || sinCosto)
    return (
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-sm text-slate-600">
        ? sin costo
      </span>
    );
  if (margen < 0)
    return (
      <span className="rounded-full bg-red-100 px-2 py-0.5 text-sm font-bold text-red-700">
        ▼ {pct(margen)}
      </span>
    );
  if (margen < MARGEN_BAJO)
    return (
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-sm font-bold text-amber-800">
        ! {pct(margen)}
      </span>
    );
  return (
    <span className="rounded-full bg-marca-50 px-2 py-0.5 text-sm font-bold text-marca-800">
      {pct(margen)}
    </span>
  );
}

function Tarjeta({
  t,
  v,
  sub,
  tono,
}: {
  t: string;
  v: string;
  sub?: string;
  tono?: "perdida";
}) {
  return (
    <div className="rounded-xl bg-white p-4 shadow">
      <div className="text-slate-500">{t}</div>
      <div
        className={`text-3xl font-bold ${tono === "perdida" ? "text-red-700" : ""}`}
      >
        {v}
      </div>
      {sub && <div className="mt-1 text-sm text-slate-500">{sub}</div>}
    </div>
  );
}

export default function Margenes() {
  const [modo, setModo] = useState<Modo>("mes");
  const inicial = atajos("mes")[0];
  const [desde, setDesde] = useState(inicial.desde);
  const [hasta, setHasta] = useState(inicial.hasta);
  const [sucursalId, setSucursalId] = useState("");
  const [sucursales, setSucursales] = useState<any[]>([]);
  const [r, setR] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(false);

  // Filtros sobre el resultado (no vuelven a consultar)
  const [buscar, setBuscar] = useState("");
  const [categoria, setCategoria] = useState("*");
  const [estado, setEstado] = useState<Estado>("todos");
  const [orden, setOrden] = useState<{ campo: Orden; asc: boolean }>({
    campo: "ganancia",
    asc: false,
  });
  const [abierto, setAbierto] = useState<string | null>(null);

  const [consultado, setConsultado] = useState<{
    desde: string;
    hasta: string;
    sucursalId: string;
  } | null>(null);
  const cargar = (d = desde, h = hasta) => {
    setCargando(true);
    const s = sucursalId;
    get<Respuesta>(`/reportes/margen?desde=${d}&hasta=${h}&sucursalId=${s}`)
      .then((x) => {
        setR(x);
        setConsultado({ desde: d, hasta: h, sucursalId: s });
        setAbierto(null);
      })
      .catch((e) => toast.error(e.message))
      .finally(() => setCargando(false));
  };
  useEffect(() => {
    cargar();
    get("/sucursales")
      .then(setSucursales)
      .catch(() => undefined);
  }, []);

  const productos = r?.productos ?? [];
  const conteo = useMemo(
    () => ({
      todos: productos.length,
      perdida: productos.filter((p) => p.margen != null && p.margen < 0).length,
      bajo: productos.filter(
        (p) => p.margen != null && p.margen >= 0 && p.margen < MARGEN_BAJO,
      ).length,
      sinCosto: productos.filter((p) => p.ventaSinCosto > 0).length,
    }),
    [productos],
  );

  const visibles = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    const valor = (p: FilaProducto): number | string | null => {
      if (orden.campo === "producto") return p.producto.toLowerCase();
      if (orden.campo === "gananciaUnidad") return gananciaUnidad(p);
      return p[orden.campo];
    };
    return productos
      .filter(
        (p) =>
          !q ||
          p.producto.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q),
      )
      .filter((p) => categoria === "*" || (p.categoriaId ?? "") === categoria)
      .filter((p) =>
        estado === "perdida"
          ? p.margen != null && p.margen < 0
          : estado === "bajo"
            ? p.margen != null && p.margen >= 0 && p.margen < MARGEN_BAJO
            : estado === "sinCosto"
              ? p.ventaSinCosto > 0
              : true,
      )
      .sort((a, b) => {
        const va = valor(a);
        const vb = valor(b);
        // Los vacíos (sin costo) siempre al final
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        const c =
          typeof va === "string"
            ? va.localeCompare(vb as string, "es")
            : va - (vb as number);
        return orden.asc ? c : -c;
      });
  }, [productos, buscar, categoria, estado, orden]);

  // Totales del filtro actual
  const tot = useMemo(() => {
    const t = visibles.reduce(
      (s, p) => ({
        venta: s.venta + p.venta,
        ventaConCosto: s.ventaConCosto + p.ventaConCosto,
        costo: s.costo + p.costo,
        ventaSinCosto: s.ventaSinCosto + p.ventaSinCosto,
      }),
      { venta: 0, ventaConCosto: 0, costo: 0, ventaSinCosto: 0 },
    );
    const ganancia = t.ventaConCosto - t.costo;
    return {
      ...t,
      ganancia,
      margen: t.ventaConCosto ? (ganancia / t.ventaConCosto) * 100 : null,
      recargo: t.costo ? (ganancia / t.costo) * 100 : null,
    };
  }, [visibles]);

  // Ganancia por mes del filtro actual
  const porMes = useMemo(() => {
    const m = new Map<
      string,
      { venta: number; ventaConCosto: number; costo: number }
    >();
    for (const p of visibles)
      for (const x of p.periodos) {
        const a = m.get(x.periodo) ?? { venta: 0, ventaConCosto: 0, costo: 0 };
        m.set(x.periodo, {
          venta: a.venta + x.venta,
          ventaConCosto: a.ventaConCosto + x.ventaConCosto,
          costo: a.costo + x.costo,
        });
      }
    return (r?.periodos ?? []).map((periodo) => {
      const a = m.get(periodo) ?? { venta: 0, ventaConCosto: 0, costo: 0 };
      const ganancia = a.ventaConCosto - a.costo;
      return {
        periodo,
        ...a,
        ganancia,
        margen: a.ventaConCosto ? (ganancia / a.ventaConCosto) * 100 : null,
      };
    });
  }, [visibles, r]);
  const maxGanancia = Math.max(1, ...porMes.map((m) => Math.abs(m.ganancia)));

  const filtrado =
    buscar.trim() !== "" || categoria !== "*" || estado !== "todos";
  // Las etiquetas siguen al resultado mostrado (no al selector, que puede cambiar antes de consultar)
  const unidad = r?.agrupar === "dia" ? "día" : "mes";
  const Unidad = r?.agrupar === "dia" ? "Día" : "Mes";

  /** Pasa de meses a días (o al revés) conservando el periodo, y consulta */
  const cambiarModo = (m: Modo) => {
    if (m === modo) return;
    const d = m === "dia" ? `${desde.slice(0, 7)}-01` : desde.slice(0, 7);
    const h = m === "dia" ? finDeMes(hasta.slice(0, 7)) : hasta.slice(0, 7);
    setModo(m);
    setDesde(d);
    setHasta(h);
    cargar(d, h);
  };

  // El Excel sale con el periodo consultado y los productos visibles, en el mismo orden de la pantalla
  const [descargando, setDescargando] = useState(false);
  const descargarExcel = async () => {
    if (!consultado) return;
    setDescargando(true);
    try {
      const { desde: d, hasta: h, sucursalId: s } = consultado;
      const nombre = `margen-productos-${d}${d === h ? "" : `_a_${h}`}.xlsx`;
      await descargar("/reportes/margen/excel", nombre, {
        desde: d,
        hasta: h,
        sucursalId: s,
        ids: visibles.map((p) => p.id),
      });
      toast.ok("Excel descargado");
    } catch (e: any) {
      toast.error(e.message);
    }
    setDescargando(false);
  };
  const Th = ({
    campo,
    children,
    className = "text-right",
  }: {
    campo: Orden;
    children: string;
    className?: string;
  }) => (
    <th
      className={`cursor-pointer select-none whitespace-nowrap px-2 py-2 hover:text-slate-900 ${className}`}
      onClick={() =>
        setOrden((o) => ({
          campo,
          asc: o.campo === campo ? !o.asc : campo === "producto",
        }))
      }
    >
      {children}
      <span className="ml-1 inline-block w-3 text-marca-700">
        {orden.campo === campo ? (orden.asc ? "▲" : "▼") : ""}
      </span>
    </th>
  );

  return (
    <div className="space-y-4">
      {/* Periodo y sucursal: consultan al servidor */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="text-2xl font-bold">
            Margen de ganancia por producto
          </h1>
          <div className="text-sm text-slate-500">
            Precio de venta, costo y ganancia de cada producto vendido en el
            periodo
          </div>
        </div>
        <Campo etiqueta="Ver">
          <div className="flex h-12 overflow-hidden rounded-lg border-2 border-slate-300">
            {(
              [
                ["mes", "Por mes"],
                ["dia", "Por día"],
              ] as [Modo, string][]
            ).map(([k, t]) => (
              <button
                key={k}
                className={`px-4 ${modo === k ? "bg-marca-600 font-bold text-white" : "bg-white hover:bg-slate-50"}`}
                onClick={() => cambiarModo(k)}
              >
                {t}
              </button>
            ))}
          </div>
        </Campo>
        <Campo etiqueta={modo === "dia" ? "Desde (día)" : "Desde (mes)"}>
          <input
            type={modo === "dia" ? "date" : "month"}
            className={inputCls}
            value={desde}
            onChange={(e) => e.target.value && setDesde(e.target.value)}
          />
        </Campo>
        <Campo etiqueta={modo === "dia" ? "Hasta (día)" : "Hasta (mes)"}>
          <input
            type={modo === "dia" ? "date" : "month"}
            className={inputCls}
            value={hasta}
            onChange={(e) => e.target.value && setHasta(e.target.value)}
          />
        </Campo>
        <Campo etiqueta="Sucursal">
          <select
            className={inputCls}
            value={sucursalId}
            onChange={(e) => setSucursalId(e.target.value)}
          >
            <option value="">Todas / la mía</option>
            {sucursales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <Boton variante="primario" onClick={() => cargar()} disabled={cargando}>
          {cargando ? "Consultando…" : "Consultar"}
        </Boton>
      </div>
      <div className="flex flex-wrap gap-2">
        {atajos(modo).map((a) => {
          const activo = a.desde === desde && a.hasta === hasta;
          return (
            <button
              key={a.t}
              className={`rounded-full border-2 px-4 py-1.5 ${activo ? "border-marca-600 bg-marca-600 text-white" : "border-slate-300 bg-white hover:border-marca-500"}`}
              onClick={() => {
                setDesde(a.desde);
                setHasta(a.hasta);
                cargar(a.desde, a.hasta);
              }}
            >
              {a.t}
            </button>
          );
        })}
      </div>

      {r && (
        <>
          <div className="grid grid-cols-4 gap-3">
            <Tarjeta
              t="Venta"
              v={dinero(tot.venta)}
              sub={
                filtrado
                  ? "Del filtro actual"
                  : `${productos.length} productos vendidos`
              }
            />
            <Tarjeta t="Costo de lo vendido" v={dinero(tot.costo)} />
            <Tarjeta
              t="Ganancia"
              v={dinero(tot.ganancia)}
              tono={tot.ganancia < 0 ? "perdida" : undefined}
            />
            <Tarjeta
              t="Margen sobre la venta"
              v={pct(tot.margen)}
              sub={`Recargo sobre el costo: ${pct(tot.recargo)}`}
            />
          </div>

          {tot.ventaSinCosto > 0 && (
            <div className="rounded-xl bg-amber-50 p-3 text-amber-900">
              <b>! {dinero(tot.ventaSinCosto)}</b> (
              {pct(tot.venta ? (tot.ventaSinCosto / tot.venta) * 100 : 0)} de la
              venta) son de productos <b>sin costo registrado</b>. Esa venta no
              se cuenta en la ganancia ni en el margen.{" "}
              <button
                className="font-bold underline"
                onClick={() => setEstado("sinCosto")}
              >
                Ver cuáles son
              </button>
            </div>
          )}

          {porMes.length > 1 && (
            <div className="rounded-xl bg-white p-4 shadow">
              <h2 className="mb-2 text-lg font-bold">Ganancia por {unidad}</h2>
              <div className="max-h-96 overflow-y-auto">
                <table className="w-full">
                  <thead className="sticky top-0 bg-white text-sm text-slate-500">
                    <tr>
                      <th className="py-1 text-left">{Unidad}</th>
                      <th className="text-right">Venta</th>
                      <th className="text-right">Costo</th>
                      <th className="text-right">Ganancia</th>
                      <th className="text-right">Margen</th>
                      <th className="w-1/3 pl-4" />
                    </tr>
                  </thead>
                  <tbody>
                    {porMes.map((m) => (
                      <tr
                        key={m.periodo}
                        className="border-t"
                        title={`${periodoTexto(m.periodo)}: ganancia ${dinero(m.ganancia)} · margen ${pct(m.margen)}`}
                      >
                        <td className="py-1.5">{periodoTexto(m.periodo)}</td>
                        <td className="text-right">{dinero(m.venta)}</td>
                        <td className="text-right">{dinero(m.costo)}</td>
                        <td
                          className={`text-right font-semibold ${m.ganancia < 0 ? "text-red-700" : ""}`}
                        >
                          {dinero(m.ganancia)}
                        </td>
                        <td className="text-right">{pct(m.margen)}</td>
                        <td className="pl-4">
                          <div className="h-3 rounded-r bg-slate-100">
                            <div
                              className={`h-3 rounded-r ${m.ganancia < 0 ? "bg-red-500" : "bg-marca-500"}`}
                              style={{
                                width: `${(Math.abs(m.ganancia) / maxGanancia) * 100}%`,
                              }}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Filtros sobre la tabla */}
          <div className="flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow">
            <Campo etiqueta="Buscar producto o SKU">
              <input
                className={`${inputCls} w-72`}
                placeholder="Ej. arroz"
                value={buscar}
                onChange={(e) => setBuscar(e.target.value)}
              />
            </Campo>
            <Campo etiqueta="Categoría">
              <select
                className={inputCls}
                value={categoria}
                onChange={(e) => setCategoria(e.target.value)}
              >
                <option value="*">Todas</option>
                {r.categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["todos", "Todos", conteo.todos],
                  ["perdida", "▼ Con pérdida", conteo.perdida],
                  ["bajo", `! Margen bajo (< ${MARGEN_BAJO} %)`, conteo.bajo],
                  ["sinCosto", "? Sin costo", conteo.sinCosto],
                ] as [Estado, string, number][]
              ).map(([k, t, n]) => (
                <button
                  key={k}
                  className={`h-12 rounded-lg border-2 px-3 ${estado === k ? "border-marca-600 bg-marca-600 text-white" : "border-slate-300 bg-white hover:border-marca-500"}`}
                  onClick={() => setEstado(k)}
                >
                  {t} <span className="opacity-75">({n})</span>
                </button>
              ))}
            </div>
            <div className="flex-1" />
            {filtrado && (
              <Boton
                onClick={() => {
                  setBuscar("");
                  setCategoria("*");
                  setEstado("todos");
                }}
              >
                Limpiar filtros
              </Boton>
            )}
            <Boton
              variante="primario"
              onClick={descargarExcel}
              disabled={!visibles.length || descargando}
            >
              {descargando ? "Generando Excel…" : "⬇ Descargar Excel"}
            </Boton>
          </div>

          <div className="overflow-x-auto rounded-xl bg-white shadow">
            <div className="px-4 pt-3 text-sm text-slate-500">
              Mostrando {visibles.length} de {productos.length} productos ·
              Toque una fila para ver el detalle por {unidad} · Toque un título
              para ordenar
            </div>
            <table className="w-full">
              <thead className="text-sm text-slate-500">
                <tr className="border-b">
                  <Th campo="producto" className="pl-4 text-left">
                    Producto
                  </Th>
                  <Th campo="cantidad">Cantidad</Th>
                  <Th campo="precioPromedio">Precio venta</Th>
                  <Th campo="costoPromedio">Precio costo</Th>
                  <Th campo="gananciaUnidad">Gana c/u</Th>
                  <Th campo="venta">Venta total</Th>
                  <Th campo="ganancia">Ganancia</Th>
                  <Th campo="margen">Margen</Th>
                  <Th campo="recargo">Recargo</Th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((p) => {
                  const gu = gananciaUnidad(p);
                  const sinCostoTotal = p.costoPromedio == null;
                  return (
                    <Fragment key={p.id}>
                      <tr
                        className={`cursor-pointer border-t hover:bg-slate-50 ${abierto === p.id ? "bg-slate-50" : ""}`}
                        onClick={() =>
                          setAbierto(abierto === p.id ? null : p.id)
                        }
                      >
                        <td className="py-2 pl-4 pr-2">
                          <div className="font-semibold">{p.producto}</div>
                          <div className="text-xs text-slate-500">
                            {p.sku} · {p.categoria}
                            {p.ventaSinCosto > 0 && !sinCostoTotal && (
                              <span className="ml-1 text-amber-800">
                                · ! parte sin costo
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 text-right">
                          {fmtCantidad(p.cantidad, p.unidad)}
                        </td>
                        <td className="px-2 text-right">
                          {dinero(p.precioPromedio)}
                        </td>
                        <td className="px-2 text-right">
                          {p.costoPromedio == null ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            dinero(p.costoPromedio)
                          )}
                        </td>
                        <td
                          className={`px-2 text-right ${gu != null && gu < 0 ? "font-bold text-red-700" : ""}`}
                        >
                          {gu == null ? "—" : dinero(gu)}
                        </td>
                        <td className="px-2 text-right">{dinero(p.venta)}</td>
                        <td
                          className={`px-2 text-right font-semibold ${p.ganancia < 0 ? "text-red-700" : ""}`}
                        >
                          {sinCostoTotal ? "—" : dinero(p.ganancia)}
                        </td>
                        <td className="px-2 text-right">
                          <MargenEtiqueta
                            margen={p.margen}
                            sinCosto={sinCostoTotal}
                          />
                        </td>
                        <td className="px-2 pr-4 text-right text-slate-600">
                          {pct(p.recargo)}
                        </td>
                      </tr>
                      {abierto === p.id && (
                        <tr className="bg-slate-50">
                          <td colSpan={9} className="px-4 pb-4">
                            <div className="mb-2 text-sm text-slate-600">
                              Precio actual en catálogo:{" "}
                              <b>{dinero(p.precioActual)}</b> · Costo actual:{" "}
                              <b>
                                {p.costoActual > 0
                                  ? dinero(p.costoActual)
                                  : "sin costo"}
                              </b>
                              {p.costoActual > 0 && p.precioActual > 0 && (
                                <>
                                  {" "}
                                  · Margen a precio actual:{" "}
                                  <b>
                                    {pct(
                                      ((p.precioActual - p.costoActual) /
                                        p.precioActual) *
                                        100,
                                    )}
                                  </b>
                                </>
                              )}
                            </div>
                            <table className="w-full rounded-lg bg-white text-sm">
                              <thead className="text-slate-500">
                                <tr>
                                  <th className="px-3 py-1 text-left">
                                    {Unidad}
                                  </th>
                                  <th className="px-3 text-right">Cantidad</th>
                                  <th className="px-3 text-right">
                                    Precio venta
                                  </th>
                                  <th className="px-3 text-right">
                                    Precio costo
                                  </th>
                                  <th className="px-3 text-right">Venta</th>
                                  <th className="px-3 text-right">Costo</th>
                                  <th className="px-3 text-right">Ganancia</th>
                                  <th className="px-3 text-right">Margen</th>
                                </tr>
                              </thead>
                              <tbody>
                                {p.periodos.map((m) => (
                                  <tr key={m.periodo} className="border-t">
                                    <td className="px-3 py-1">
                                      {periodoTexto(m.periodo)}
                                    </td>
                                    <td className="px-3 text-right">
                                      {fmtCantidad(m.cantidad, p.unidad)}
                                    </td>
                                    <td className="px-3 text-right">
                                      {dinero(
                                        m.cantidad ? m.venta / m.cantidad : 0,
                                      )}
                                    </td>
                                    <td className="px-3 text-right">
                                      {m.costo > 0 && m.cantidadConCosto
                                        ? dinero(m.costo / m.cantidadConCosto)
                                        : "—"}
                                    </td>
                                    <td className="px-3 text-right">
                                      {dinero(m.venta)}
                                    </td>
                                    <td className="px-3 text-right">
                                      {m.costo > 0 ? dinero(m.costo) : "—"}
                                    </td>
                                    <td
                                      className={`px-3 text-right ${m.ganancia < 0 ? "font-bold text-red-700" : ""}`}
                                    >
                                      {m.costo > 0 ? dinero(m.ganancia) : "—"}
                                    </td>
                                    <td className="px-3 text-right">
                                      <MargenEtiqueta
                                        margen={m.margen}
                                        sinCosto={m.costo === 0}
                                      />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {!visibles.length && (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-slate-400">
                      {productos.length
                        ? "Ningún producto coincide con los filtros"
                        : "No hay ventas en este periodo"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="text-sm text-slate-500">
            <b>Margen</b> = ganancia ÷ venta (de cada $100 vendidos, cuánto
            queda). <b>Recargo</b> = ganancia ÷ costo (cuánto se le subió al
            precio de compra). Los precios son promedios del periodo, después de
            descuentos y promociones.
          </div>
        </>
      )}
    </div>
  );
}
