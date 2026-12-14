import { Button, Section, Text } from "@react-email/components";
import { EmailShell, MONO_STACK, styles } from "./_shell";
import type { MpProblem } from "@/lib/mercadoPagoHealth";

// Aviso interno para el admin: la conexión con Mercado Pago está por
// vencer, ya venció, o un cliente acaba de chocar con ella.
export function MpConnectionAlertEmail({
  problem,
  reconnectUrl,
}: {
  problem: MpProblem;
  reconnectUrl: string;
}) {
  const copy = text(problem);

  return (
    <EmailShell preview={copy.title}>
      <Text style={styles.h1}>{copy.title}</Text>
      <Text style={styles.p}>{copy.body}</Text>
      <Section style={problem.reason === "expiring" ? styles.callout : styles.calloutDanger}>
        <Text style={styles.metaLabel}>Qué hacer</Text>
        <Text style={styles.metaValue}>
          Entrá a Métodos de pago y tocá <strong style={{ color: "#fff" }}>Reconectar</strong>.
          Mercado Pago te pide autorizar de nuevo y la conexión queda renovada por 180 días.
          Lleva menos de un minuto.
        </Text>
      </Section>
      <Section style={{ margin: "22px 0 18px" }}>
        <Button href={reconnectUrl} style={styles.button}>
          Reconectar Mercado Pago →
        </Button>
      </Section>
      {problem.detail && (
        <Text style={{ ...styles.small, fontFamily: MONO_STACK, wordBreak: "break-word" }}>
          Detalle técnico: {problem.detail.slice(0, 400)}
        </Text>
      )}
    </EmailShell>
  );
}

function text(problem: MpProblem): { title: string; body: string } {
  switch (problem.reason) {
    case "expiring":
      return {
        title:
          problem.daysLeft <= 0
            ? "La conexión con Mercado Pago vence hoy"
            : `La conexión con Mercado Pago vence en ${problem.daysLeft} ${
                problem.daysLeft === 1 ? "día" : "días"
              }`,
        body: "El sistema intentó renovarla solo y Mercado Pago no lo dejó. Si vence sin renovarse, tus clientes no van a poder pagar con Mercado Pago desde el portal.",
      };
    case "broken":
      return {
        title: "La conexión con Mercado Pago venció",
        body: "Mercado Pago ya no acepta el token guardado y la renovación automática falló. Hasta que reconectes, el botón «Pagar con Mercado Pago» del portal le da error a tus clientes. Transferencia y cripto siguen funcionando.",
      };
    case "checkout_failed":
      return {
        title: "Un cliente no pudo pagar con Mercado Pago",
        body: `${problem.clientName ?? "Un cliente"} tocó «Pagar con Mercado Pago» y no se pudo armar el cobro. Lo más probable es que la conexión haya vencido o la hayan revocado desde la cuenta de Mercado Pago.`,
      };
  }
}
