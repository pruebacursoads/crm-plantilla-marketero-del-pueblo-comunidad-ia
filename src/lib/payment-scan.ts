import { db } from "@/lib/database";
import { geminiJson } from "@/lib/gemini";
import { detectPaymentText, parseReceipt, RECEIPT_PROMPT } from "@/lib/payment-receipt";

// Escaneo de pagos en los chats. SOLO LECTURA de los mensajes: no responde a nadie, no cambia el modo IA/asesor
// ni el filtro AI_TEST_PHONE. Guarda lo detectado en payment_detections para que alguien lo confirme en /payments.
// YCloud conserva las imágenes ~7 días: las más antiguas se marcan EXPIRED sin intentar descargarlas.

const MEDIA_DAYS = 7;
const MAX_ATTEMPTS = 3;
let running: Promise<ScanResult> | null = null;

export type ScanResult = { scanned: number; payments: number; errors: number; expired: number; texts: number; remaining: number; busy?: boolean };

async function download(url: string) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const parsed = new URL(url);
  if (!apiKey || parsed.protocol !== "https:" || parsed.hostname !== "api.ycloud.com" || !parsed.pathname.startsWith("/v2/whatsapp/media/download/"))
    return { error: "Imagen sin enlace válido de YCloud." as const };
  const response = await fetch(parsed, { headers: { "X-API-Key": apiKey }, redirect: "manual", signal: AbortSignal.timeout(15000) });
  if (response.status === 404 || response.status === 410) return { expired: true as const };
  const mimeType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!response.ok) return { error: `YCloud respondió ${response.status}.` };
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mimeType)) return { error: `Formato no soportado (${mimeType || "desconocido"}).` };
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) return { error: "Imagen vacía o demasiado grande." };
  return { inlineData: { mimeType, data: bytes.toString("base64") } };
}

type Row = { id: string; conversationId: string; mediaUrl: string | null };

async function scanOne(row: Row) {
  const sql = db();
  const save = (values: { result: string; amount?: number | null; currency?: string | null; method?: string | null; operationCode?: string | null; payerName?: string | null; receiptAt?: string | null; confidence?: number | null; error?: string | null; model?: string | null }) => sql`
    INSERT INTO payment_detections(message_id, conversation_id, source, result, signal, amount_pen, currency, method, operation_code, payer_name, receipt_at, confidence, error, model)
    VALUES (${row.id}, ${row.conversationId}, 'IMAGE', ${values.result}, ${values.result === "PAYMENT" ? "RECEIPT" : null}, ${values.amount ?? null}, ${values.currency ?? null},
      ${values.method ?? null}, ${values.operationCode ?? null}, ${values.payerName ?? null}, ${values.receiptAt ?? null}, ${values.confidence ?? null}, ${values.error ?? null}, ${values.model ?? null})
    ON CONFLICT (message_id) DO UPDATE SET result=EXCLUDED.result, signal=EXCLUDED.signal, amount_pen=EXCLUDED.amount_pen, currency=EXCLUDED.currency,
      method=EXCLUDED.method, operation_code=EXCLUDED.operation_code, payer_name=EXCLUDED.payer_name, receipt_at=EXCLUDED.receipt_at,
      confidence=EXCLUDED.confidence, error=EXCLUDED.error, model=EXCLUDED.model, attempts=payment_detections.attempts+1, scanned_at=now()
    WHERE payment_detections.review_status='PENDING'`;
  try {
    if (!row.mediaUrl) { await save({ result: "ERROR", error: "El mensaje no guardó el enlace de la imagen." }); return "ERROR"; }
    const media = await download(row.mediaUrl);
    if ("expired" in media) { await save({ result: "EXPIRED", error: "YCloud ya no tiene la imagen (más de 7 días)." }); return "EXPIRED"; }
    if ("error" in media) { await save({ result: "ERROR", error: media.error }); return "ERROR"; }
    const response = await geminiJson([{ text: RECEIPT_PROMPT }, { inlineData: media.inlineData }],
      { maxOutputTokens: 500, conversationId: row.conversationId, model: process.env.PAYMENT_SCAN_MODEL || undefined });
    const receipt = parseReceipt(response.data);
    await save({ result: receipt.isPayment ? "PAYMENT" : "NOT_PAYMENT", amount: receipt.amount, currency: receipt.isPayment ? receipt.currency : null, method: receipt.method,
      operationCode: receipt.operationCode, payerName: receipt.payerName, receiptAt: receipt.receiptAt, confidence: receipt.confidence, model: response.model });
    return receipt.isPayment ? "PAYMENT" : "NOT_PAYMENT";
  } catch (error) {
    await save({ result: "ERROR", error: (error instanceof Error ? error.message : "Error al analizar la imagen.").slice(0, 300) }).catch(() => {});
    return "ERROR";
  }
}

