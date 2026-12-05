import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { autoScanEnabled, scanPayments } from "@/lib/payment-scan";

// Detección automática de comprobantes: scripts/start.mjs la llama cada ~2 minutos (firmada como ai-tick).
// No toca la cola de IA ni envía mensajes. Se desactiva con PAYMENT_SCAN_AUTO=off.
export async function POST(request: Request) {
  const secret = process.env.AUTH_SECRET;
  const stamp = request.headers.get("x-worker-time") ?? "";
  const signature = request.headers.get("x-worker-signature") ?? "";
  if (!secret || !/^\d{10}$/.test(stamp) || Math.abs(Date.now() / 1000 - Number(stamp)) > 30 || !/^[a-f0-9]{64}$/.test(signature))
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const expected = crypto.createHmac("sha256", secret).update(`payments:${stamp}`).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(signature, "hex")))
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!autoScanEnabled()) return NextResponse.json({ skipped: true });
  try {
    return NextResponse.json(await scanPayments({ limit: 6, budgetMs: 45000 }));
  } catch (error) {
    console.error("[payments-scan]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Escaneo no disponible." }, { status: 500 });
  }
}
