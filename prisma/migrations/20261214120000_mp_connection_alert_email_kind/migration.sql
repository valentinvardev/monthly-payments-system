-- AlterEnum
-- Aviso al admin cuando la conexión con Mercado Pago está por vencer, ya
-- venció o un cliente no pudo pagar. Tiene su propio tipo en EmailLog
-- porque de ahí sale el «no más de un aviso por día».
ALTER TYPE "EmailKind" ADD VALUE 'MP_CONNECTION_ALERT';
