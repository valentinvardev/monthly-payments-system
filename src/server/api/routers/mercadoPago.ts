import { revalidatePath } from "next/cache";
import { adminProcedure, createTRPCRouter } from "@/server/api/trpc";
import { env } from "@/lib/env";
import { daysUntil, MP_ALERT_AHEAD_DAYS } from "@/lib/mercadoPagoHealth";

export const mercadoPagoRouter = createTRPCRouter({
  getConnection: adminProcedure.query(async ({ ctx }) => {
    const conn = await ctx.prisma.mercadoPagoConnection.findUnique({
      where: { userId: ctx.user.id },
      select: {
        id: true,
        mpUserId: true,
        mpEmail: true,
        mpNickname: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const configured = Boolean(env.MERCADOPAGO_CLIENT_ID && env.MERCADOPAGO_CLIENT_SECRET);
    // Se calcula acá y no en el cliente para que el render del server y
    // el del navegador no difieran por el reloj.
    const daysLeft = daysUntil(conn?.expiresAt ?? null);
    const health: "ok" | "expiring" | "expired" =
      daysLeft === null
        ? "ok"
        : daysLeft < 0
          ? "expired"
          : daysLeft <= MP_ALERT_AHEAD_DAYS
            ? "expiring"
            : "ok";
    return { connection: conn, configured, health, daysLeft };
  }),

  disconnect: adminProcedure.mutation(async ({ ctx }) => {
    await ctx.prisma.mercadoPagoConnection.deleteMany({
      where: { userId: ctx.user.id },
    });
    revalidatePath("/dashboard/payment-methods");
    return { ok: true };
  }),
});