// Menciones de pago en texto: sin IA (costo cero). Se revisa cada mensaje una sola vez.
export async function syncTextSignals(limit = 3000) {
  const sql = db();
  const rows = await sql`SELECT m.id::text AS id, m.conversation_id::text AS "conversationId", m.body FROM messages m
    WHERE m.direction='INBOUND' AND m.content_type='text' AND m.body ~* '(yape|plin|pagad|pagu|pague|transfer|deposit|abon|captura|comprobante|voucher|numero|número)'
      AND NOT EXISTS (SELECT 1 FROM payment_detections d WHERE d.message_id=m.id)
    ORDER BY m.created_at DESC LIMIT ${limit}`;
  let found = 0;
  for (const row of rows) {
    const signal = detectPaymentText(row.body ? String(row.body) : null);
    if (signal) found += 1;
    await sql`INSERT INTO payment_detections(message_id, conversation_id, source, result, signal, amount_pen, currency, method, confidence)
      VALUES (${row.id}, ${row.conversationId}, 'TEXT', ${signal ? "PAYMENT" : "NOT_PAYMENT"}, ${signal?.kind ?? null}, ${signal?.amount ?? null},
        ${signal ? "PEN" : null}, ${signal?.method ?? null}, ${signal ? (signal.kind === "DONE" ? 0.7 : 0.35) : null})
      ON CONFLICT (message_id) DO NOTHING`;
  }
  return found;
}

async function run(limit: number, budgetMs: number): Promise<ScanResult> {
  const sql = db();
  const started = Date.now();
  const texts = await syncTextSignals();
  // Imágenes vencidas: se registran para contarlas, sin descargar.
  const expired = await sql`INSERT INTO payment_detections(message_id, conversation_id, source, result, error)
    SELECT m.id, m.conversation_id, 'IMAGE', 'EXPIRED', 'YCloud ya no tiene la imagen (más de 7 días).' FROM messages m
    WHERE m.direction='INBOUND' AND m.content_type='image' AND m.created_at < now() - make_interval(days => ${MEDIA_DAYS})
      AND NOT EXISTS (SELECT 1 FROM payment_detections d WHERE d.message_id=m.id)
    ON CONFLICT (message_id) DO NOTHING RETURNING message_id`;
  // Primero las más antiguas dentro de la ventana: son las que vencen antes.
  const pending = await sql`SELECT m.id::text AS id, m.conversation_id::text AS "conversationId", m.media_url AS "mediaUrl" FROM messages m
    LEFT JOIN payment_detections d ON d.message_id=m.id
    WHERE m.direction='INBOUND' AND m.content_type='image' AND m.created_at >= now() - make_interval(days => ${MEDIA_DAYS})
      AND (d.message_id IS NULL OR (d.result='ERROR' AND d.review_status='PENDING' AND d.attempts < ${MAX_ATTEMPTS} AND d.scanned_at < now() - interval '10 minutes'))
    ORDER BY m.created_at ASC LIMIT ${limit}`;
  const result: ScanResult = { scanned: 0, payments: 0, errors: 0, expired: expired.length, texts, remaining: 0 };
  const queue = pending.map((row) => ({ id: String(row.id), conversationId: String(row.conversationId), mediaUrl: row.mediaUrl ? String(row.mediaUrl) : null }));
  const worker = async () => {
    while (queue.length && Date.now() - started < budgetMs) {
      const row = queue.shift()!;
      const outcome = await scanOne(row);
      result.scanned += 1;
      if (outcome === "PAYMENT") result.payments += 1;
      else if (outcome === "ERROR") result.errors += 1;
      else if (outcome === "EXPIRED") result.expired += 1;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const left = await sql`SELECT count(*)::int AS n FROM messages m LEFT JOIN payment_detections d ON d.message_id=m.id
    WHERE m.direction='INBOUND' AND m.content_type='image' AND m.created_at >= now() - make_interval(days => ${MEDIA_DAYS})
      AND (d.message_id IS NULL OR (d.result='ERROR' AND d.review_status='PENDING' AND d.attempts < ${MAX_ATTEMPTS} AND d.scanned_at < now() - interval '10 minutes'))`;
  result.remaining = Number(left[0]?.n ?? 0);
  return result;
}

// Un solo escaneo a la vez por proceso (el botón y el trabajo automático no se pisan).
export async function scanPayments(options: { limit?: number; budgetMs?: number } = {}): Promise<ScanResult> {
  if (running) return { scanned: 0, payments: 0, errors: 0, expired: 0, texts: 0, remaining: -1, busy: true };
  running = run(options.limit ?? 12, options.budgetMs ?? 40000);
  try { return await running; } finally { running = null; }
}

export const autoScanEnabled = () => (process.env.PAYMENT_SCAN_AUTO ?? "on").toLowerCase() !== "off";
