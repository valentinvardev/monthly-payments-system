-- El id de pago de Mercado Pago no puede repetirse. El webhook ya lo evita
-- con un advisory lock; el índice único es la garantía de la base. Reemplaza
-- al índice común que había sobre la misma columna.
-- DropIndex
DROP INDEX "Payment_externalId_idx";

-- CreateIndex
CREATE UNIQUE INDEX "Payment_externalId_key" ON "Payment"("externalId");
