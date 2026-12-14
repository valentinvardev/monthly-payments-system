import "server-only";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { refreshMpConnection } from "@/lib/mercadoPago";
import { MpConnectionAlertEmail } from "@/emails/MpConnectionAlertEmail";

// El access token de Mercado Pago dura 180 días. Antes se renovaba recién
// cuando un cliente intentaba pagar con el token ya vencido: si esa
// renovación fallaba, el primero en enterarse era el cliente. Ahora el
// cron diario renueva con margen y avisa al admin si no puede.

const DAY_MS = 24 * 60 * 60 * 1000;

// Con cuánta anticipación se empieza a intentar la renovación. Da unas
// tres semanas de reintentos diarios antes de que haga falta avisar.
export const MP_RENEW_AHEAD_DAYS = 30;
// Si a esta altura el token sigue sin renovarse, se avisa al admin.
export const MP_ALERT_AHEAD_DAYS = 7;
// No más de un aviso por día, venga del cron o de un pago que falló.
const ALERT_COOLDOWN_MS = 20 * 60 * 60 * 1000;

export type MpHealthState =
  | "not_connected" // nunca se conectó: no es un problema, es una decisión
  | "ok"
  | "renewed" // el chequeo renovó el token en esta corrida
  | "expiring" // faltan pocos días y la renovación automática no anda
  | "broken"; // Mercado Pago ya rechaza el token: no se puede cobrar

export type MpHealth = {
  state: MpHealthState;
  daysLeft: number | null;
  expiresAt: Date | null;
  detail?: string;
};

export function daysUntil(date: Date | null, now = Date.now()): number | null {
  if (!date) return null;
  return Math.floor((date.getTime() - now) / DAY_MS);
}

// "valid" / "invalid" sólo cuando Mercado Pago contesta algo concluyente.
// Un timeout o un 5xx es "unknown": no alcanza para alarmar a nadie.
async function probeToken(accessToken: string): Promise<"valid" | "invalid" | "unknown"> {
  try {
    const res = await fetch("https://api.mercadopago.com/users/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return "valid";
    if (res.status === 401 || res.status === 403) return "invalid";
    return "unknown";
  } catch {
    return "unknown";
  }
}

// Renueva el token si está cerca de vencer y verifica contra Mercado Pago
// que el que quedó guardado sirva. No manda mails: eso es de
// notifyMpProblem, así se puede llamar desde donde haga falta.
export async function checkMpConnection(): Promise<MpHealth> {
  const conn = await prisma.mercadoPagoConnection.findFirst({
    orderBy: { updatedAt: "desc" },
  });
  if (!conn) return { state: "not_connected", daysLeft: null, expiresAt: null };

  let accessToken = conn.accessToken;
  let expiresAt = conn.expiresAt;
  let renewed = false;
  let refreshError: string | undefined;

  const tryRefresh = async () => {
    try {
      accessToken = await refreshMpConnection(conn);
      const fresh = await prisma.mercadoPagoConnection.findUnique({
        where: { id: conn.id },
        select: { expiresAt: true },
      });
      expiresAt = fresh?.expiresAt ?? null;
      renewed = true;
      refreshError = undefined;
    } catch (e) {
      refreshError = (e as Error).message;
    }
  };

  const initialDaysLeft = daysUntil(expiresAt);
  if (initialDaysLeft !== null && initialDaysLeft <= MP_RENEW_AHEAD_DAYS) {
    await tryRefresh();
  }

  let probe = await probeToken(accessToken);
  // Token rechazado sin que la fecha lo anticipara (lo revocaron desde la
  // cuenta de MP, por ejemplo): una renovación todavía puede salvarlo.
  if (probe === "invalid" && !renewed && refreshError === undefined) {
    await tryRefresh();
    if (renewed) probe = await probeToken(accessToken);
  }

  const daysLeft = daysUntil(expiresAt);

  if (probe === "invalid" || (daysLeft !== null && daysLeft < 0)) {
    return {
      state: "broken",
      daysLeft,
      expiresAt,
      detail: refreshError ?? "Mercado Pago rechaza el token guardado.",
    };
  }
  if (refreshError && daysLeft !== null && daysLeft <= MP_ALERT_AHEAD_DAYS) {
    return { state: "expiring", daysLeft, expiresAt, detail: refreshError };
  }
  return { state: renewed ? "renewed" : "ok", daysLeft, expiresAt };
}

export type MpProblem =
  | { reason: "expiring"; daysLeft: number; detail?: string }
  | { reason: "broken"; detail?: string }
  // Un cliente tocó «Pagar con Mercado Pago» y no se pudo armar el cobro.
  | { reason: "checkout_failed"; detail?: string; clientName?: string };

// Avisa al admin por mail, como mucho una vez por día. Devuelve true si
// mandó el aviso en esta llamada.
export async function notifyMpProblem(problem: MpProblem): Promise<boolean> {
  const recent = await prisma.emailLog.findFirst({
    where: {
      kind: "MP_CONNECTION_ALERT",
      error: null,
      sentAt: { gte: new Date(Date.now() - ALERT_COOLDOWN_MS) },
    },
    select: { id: true },
  });
  if (recent) return false;

  const subject =
    problem.reason === "expiring"
      ? `Mercado Pago: la conexión vence en ${problem.daysLeft} ${problem.daysLeft === 1 ? "día" : "días"}`
      : problem.reason === "broken"
        ? "Mercado Pago: la conexión venció y no se puede cobrar"
        : "Mercado Pago: un cliente no pudo pagar";

  const res = await sendEmail({
    kind: "MP_CONNECTION_ALERT",
    to: env.ADMIN_EMAIL,
    subject,
    template: MpConnectionAlertEmail({
      problem,
      reconnectUrl: `${env.APP_URL.replace(/\/+$/, "")}/dashboard/payment-methods`,
    }),
  });
  return res.ok;
}

// Lo que corre el cron: chequea, renueva si puede y avisa si no.
export async function runMpHealthCheck(): Promise<MpHealth & { alerted: boolean }> {
  const health = await checkMpConnection();
  let alerted = false;
  if (health.state === "broken") {
    alerted = await notifyMpProblem({ reason: "broken", detail: health.detail });
  } else if (health.state === "expiring") {
    alerted = await notifyMpProblem({
      reason: "expiring",
      daysLeft: Math.max(0, health.daysLeft ?? 0),
      detail: health.detail,
    });
  }
  return { ...health, alerted };
}
