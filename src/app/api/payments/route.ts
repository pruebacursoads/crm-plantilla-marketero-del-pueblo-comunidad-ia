import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { parseSaleInput } from "@/lib/sales-input";
import { aiApiKey } from "@/lib/llm";
import { autoScanEnabled, scanPayments, syncTextSignals } from "@/lib/payment-scan";

// Pagos detectados en los chats (comprobantes en imagen + menciones de pago en texto).
// GET: lista y totales (sin IA). POST: "scan" analiza imágenes pendientes; "confirm" crea la venta PAGADA;
// "dismiss"/"reopen" marcan la revisión. Solo administradores.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METHOD_LABEL: Record<string, string> = { YAPE: "Yape", PLIN: "Plin", TRANSFERENCIA: "transferencia", EFECTIVO: "efectivo", OTRO: "otro medio" };

function range(request: NextRequest) {
  const parse = (value: string | null, fallback: number) => { const date = value ? new Date(value) : new Date(fallback); return Number.isNaN(date.getTime()) ? new Date(fallback) : date; };
  const to = parse(request.nextUrl.searchParams.get("to"), Date.now());
  const from = parse(request.nextUrl.searchParams.get("from"), Date.now() - 29 * 86400000);
  return { from: from.toISOString(), to: to.toISOString(), invalid: from > to || to.getTime() - from.getTime() > 370 * 86400000 };
}

