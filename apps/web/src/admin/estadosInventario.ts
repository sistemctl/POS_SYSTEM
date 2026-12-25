/** Filtros por estado de un producto (Inventario e Inicio cuentan igual). `costo`: solo para quien puede ver costos. */
export const ESTADOS: { id: string; texto: string; costo?: boolean; cumple: (p: any) => boolean }[] = [
  { id: '', texto: 'Todos los productos', cumple: () => true },
  { id: 'reponer', texto: 'Por reponer', cumple: (p) => p.bajoMinimo },
  { id: 'hay', texto: 'Con existencia', cumple: (p) => Number(p.stock) > 0 },
  { id: 'agotado', texto: 'Agotados (en cero)', cumple: (p) => Number(p.stock) === 0 },
  { id: 'negativo', texto: 'Existencia negativa', cumple: (p) => Number(p.stock) < 0 },
  { id: 'sincosto', texto: 'Sin costo', costo: true, cumple: (p) => Number(p.costo) <= 0 },
  { id: 'revisar', texto: 'Costo mayor que el precio', costo: true, cumple: (p) => Number(p.costo) > Number(p.precio) },
];
