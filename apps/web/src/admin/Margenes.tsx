import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { descargar, get } from "../lib/api";
import { cantidad as fmtCantidad, dinero } from "../lib/config";
import { Boton, Campo, EncabezadoPagina, filaDeslizable, Indicador, inputCls, toast, Vacio } from '../components/ui';
import { IconoDescargar } from '../components/iconos';
import { BotonRapido } from '../components/Periodo';
import { rangosRapidos } from '../lib/fechas';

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

/** Orden de las tarjetas en celular (en computador se ordena tocando los títulos de la tabla) */
const ORDENES: { campo: Orden; asc: boolean; t: string }[] = [
  { campo: "ganancia", asc: false, t: "Mayor ganancia" },
  { campo: "ganancia", asc: true, t: "Menor ganancia" },
  { campo: "margen", asc: false, t: "Mayor margen" },
  { campo: "margen", asc: true, t: "Menor margen" },
  { campo: "gananciaUnidad", asc: false, t: "Más ganancia c/u" },
  { campo: "venta", asc: false, t: "Mayor venta" },
  { campo: "cantidad", asc: false, t: "Más cantidad" },
  { campo: "producto", asc: true, t: "Nombre (A-Z)" },
];

/** Los mismos atajos que en Ventas. Los días sueltos se ven día a día; los meses completos, por mes. */
function atajos(): { t: string; modo: Modo; desde: string; hasta: string }[] {
  const hoy = new Date();
  const mes = (delta: number) =>
    mesIso(new Date(hoy.getFullYear(), hoy.getMonth() + delta, 1));
  return [
    ...rangosRapidos()
      .slice(0, 3)
      .map((a) => ({ ...a, modo: "dia" as Modo })),
    { t: "Este mes", modo: "mes", desde: mes(0), hasta: mes(0) },
    { t: "Mes pasado", modo: "mes", desde: mes(-1), hasta: mes(-1) },
    { t: "Últimos 3 meses", modo: "mes", desde: mes(-2), hasta: mes(0) },
    { t: "Este año", modo: "mes", desde: `${hoy.getFullYear()}-01`, hasta: mes(0) },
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
      <span className="whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-sm text-slate-600">
        ? sin costo
      </span>
    );
  if (margen < 0)
    return (
      <span className="whitespace-nowrap rounded-full bg-red-100 px-2 py-0.5 text-sm font-bold text-red-700">
        ▼ {pct(margen)}
      </span>
    );
  if (margen < MARGEN_BAJO)
    return (
      <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-sm font-bold text-amber-900">
        ! {pct(margen)}
      </span>
    );
  return (
    <span className="whitespace-nowrap rounded-full bg-marca-50 px-2 py-0.5 text-sm font-bold text-marca-800">
      {pct(margen)}
    </span>
  );
}

function PrecioActual({ p }: { p: FilaProducto }) {
  return (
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
  );
}

