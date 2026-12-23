-- CreateTable
CREATE TABLE "AjusteRemoto" (
    "id" UUID NOT NULL,
    "sucursalId" UUID NOT NULL,
    "productoId" UUID NOT NULL,
    "contado" DECIMAL(12,3) NOT NULL,
    "motivo" TEXT,
    "usuarioId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AjusteRemoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AjusteRemoto_updatedAt_id_idx" ON "AjusteRemoto"("updatedAt", "id");

-- CreateIndex
CREATE INDEX "AjusteRemoto_sucursalId_productoId_idx" ON "AjusteRemoto"("sucursalId", "productoId");
