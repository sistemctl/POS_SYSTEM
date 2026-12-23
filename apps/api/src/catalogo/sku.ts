import { Tx } from '../prisma/prisma.service';

/**
 * Reserva `n` códigos internos consecutivos (P00001, P00002…). Incluye productos eliminados porque el SKU
 * es único en toda la tabla. El bloqueo (hasta el fin de la transacción) evita que dos altas simultáneas
 * reciban el mismo número.
 */
export async function reservarSkus(tx: Tx, n: number): Promise<string[]> {
  if (n <= 0) return [];
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('producto_sku_auto'))`;
  const [r] = await tx.$queryRaw<{ max: number | null }[]>`
    SELECT MAX(CAST(SUBSTRING(sku FROM 2) AS INTEGER)) AS max
    FROM "Producto" WHERE sku ~ '^P[0-9]{1,9}$'`;
  const desde = Number(r?.max ?? 0) + 1;
  return Array.from({ length: n }, (_, i) => `P${String(desde + i).padStart(5, '0')}`);
}

export async function siguienteSku(tx: Tx): Promise<string> {
  return (await reservarSkus(tx, 1))[0];
}
