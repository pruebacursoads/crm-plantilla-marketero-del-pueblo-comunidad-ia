import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { FREE_SERVICE_ALLOWANCE, PERU_SERVICE_REFERENCE_USD, serviceAllowance } from "@/lib/whatsapp-pricing";
import { getSession } from "@/lib/auth";
import { HANDOFF_REASON } from "@/lib/agent-status";

// SOLO LECTURA. Métricas del periodo con UNA sola definición para todo el panel:
// - "Lead nuevo": conversación cuyo PRIMER mensaje de cliente cayó dentro del periodo (fecha real del mensaje).
// - "Respondido": hubo respuesta después de ese primer mensaje, desde el CRM (IA o asesor) o desde la app del
//   celular (entrega confirmada por WhatsApp a ese número que el CRM no envió).
// Así origen, embudo, respuesta y ventas cuentan siempre sobre el mismo grupo de personas.
function dateParam(value: string | null, fallback: Date) {
  if (!value) return fallback.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? fallback.toISOString() : parsed.toISOString();
}

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Las métricas globales están disponibles solo para administradores." }, { status: 403 });
  const to = dateParam(request.nextUrl.searchParams.get("to"), new Date());
  const from = dateParam(request.nextUrl.searchParams.get("from"), new Date(Date.now() - 29 * 86400000));
  if (new Date(from) > new Date(to)) return NextResponse.json({ error: "La fecha inicial debe ser anterior a la final." }, { status: 400 });
  if (new Date(to).getTime() - new Date(from).getTime() > 370 * 86400000) return NextResponse.json({ error: "El periodo máximo es de un año." }, { status: 400 });
  const sql = db();
  const businessPhone = (process.env.YCLOUD_WHATSAPP_NUMBER || "").replace(/\D/g, "");
  const cohort = sql`
    WITH leads AS (
      SELECT m.conversation_id AS id, MIN(m.created_at) AS first_at FROM messages m WHERE m.direction='INBOUND'
      GROUP BY m.conversation_id HAVING MIN(m.created_at) BETWEEN ${from}::timestamptz AND ${to}::timestamptz
    )
    SELECT l.id, l.first_at, c.entry_source AS source, c.referral_headline AS headline, c.lead_level AS level,
      crm.at AS crm_at, crm.sender AS crm_sender, ph.at AS phone_at,
      LEAST(COALESCE(crm.at, 'infinity'::timestamptz), COALESCE(ph.at, 'infinity'::timestamptz)) AS reply_at,
      EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id=l.id AND o.status='PAID') AS paid,
      EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id=l.id AND o.status<>'CANCELLED') AS ordered
    FROM leads l JOIN conversations c ON c.id=l.id JOIN contacts ct ON ct.id=c.contact_id
    LEFT JOIN LATERAL (SELECT created_at AS at, sender FROM messages WHERE conversation_id=l.id AND direction='OUTBOUND' AND created_at > l.first_at ORDER BY created_at LIMIT 1) crm ON TRUE
    LEFT JOIN LATERAL (SELECT MIN(p.delivered_at) AS at FROM whatsapp_message_pricing p WHERE p.recipient_phone=ct.whatsapp_phone AND p.delivered_at > l.first_at
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.ycloud_message_id=p.provider_message_id)) ph ON TRUE`;
  const [summary, sources, ads, funnel, sales, ai, handoffs, daily, heatmap, delivery, pricing] = await Promise.all([
    sql`SELECT COUNT(*)::int AS leads,
      COUNT(*) FILTER (WHERE reply_at < 'infinity')::int AS replied,
      COUNT(*) FILTER (WHERE reply_at = 'infinity')::int AS unanswered,
      COUNT(*) FILTER (WHERE paid)::int AS converted,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (reply_at - first_at))) FILTER (WHERE reply_at < 'infinity')::float AS "medianReplySeconds",
      percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (crm_at - first_at))) FILTER (WHERE crm_at = reply_at AND crm_sender='AI')::float AS "medianAiSeconds",
      percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (crm_at - first_at))) FILTER (WHERE crm_at = reply_at AND crm_sender='HUMAN')::float AS "medianCrmSeconds",
      percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (phone_at - first_at))) FILTER (WHERE phone_at = reply_at)::float AS "medianPhoneSeconds",
      COUNT(*) FILTER (WHERE crm_at = reply_at AND crm_sender='AI')::int AS "firstByAi",
      COUNT(*) FILTER (WHERE crm_at = reply_at AND crm_sender='HUMAN')::int AS "firstByCrm",
      COUNT(*) FILTER (WHERE phone_at = reply_at AND (crm_at IS NULL OR phone_at < crm_at))::int AS "firstByPhone",
      COUNT(*) FILTER (WHERE reply_at < 'infinity' AND reply_at - first_at <= interval '15 minutes')::int AS "within15",
      (SELECT COUNT(DISTINCT conversation_id) FROM messages WHERE direction='INBOUND' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS "activeConversations",
      (SELECT COUNT(*) FROM messages WHERE direction='INBOUND' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS "inboundMessages"
      FROM (${cohort}) x`,
    sql`SELECT source, COUNT(*)::int AS leads, COUNT(*) FILTER (WHERE reply_at < 'infinity')::int AS replied, COUNT(*) FILTER (WHERE paid)::int AS paid FROM (${cohort}) x GROUP BY source ORDER BY 2 DESC`,
    sql`SELECT COALESCE(headline, 'Anuncio sin título') AS headline, COUNT(*)::int AS leads, COUNT(*) FILTER (WHERE reply_at < 'infinity')::int AS replied,
      COUNT(*) FILTER (WHERE level IN ('HOT','PAYMENT_PENDING','WON'))::int AS hot, COUNT(*) FILTER (WHERE paid)::int AS paid
      FROM (${cohort}) x WHERE source IN ('META_AD','META_POST') GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
    sql`SELECT COUNT(*)::int AS leads, COUNT(*) FILTER (WHERE reply_at < 'infinity')::int AS replied,
      COUNT(*) FILTER (WHERE level IN ('INTERESTED','POTENTIAL','HOT','PAYMENT_PENDING','WON') OR ordered)::int AS interested,
      COUNT(*) FILTER (WHERE level IN ('HOT','PAYMENT_PENDING','WON') OR ordered)::int AS hot,
      COUNT(*) FILTER (WHERE ordered)::int AS ordered, COUNT(*) FILTER (WHERE paid)::int AS paid, COUNT(*) FILTER (WHERE level='LOST')::int AS lost
      FROM (${cohort}) x`,
    sql`SELECT COUNT(*) FILTER (WHERE status='PAID' AND paid_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS paid,
      COALESCE(SUM(total_pen) FILTER (WHERE status='PAID' AND paid_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz),0)::float AS revenue,
      COALESCE(SUM(total_pen) FILTER (WHERE status='PAID' AND closed_by='AI' AND paid_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz),0)::float AS "aiRevenue",
      COALESCE(SUM(total_pen) FILTER (WHERE status='PAID' AND closed_by='HUMAN' AND paid_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz),0)::float AS "humanRevenue",
      COUNT(*) FILTER (WHERE status='PAID' AND closed_by='AI' AND paid_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS "aiSales",
      COUNT(*) FILTER (WHERE status='PAID' AND closed_by='HUMAN' AND paid_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS "humanSales",
      COUNT(*) FILTER (WHERE status='PAID' AND closed_by='UNKNOWN' AND paid_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS "unknownSales",
      COUNT(*) FILTER (WHERE status='PENDING')::int AS pending, COALESCE(SUM(total_pen) FILTER (WHERE status='PENDING'),0)::float AS "pendingTotal"
      FROM sales_orders`,
    sql`SELECT (SELECT COUNT(*) FROM messages WHERE sender='AI' AND direction='OUTBOUND' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS replies,
      (SELECT COUNT(DISTINCT conversation_id) FROM messages WHERE sender='AI' AND direction='OUTBOUND' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS conversations,
      COUNT(*)::int AS calls, COALESCE(SUM(input_tokens),0)::float AS input, COALESCE(SUM(output_tokens),0)::float AS output,
      (SELECT COUNT(*) FROM crm_audit_log WHERE action='AUDIO_NOT_TRANSCRIBED' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)::int AS "audioFailures"
      FROM ai_usage WHERE created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz`,
    sql`SELECT COALESCE(details->>'reason','OTRO') AS reason, COUNT(*)::int AS count FROM crm_audit_log
      WHERE action='AI_HANDOFF' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz GROUP BY 1 ORDER BY 2 DESC`,
    sql`WITH days AS (SELECT generate_series(date_trunc('day', ${from}::timestamptz AT TIME ZONE 'America/Lima'), date_trunc('day', ${to}::timestamptz AT TIME ZONE 'America/Lima'), interval '1 day') AS d),
      first_in AS (SELECT conversation_id, MIN(created_at) AS first_at FROM messages WHERE direction='INBOUND' GROUP BY conversation_id)
      SELECT to_char(d, 'YYYY-MM-DD') AS day,
        (SELECT COUNT(*) FROM first_in WHERE first_at >= d AT TIME ZONE 'America/Lima' AND first_at < (d + interval '1 day') AT TIME ZONE 'America/Lima')::int AS leads,
        (SELECT COUNT(*) FROM messages WHERE direction='INBOUND' AND created_at >= d AT TIME ZONE 'America/Lima' AND created_at < (d + interval '1 day') AT TIME ZONE 'America/Lima')::int AS inbound,
        ((SELECT COUNT(*) FROM messages WHERE direction='OUTBOUND' AND created_at >= d AT TIME ZONE 'America/Lima' AND created_at < (d + interval '1 day') AT TIME ZONE 'America/Lima')
          + (SELECT COUNT(*) FROM whatsapp_message_pricing p WHERE p.delivered_at >= d AT TIME ZONE 'America/Lima' AND p.delivered_at < (d + interval '1 day') AT TIME ZONE 'America/Lima'
            AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.ycloud_message_id=p.provider_message_id)))::int AS replies,
        (SELECT COALESCE(SUM(total_pen),0) FROM sales_orders WHERE status='PAID' AND paid_at >= d AT TIME ZONE 'America/Lima' AND paid_at < (d + interval '1 day') AT TIME ZONE 'America/Lima')::float AS revenue
      FROM days ORDER BY d LIMIT 370`,
    sql`SELECT EXTRACT(ISODOW FROM created_at AT TIME ZONE 'America/Lima')::int AS dow, EXTRACT(HOUR FROM created_at AT TIME ZONE 'America/Lima')::int AS hour, COUNT(*)::int AS count
      FROM messages WHERE direction='INBOUND' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz GROUP BY 1, 2`,
    sql`SELECT status AS label, COUNT(*)::int AS value FROM messages WHERE direction='OUTBOUND' AND status IS NOT NULL
      AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz GROUP BY 1`,
    sql`SELECT COUNT(*) FILTER (WHERE pricing_type='free_customer_service' AND pricing_category='service')::int AS "freeService",
      COUNT(*) FILTER (WHERE pricing_type='regular' AND amount>0)::int AS "paidMessages",
      COUNT(*)::int AS delivered,
      COALESCE(SUM(amount) FILTER (WHERE pricing_type='regular' AND currency='USD'),0)::float AS "costUsd",
      COALESCE(SUM(amount) FILTER (WHERE pricing_type='regular' AND currency='PEN'),0)::float AS "costPen"
      FROM whatsapp_message_pricing WHERE business_phone=${businessPhone}
        AND delivered_at >= (date_trunc('month',now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')`,
  ]);
  const exchangeRate = Number(process.env.USD_TO_PEN_EXCHANGE_RATE ?? 3.7);
  const inputRate = Number(process.env.GOOGLE_AI_INPUT_COST_PER_MILLION ?? 0);
  const outputRate = Number(process.env.GOOGLE_AI_OUTPUT_COST_PER_MILLION ?? 0);
  const aiRow = ai[0];
  const aiCostUsd = Number(aiRow.input) * inputRate / 1_000_000 + Number(aiRow.output) * outputRate / 1_000_000;
  const p = pricing[0];
  return NextResponse.json({
    range: { from, to },
    summary: summary[0],
    sources, ads, funnel: funnel[0], sales: sales[0],
    ai: { ...aiRow, tokens: Number(aiRow.input) + Number(aiRow.output), costUsd: aiCostUsd, costPen: aiCostUsd * exchangeRate, ratesConfigured: inputRate > 0 && outputRate > 0,
      handoffs: handoffs.map((row) => ({ reason: String(row.reason), label: HANDOFF_REASON[String(row.reason)] ?? "Otro motivo", count: Number(row.count) })) },
    daily, heatmap, delivery,
    whatsapp: { allowance: { limit: FREE_SERVICE_ALLOWANCE, ...serviceAllowance(Number(p.freeService)) }, paidMessages: p.paidMessages, delivered: p.delivered,
      costPen: Number(p.costPen) + Number(p.costUsd) * exchangeRate, referenceServiceRatePeruUsd: PERU_SERVICE_REFERENCE_USD },
  });
}
