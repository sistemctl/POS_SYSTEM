-- AlterTable: productos que por sí solos no necesitan recibo impreso (true = imprime, como hasta ahora)
ALTER TABLE "Producto" ADD COLUMN     "imprimirRecibo" BOOLEAN NOT NULL DEFAULT true;
