/** Fecha local AAAA-MM-DD. toISOString() da la fecha UTC, que desde las 19:00 (UTC-5) ya es el día siguiente. */
export const diaIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Hoy más (o menos) unos días */
export const diaRelativo = (delta: number) => {
  const h = new Date();
  return new Date(h.getFullYear(), h.getMonth(), h.getDate() + delta);
};

export interface RangoRapido {
  t: string;
  desde: string;
  hasta: string;
}

/** Los mismos atajos de fecha en todos los informes. La semana empieza el lunes. */
export function rangosRapidos(): RangoRapido[] {
  const h = new Date();
  const hoy = diaIso(h);
  return [
    { t: 'Hoy', desde: hoy, hasta: hoy },
    { t: 'Ayer', desde: diaIso(diaRelativo(-1)), hasta: diaIso(diaRelativo(-1)) },
    { t: 'Esta semana', desde: diaIso(diaRelativo(-((h.getDay() + 6) % 7))), hasta: hoy },
    { t: 'Este mes', desde: diaIso(new Date(h.getFullYear(), h.getMonth(), 1)), hasta: hoy },
    { t: 'Mes pasado', desde: diaIso(new Date(h.getFullYear(), h.getMonth() - 1, 1)), hasta: diaIso(new Date(h.getFullYear(), h.getMonth(), 0)) },
  ];
}