async function admin(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { denied: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { denied: NextResponse.json({ error: "Los pagos detectados están disponibles solo para administradores." }, { status: 403 }) };
  return { user };
}

export async function GET(request: NextRequest) {
  const { denied } = await admin(request); if (denied) return denied;
  const { from, to, invalid } = range(request);
  if (invalid) return NextResponse.json({ error: "Revisa las fechas: la inicial debe ser anterior y el periodo máximo es un año." }, { status: 400 });
  const sql = db();
  // Las menciones de pago en texto no usan IA: se ponen al día en cada consulta.
  await syncTextSignals().catch((error) => console.error("[payments-text]", error instanceof Error ? error.message : error));
  const [images, detections, expiredChats, sales] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE m.created_at >= now() - interval '7 days')::int AS "inWindow",
        count(d.message_id) FILTER (WHERE d.result IN ('PAYMENT','NOT_PAYMENT'))::int AS scanned,
        count(*) FILTER (WHERE d.result='EXPIRED' OR (d.message_id IS NULL AND m.created_at < now() - interval '7 days'))::int AS expired,
        count(*) FILTER (WHERE d.result='ERROR')::int AS errors,
        count(*) FILTER (WHERE d.message_id IS NULL AND m.created_at >= now() - interval '7 days')::int AS pending
      FROM messages m LEFT JOIN payment_detections d ON d.message_id=m.id
      WHERE m.direction='INBOUND' AND m.content_type='image' AND m.created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz`,
    sql`SELECT d.message_id::text AS "messageId", d.conversation_id::text AS "conversationId", COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name,
        COALESCE(ct.whatsapp_phone, '@' || ct.whatsapp_username, ct.whatsapp_user_id) AS phone, d.source, d.signal, d.amount_pen::float AS amount, d.currency, d.method, d.operation_code AS "operationCode",
        d.payer_name AS "payerName", d.receipt_at AS "receiptAt", m.created_at AS "messageAt", d.confidence::float AS confidence,
        d.review_status AS "reviewStatus", d.sales_order_id::text AS "saleId", d.reviewed_by AS "reviewedBy",
        CASE WHEN d.source='TEXT' THEN left(m.body, 220) END AS body,
        EXISTS (SELECT 1 FROM sales_orders s WHERE s.conversation_id=d.conversation_id AND s.status='PAID') AS "hasPaidSale"
      FROM payment_detections d JOIN messages m ON m.id=d.message_id JOIN conversations c ON c.id=d.conversation_id JOIN contacts ct ON ct.id=c.contact_id
      WHERE d.result='PAYMENT' AND m.created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz
      ORDER BY m.created_at DESC LIMIT 600`,
    sql`SELECT d.conversation_id::text AS "conversationId", COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, COALESCE(ct.whatsapp_phone, '@' || ct.whatsapp_username, ct.whatsapp_user_id) AS phone,
        count(*)::int AS images, max(m.created_at) AS "lastAt",
        EXISTS (SELECT 1 FROM sales_orders s WHERE s.conversation_id=d.conversation_id AND s.status='PAID') AS "hasPaidSale"
      FROM payment_detections d JOIN messages m ON m.id=d.message_id JOIN conversations c ON c.id=d.conversation_id JOIN contacts ct ON ct.id=c.contact_id
      WHERE d.result='EXPIRED' AND m.created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz
      GROUP BY d.conversation_id, ct.display_name, ct.whatsapp_phone, ct.whatsapp_username, ct.whatsapp_user_id ORDER BY max(m.created_at) DESC LIMIT 300`,
    sql`SELECT count(*)::int AS count, COALESCE(sum(total_pen),0)::float AS amount FROM sales_orders
      WHERE status='PAID' AND COALESCE(paid_at, created_at) BETWEEN ${from}::timestamptz AND ${to}::timestamptz`,
  ]);
  const rows = detections.map((row) => ({ ...row, messageAt: new Date(row.messageAt).toISOString(), receiptAt: row.receiptAt ? new Date(row.receiptAt).toISOString() : null }));
  return NextResponse.json({
    range: { from, to }, generatedAt: new Date().toISOString(), autoScan: autoScanEnabled(), aiConfigured: Boolean(aiApiKey() && process.env.GOOGLE_AI_MODEL),
    images: images[0], sales: sales[0], detections: rows,
    expiredChats: expiredChats.map((row) => ({ ...row, lastAt: new Date(row.lastAt).toISOString() })),
  });
}

export async function POST(request: NextRequest) {
  const { denied, user } = await admin(request); if (denied) return denied;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const action = String(body?.action ?? "");
  if (action === "scan") {
    try { return NextResponse.json(await scanPayments({ limit: 12, budgetMs: 40000 })); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo analizar." }, { status: 500 }); }
  }
  const messageId = String(body?.messageId ?? "");
  if (!uuid.test(messageId)) return NextResponse.json({ error: "Detección inválida." }, { status: 400 });
  const sql = db();
  if (action === "dismiss" || action === "reopen") {
    const rows = await sql`UPDATE payment_detections SET review_status=${action === "dismiss" ? "DISMISSED" : "PENDING"}, reviewed_by=${user!.name}, reviewed_at=now()
      WHERE message_id=${messageId} AND review_status <> 'CONFIRMED' RETURNING message_id`;
    return rows.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "No se puede cambiar un pago ya confirmado como venta." }, { status: 409 });
  }
  if (action !== "confirm") return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  const amount = typeof body?.amount === "number" ? body.amount.toFixed(2) : String(body?.amount ?? "").trim().replace(",", ".");
  const result = await sql.begin(async (tx) => {
    const found = await tx`SELECT d.conversation_id::text AS "conversationId", d.method, d.source, d.review_status AS "reviewStatus", d.sales_order_id::text AS "saleId",
        COALESCE(d.receipt_at, m.created_at) AS "paidAt"
      FROM payment_detections d JOIN messages m ON m.id=d.message_id WHERE d.message_id=${messageId} AND d.result='PAYMENT' FOR UPDATE OF d`;
    const detection = found[0];
    if (!detection) return { status: 404, error: "Detección no encontrada." };
    if (detection.reviewStatus === "CONFIRMED") return { status: 200, saleId: detection.saleId };
    const label = `Pago por ${METHOD_LABEL[String(detection.method ?? "")] ?? "Yape/Plin"} (${detection.source === "TEXT" ? "mencionado en el chat" : "comprobante"})`;
    const input = parseSaleInput({ items: [{ name: label, quantity: 1, unitPricePen: amount }], status: "PAID", closedBy: "UNKNOWN" });
    if (!input) return { status: 400, error: "Escribe un monto válido en soles (por ejemplo 45.90)." };
    const conversationId = String(detection.conversationId);
    await tx`SELECT id FROM conversations WHERE id=${conversationId} FOR UPDATE`;
    const inserted = await tx`INSERT INTO sales_orders(conversation_id,request_id,items,total_pen,status,closed_by,paid_at)
      VALUES (${conversationId},${messageId},${JSON.stringify(input.items)}::text::jsonb,${input.totalPen}::numeric,'PAID','UNKNOWN',${new Date(detection.paidAt).toISOString()})
      ON CONFLICT (conversation_id,request_id) DO NOTHING RETURNING id::text AS id`;
    const saleId = inserted[0]?.id ?? (await tx`SELECT id::text AS id FROM sales_orders WHERE conversation_id=${conversationId} AND request_id=${messageId}`)[0]?.id;
    if (inserted.length) {
      await tx`UPDATE conversations SET lead_level='WON',pipeline_stage='VENTA',updated_at=now() WHERE id=${conversationId}`;
      await tx`INSERT INTO contact_memories(contact_id,conversation_id,kind,subject)
        SELECT contact_id,id,'PURCHASE_COMPLETED',${label} FROM conversations WHERE id=${conversationId}
        ON CONFLICT(contact_id,kind,subject) DO UPDATE SET last_seen_at=now(),conversation_id=EXCLUDED.conversation_id`;
      await tx`INSERT INTO crm_audit_log(conversation_id,action,details)
        VALUES (${conversationId},'SALE_CREATED',${JSON.stringify({ orderId: saleId, status: "PAID", totalPen: input.totalPen, closedBy: "UNKNOWN", fromPaymentDetection: messageId, by: user!.name })}::text::jsonb)`;
    }
    await tx`UPDATE payment_detections SET review_status='CONFIRMED', sales_order_id=${saleId ?? null}, amount_pen=${input.totalPen}::numeric,
      reviewed_by=${user!.name}, reviewed_at=now() WHERE message_id=${messageId}`;
    return { status: 201, saleId };
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ saleId: result.saleId }, { status: result.status });
}