/** Producto en celular: lo importante a la vista y, al tocarlo, el resto de cifras y sus periodos */
function TarjetaProducto({
  p,
  abierta,
  onTocar,
  unidad,
}: {
  p: FilaProducto;
  abierta: boolean;
  onTocar: () => void;
  unidad: string;
}) {
  const gu = gananciaUnidad(p);
  const sinCosto = p.costoPromedio == null;
  const datos: [string, string, boolean?][] = [
    ["Precio venta", dinero(p.precioPromedio)],
    ["Precio costo", p.costoPromedio == null ? "—" : dinero(p.costoPromedio)],
    ["Gana c/u", gu == null ? "—" : dinero(gu), gu != null && gu < 0],
    ["Recargo", pct(p.recargo)],
  ];
  return (
    <div className={abierta ? "bg-slate-50" : ""}>
      <button
        type="button"
        className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-slate-100"
        aria-expanded={abierta}
        onClick={onTocar}
      >
        <span className="min-w-0 flex-1">
          <span className="block break-words font-semibold">{p.producto}</span>
          <span className="mt-0.5 block text-sm text-slate-500">
            {fmtCantidad(p.cantidad, p.unidad)}
            {p.unidad === "UND" && " und"} · Venta {dinero(p.venta)}
          </span>
          {p.ventaSinCosto > 0 && !sinCosto && (
            <span className="block text-sm text-amber-900">
              ! parte sin costo
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span
            className={`text-lg font-bold leading-6 ${p.ganancia < 0 ? "text-red-700" : ""}`}
          >
            {sinCosto ? "—" : dinero(p.ganancia)}
          </span>
          <MargenEtiqueta margen={p.margen} sinCosto={sinCosto} />
        </span>
      </button>
      {abierta && (
        <div className="px-4 pb-4">
          <dl className="mb-3 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-white p-3">
            {datos.map(([t, v, perdida]) => (
              <div key={t} className="min-w-0">
                <dt className="text-sm text-slate-500">{t}</dt>
                <dd
                  className={`break-words font-semibold ${perdida ? "text-red-700" : ""}`}
                >
                  {v}
                </dd>
              </div>
            ))}
          </dl>
          <PrecioActual p={p} />
          <div className="text-sm text-slate-500">
            {p.sku} · {p.categoria}
          </div>
          {p.periodos.length > 1 && (
            <div className="mt-3 rounded-lg border bg-white">
              <div className="px-3 pt-2 text-sm font-semibold text-slate-600">
                Detalle por {unidad}
              </div>
              <div className="divide-y">
                {p.periodos.map((m) => (
                  <div key={m.periodo} className="px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0">{periodoTexto(m.periodo)}</span>
                      <span
                        className={`shrink-0 font-semibold ${m.ganancia < 0 ? "text-red-700" : ""}`}
                      >
                        {m.costo > 0 ? dinero(m.ganancia) : "—"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-sm text-slate-500">
                      <span className="min-w-0">
                        {fmtCantidad(m.cantidad, p.unidad)}
                        {p.unidad === "UND" && " und"} · Venta {dinero(m.venta)}
                      </span>
                      <MargenEtiqueta
                        margen={m.margen}
                        sinCosto={m.costo === 0}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function Margenes() {
  const [q] = useSearchParams();
  const [inicial] = useState(
    () => atajos().find((a) => a.t === (q.get("periodo") === "hoy" ? "Hoy" : "Este mes"))!,
  );
  const [modo, setModo] = useState<Modo>(inicial.modo);
  const [desde, setDesde] = useState(inicial.desde);
  const [hasta, setHasta] = useState(inicial.hasta);
  const [sucursalId, setSucursalId] = useState("");
  const [sucursales, setSucursales] = useState<any[]>([]);
  const [r, setR] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(false);

  // Filtros sobre el resultado (no vuelven a consultar)
  const [buscar, setBuscar] = useState("");
  const [categoria, setCategoria] = useState("*");
  const [estado, setEstado] = useState<Estado>(
    q.get("ver") === "perdida" ? "perdida" : "todos",
  );
  const [orden, setOrden] = useState<{ campo: Orden; asc: boolean }>({
    campo: "ganancia",
    asc: false,
  });
  const [abierto, setAbierto] = useState<string | null>(null);
  /** Fechas y sucursal desplegadas (solo en celular; en computador siempre se ven) */
  const [verPeriodo, setVerPeriodo] = useState(false);

  const [consultado, setConsultado] = useState<{
    desde: string;
    hasta: string;
    sucursalId: string;
  } | null>(null);
  /** Descarta respuestas atrasadas si se cambia el periodo muy rápido */
  const consulta = useRef(0);
  const cargar = (d = desde, h = hasta, s = sucursalId) => {
    if (d > h) [d, h] = [h, d];
    setDesde(d);
    setHasta(h);
    setCargando(true);
    const n = ++consulta.current;
    get<Respuesta>(`/reportes/margen?desde=${d}&hasta=${h}&sucursalId=${s}`)
      .then((x) => {
        if (n !== consulta.current) return;
        setR(x);
        setConsultado({ desde: d, hasta: h, sucursalId: s });
        setAbierto(null);
      })
      .catch((e) => toast.error(e.message))
      .finally(() => n === consulta.current && setCargando(false));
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
      <EncabezadoPagina titulo="Ganancias" ayuda="Cuánto se ganó: venta sin impuesto menos el costo de cada producto">
        <Campo etiqueta="Ver">
          <div className="flex h-12 overflow-hidden rounded-lg border border-slate-300">
            {(
              [
                ["mes", "Por mes"],
                ["dia", "Por día"],
              ] as [Modo, string][]
            ).map(([k, t]) => (
              <button
                key={k}
                className={`flex-1 whitespace-nowrap px-4 ${modo === k ? "bg-marca-50 font-semibold text-marca-800" : "bg-white hover:bg-slate-50"}`}
                onClick={() => cambiarModo(k)}
              >
                {t}
              </button>
            ))}
          </div>
        </Campo>
        <Boton
          className="md:hidden"
          aria-expanded={verPeriodo}
          onClick={() => setVerPeriodo(!verPeriodo)}
        >
          Filtros {verPeriodo ? "▲" : "▼"}
        </Boton>
        <div
          className={`${verPeriodo ? "max-md:grid" : "max-md:hidden"} w-full grid-cols-2 items-end gap-2 md:contents ${modo === "mes" ? "max-md:[&>label:nth-child(-n+2)]:col-span-2" : ""}`}
        >
          <Campo etiqueta={modo === "dia" ? "Desde (día)" : "Desde (mes)"}>
            <input
              type={modo === "dia" ? "date" : "month"}
              className={inputCls}
              value={desde}
              onChange={(e) => e.target.value && cargar(e.target.value, hasta)}
            />
          </Campo>
          <Campo etiqueta={modo === "dia" ? "Hasta (día)" : "Hasta (mes)"}>
            <input
              type={modo === "dia" ? "date" : "month"}
              className={inputCls}
              value={hasta}
              onChange={(e) => e.target.value && cargar(desde, e.target.value)}
            />
          </Campo>
          {sucursales.length > 1 && <Campo etiqueta="Tienda">
            <select
              className={inputCls}
              value={sucursalId}
              onChange={(e) => {
                setSucursalId(e.target.value);
                cargar(desde, hasta, e.target.value);
              }}
            >
              <option value="">Todas</option>
              {sucursales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          </Campo>}
        </div>
      </EncabezadoPagina>
      <div className={filaDeslizable}>
        {atajos().map((a) => {
          // «Este mes» sigue marcado al verlo día a día
          const activo =
            a.modo === modo
              ? a.desde === desde && a.hasta === hasta
              : a.modo === "mes" &&
                desde === `${a.desde}-01` &&
                hasta === finDeMes(a.hasta);
          return (
            <BotonRapido
              key={a.t}
              activo={activo}
              onClick={() => {
                setModo(a.modo);
                cargar(a.desde, a.hasta);
              }}
            >
              {a.t}
            </BotonRapido>
          );
        })}
        {cargando && <span className="self-center whitespace-nowrap text-sm text-slate-500">Consultando…</span>}
      </div>

      {r && (
        <>
          {consultado && (
            <div className="text-sm text-slate-600 md:hidden">
              {periodoTexto(consultado.desde)}
              {consultado.hasta !== consultado.desde &&
                ` a ${periodoTexto(consultado.hasta)}`}
              {consultado.sucursalId &&
                ` · ${sucursales.find((s) => s.id === consultado.sucursalId)?.nombre ?? ""}`}
            </div>
          )}
          {/* En celular, primero la ganancia y el margen */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Indicador
              className="max-md:order-3"
              t="Venta"
              v={dinero(tot.venta)}
              sub={
                filtrado
                  ? "Del filtro actual"
                  : `${productos.length} productos vendidos`
              }
            />
            <Indicador
              className="max-md:order-4"
              t="Costo de lo vendido"
              v={dinero(tot.costo)}
            />
            <Indicador
              className="max-md:order-1"
              t="Ganancia"
              v={dinero(tot.ganancia)}
              tono={tot.ganancia < 0 ? "perdida" : undefined}
            />
            <Indicador
              className="max-md:order-2"
              t="Margen sobre la venta"
              v={pct(tot.margen)}
              sub={`Recargo sobre el costo: ${pct(tot.recargo)}`}
            />
          </div>

          {tot.ventaSinCosto > 0 && (
            <div className="rounded-xl bg-amber-50 p-3 text-amber-900">
              <b>{dinero(tot.ventaSinCosto)}</b> (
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
            <div className="rounded-xl border bg-white p-4">
              <h2 className="mb-2 text-lg font-bold">Ganancia por {unidad}</h2>
              <div className="max-h-96 divide-y overflow-y-auto md:hidden">
                {porMes.map((m) => (
                  <div key={m.periodo} className="py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0">{periodoTexto(m.periodo)}</span>
                      <span className="shrink-0">
                        <b className={m.ganancia < 0 ? "text-red-700" : ""}>
                          {dinero(m.ganancia)}
                        </b>{" "}
                        <span className="text-sm text-slate-600">
                          {pct(m.margen)}
                        </span>
                      </span>
                    </div>
                    <div className="my-1 h-2 rounded-r bg-slate-100">
                      <div
                        className={`h-2 rounded-r ${m.ganancia < 0 ? "bg-red-500" : "bg-marca-500"}`}
                        style={{
                          width: `${(Math.abs(m.ganancia) / maxGanancia) * 100}%`,
                        }}
                      />
                    </div>
                    <div className="text-sm text-slate-500">
                      Venta {dinero(m.venta)} · Costo {dinero(m.costo)}
                    </div>
                  </div>
                ))}
              </div>
              <div className="max-h-96 overflow-auto max-md:hidden">
                <table className="w-full whitespace-nowrap [&_td+td]:pl-4 [&_th+th]:pl-4">
                  <thead className="sticky top-0 bg-white text-sm text-slate-500">
                    <tr>
                      <th className="py-1 text-left">{Unidad}</th>
                      <th className="text-right">Venta</th>
                      <th className="text-right">Costo</th>
                      <th className="text-right">Ganancia</th>
                      <th className="text-right">Margen</th>
                      <th className="w-1/3 max-sm:hidden" />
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
                        <td className="max-sm:hidden">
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
          <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4">
            <div className="max-md:w-full">
              <Campo etiqueta="Buscar producto o código">
                <input
                  className={`${inputCls} w-full md:w-72`}
                  placeholder="Ej. arroz"
                  value={buscar}
                  onChange={(e) => setBuscar(e.target.value)}
                />
              </Campo>
            </div>
            <div className="min-w-0 max-md:flex-1">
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
            </div>
            <div className="min-w-0 flex-1 lg:hidden">
              <Campo etiqueta="Ordenar por">
                <select
                  className={inputCls}
                  value={ORDENES.findIndex(
                    (o) => o.campo === orden.campo && o.asc === orden.asc,
                  )}
                  onChange={(e) => {
                    const { campo, asc } = ORDENES[Number(e.target.value)];
                    setOrden({ campo, asc });
                  }}
                >
                  {/* Orden elegido en la tabla que no está en la lista (al girar la tableta) */}
                  <option value={-1} hidden>
                    Otro
                  </option>
                  {ORDENES.map((o, i) => (
                    <option key={o.t} value={i}>
                      {o.t}
                    </option>
                  ))}
                </select>
              </Campo>
            </div>
            <div className={`${filaDeslizable} max-md:w-[calc(100%+2rem)]`}>
              {(
                [
                  ["todos", "Todos", conteo.todos],
                  ["perdida", "Con pérdida", conteo.perdida],
                  ["bajo", `Margen bajo (< ${MARGEN_BAJO} %)`, conteo.bajo],
                  ["sinCosto", "Sin costo", conteo.sinCosto],
                ] as [Estado, string, number][]
              ).map(([k, t, n]) => (
                <button
                  key={k}
                  className={`h-12 rounded-lg border px-3 ${estado === k ? "border-marca-600 bg-marca-50 font-semibold text-marca-800" : "border-slate-300 bg-white hover:bg-slate-50"}`}
                  onClick={() => setEstado(k)}
                >
                  {t} <span className="opacity-75">({n})</span>
                </button>
              ))}
            </div>
            <div className="flex-1 max-md:hidden" />
            {filtrado && (
              <Boton
                className="max-md:flex-1"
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
              className="max-md:flex-1"
              icono={IconoDescargar}
              onClick={descargarExcel}
              disabled={!visibles.length || descargando}
            >
              {descargando ? "Generando Excel…" : "Descargar Excel"}
            </Boton>
          </div>

          <div className="overflow-x-auto rounded-xl border bg-white">
            <div className="px-4 pt-3 text-sm text-slate-500">
              Mostrando {visibles.length} de {productos.length} productos ·{" "}
              <span className="lg:hidden">Toque uno para ver el detalle</span>
              <span className="max-lg:hidden">
                Toque una fila para ver el detalle por {unidad} · Toque un
                título para ordenar
              </span>
            </div>
            <div className="mt-2 divide-y border-t lg:hidden">
              {visibles.map((p) => (
                <TarjetaProducto
                  key={p.id}
                  p={p}
                  unidad={unidad}
                  abierta={abierto === p.id}
                  onTocar={() => setAbierto(abierto === p.id ? null : p.id)}
                />
              ))}
              {!visibles.length && (
                <Vacio>
                  {productos.length
                    ? "Ningún producto coincide con los filtros"
                    : "No hay ventas en este periodo"}
                </Vacio>
              )}
            </div>
            <table className="w-full max-lg:hidden">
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
                              <span className="ml-1 text-amber-900">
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
                            <span className="text-slate-500">—</span>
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
                            <PrecioActual p={p} />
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
                    <td colSpan={9} className="py-6 text-center text-slate-500">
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
