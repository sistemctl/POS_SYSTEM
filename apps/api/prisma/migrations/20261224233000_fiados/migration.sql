-- Abonos de los clientes a sus fiados. La deuda no se guarda: es lo fiado en ventas vigentes menos los abonos vigentes.
CREATE TABLE "Abono" (
    "id" UUID NOT NULL,
    "sucursalId" UUID NOT NULL,
    "turnoId" UUID NOT NULL,
    "clienteId" UUID NOT NULL,
    "metodo" TEXT NOT NULL,
    "monto" DECIMAL(12,2) NOT NULL,
    "usuarioId" UUID NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "anuladoEn" TIMESTAMP(3),
    "anuladoPorId" UUID,
    CONSTRAINT "Abono_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Abono_clienteId_idx" ON "Abono"("clienteId");
CREATE INDEX "Venta_clienteId_idx" ON "Venta"("clienteId");
ALTER TABLE "Abono" ADD CONSTRAINT "Abono_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
