-- Un producto se puede vender por unidad y por caja. La existencia y el costo siempre son por unidad.
ALTER TABLE "Producto" ADD COLUMN "unidadesPorCaja" INTEGER,
ADD COLUMN "precioCaja" DECIMAL(12,2),
ADD COLUMN "codigoCaja" TEXT;
-- Unidades que lleva cada cantidad vendida: 1 = por unidad, 36 = una caja de 36
ALTER TABLE "VentaDetalle" ADD COLUMN "factor" INTEGER NOT NULL DEFAULT 1;
