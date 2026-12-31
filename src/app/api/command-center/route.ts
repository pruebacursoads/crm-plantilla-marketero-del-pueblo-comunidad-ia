import { NextRequest, NextResponse } from "next/server";
import type postgres from "postgres";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { limaDayStart, replyStateRows } from "@/lib/reply-state";
import { agentOverview } from "@/lib/agent-status";

// SOLO LECTURA: centro de mando en tiempo real (hoy frente a ayer, quién espera respuesta, agente y salud de datos).
async function dayTotals(sql: postgres.Sql, offset: number) {
  const from = limaDayStart(sql, offset);
  const to = limaDayStart(sql, offset + 1);
  const rows = await sql`SELECT
    (SELECT COUNT(*) FROM (SELECT conversation_id FROM messages WHERE direction='INBOUND' GROUP BY conversation_id
      HAVING MIN(created_at) >= ${from} AND MIN(created_at) < ${to}) leads)::int AS "newLeads",
    (SELECT COUNT(*) FROM messages WHERE direction='INBOUND' AND created_at >= ${from} AND created_at < ${to})::int AS inbound,
    (SELECT COUNT(DISTINCT conversation_id) FROM messages WHERE direction='INBOUND' AND created_at >= ${from} AND created_at < ${to})::int AS conversations,
    (SELECT COUNT(*) FROM messages WHERE direction='OUTBOUND' AND sender='AI' AND created_at >= ${from} AND created_at < ${to})::int AS "aiReplies",
    (SELECT COUNT(*) FROM messages WHERE direction='OUTBOUND' AND sender='HUMAN' AND created_at >= ${from} AND created_at < ${to})::int AS "crmReplies",
    (SELECT COUNT(*) FROM whatsapp_message_pricing p WHERE p.delivered_at >= ${from} AND p.delivered_at < ${to}
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.ycloud_message_id=p.provider_message_id))::int AS "phoneReplies",
    (SELECT COUNT(*) FROM sales_orders WHERE status='PAID' AND paid_at >= ${from} AND paid_at < ${to})::int AS sales,
    (SELECT COALESCE(SUM(total_pen),0) FROM sales_orders WHERE status='PAID' AND paid_at >= ${from} AND paid_at < ${to})::float AS revenue`;
  return rows[0];
}

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "El centro de mando está disponible solo para administradores." }, { status: 403 });
  const sql = db();
  const [today, yesterday, waitingRows, backlog, hourly, pipeline, orders, tasks, hot, health, feed, agent] = await Promise.all([
    dayTotals(sql, 0),
    dayTotals(sql, -1),
    sql`SELECT id::text AS id, name, mode, level, source, headline, last_inbound AS "lastInbound",
      (SELECT body FROM messages WHERE conversation_id=r.id AND direction='INBOUND' ORDER BY created_at DESC LIMIT 1) AS "lastMessage",
      (SELECT COUNT(*) FROM messages WHERE conversation_id=r.id AND direction='INBOUND' AND created_at > r.last_reply)::int AS pending
      FROM (${replyStateRows(sql)}) r
      WHERE last_inbound > last_reply AND last_inbound > now() - interval '24 hours'
      ORDER BY last_inbound ASC LIMIT 12`,
    sql`SELECT COUNT(*) FILTER (WHERE last_inbound > last_reply AND last_inbound > now() - interval '24 hours')::int AS "waitingOpen",
      COUNT(*) FILTER (WHERE last_inbound > last_reply AND last_inbound > now() - interval '24 hours' AND last_inbound < now() - interval '15 minutes')::int AS "waitingLate",
      COUNT(*) FILTER (WHERE last_inbound > last_reply AND last_inbound <= now() - interval '24 hours')::int AS "waitingClosed",
      COUNT(*) FILTER (WHERE last_reply = to_timestamp(0) AND last_inbound IS NOT NULL)::int AS "neverAnswered"
      FROM (${replyStateRows(sql)}) r`,
    sql`WITH hours AS (SELECT generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') AS h)
      SELECT to_char(h AT TIME ZONE 'America/Lima', 'HH24') AS hour,
        (SELECT COUNT(*) FROM messages WHERE direction='INBOUND' AND created_at >= h AND created_at < h + interval '1 hour')::int AS inbound,
        ((SELECT COUNT(*) FROM messages WHERE direction='OUTBOUND' AND created_at >= h AND created_at < h + interval '1 hour')
          + (SELECT COUNT(*) FROM whatsapp_message_pricing p WHERE p.delivered_at >= h AND p.delivered_at < h + interval '1 hour'
            AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.ycloud_message_id=p.provider_message_id)))::int AS replies
      FROM hours ORDER BY h`,
    sql`SELECT lead_level AS level, COUNT(*)::int AS count FROM conversations GROUP BY 1`,
    sql`SELECT COUNT(*)::int AS count, COALESCE(SUM(total_pen),0)::float AS total FROM sales_orders WHERE status='PENDING'`,
    sql`SELECT COUNT(*) FILTER (WHERE due_at < now())::int AS overdue, COUNT(*) FILTER (WHERE due_at >= now() AND due_at < now() + interval '24 hours')::int AS today
      FROM follow_up_tasks WHERE status='OPEN'`,
    sql`SELECT c.id::text AS id, COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, c.lead_level AS level, c.interest_product AS product, c.updated_at AS "updatedAt"
      FROM conversations c JOIN contacts ct ON ct.id=c.contact_id WHERE c.lead_level IN ('HOT','PAYMENT_PENDING') ORDER BY c.updated_at DESC LIMIT 6`,
    sql`SELECT (SELECT MAX(received_at) FROM webhook_events) AS "lastWebhookAt",
      (SELECT COUNT(*) FROM webhook_events WHERE processing_error IS NOT NULL AND received_at > now() - interval '24 hours')::int AS "webhookErrors",
      (SELECT COUNT(*) FROM webhook_events WHERE event_type='whatsapp.smb.message.echoes' AND received_at > now() - interval '7 days')::int AS "echoes7d",
      (SELECT COUNT(*) FROM whatsapp_message_pricing p WHERE p.delivered_at > now() - interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.ycloud_message_id=p.provider_message_id))::int AS "phoneReplies7d",
      (SELECT COUNT(*) FROM messages WHERE status='FAILED' AND created_at > now() - interval '24 hours')::int AS "failed24h"`,
    sql`(SELECT 'IN' AS kind, m.conversation_id::text AS "conversationId", COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, m.body AS detail, m.created_at AS at
        FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN contacts ct ON ct.id=c.contact_id WHERE m.direction='INBOUND' ORDER BY m.created_at DESC LIMIT 10)
      UNION ALL
      (SELECT CASE WHEN m.sender='AI' THEN 'AI' ELSE 'HUMAN' END, m.conversation_id::text, COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp'), m.body, m.created_at
        FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN contacts ct ON ct.id=c.contact_id WHERE m.direction='OUTBOUND' ORDER BY m.created_at DESC LIMIT 8)
      UNION ALL
      (SELECT 'HANDOFF', a.conversation_id::text, COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp'), a.details->>'reason', a.created_at
        FROM crm_audit_log a JOIN conversations c ON c.id=a.conversation_id JOIN contacts ct ON ct.id=c.contact_id WHERE a.action='AI_HANDOFF' ORDER BY a.created_at DESC LIMIT 5)
      UNION ALL
      (SELECT CASE WHEN o.status='PAID' THEN 'SALE' ELSE 'ORDER' END, o.conversation_id::text, COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp'), o.total_pen::text, COALESCE(o.paid_at, o.created_at)
        FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id JOIN contacts ct ON ct.id=c.contact_id ORDER BY o.updated_at DESC LIMIT 5)
      ORDER BY at DESC LIMIT 14`,
    agentOverview(),
  ]);
  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    today, yesterday, waiting: waitingRows, backlog: backlog[0], hourly,
    pipeline: Object.fromEntries(pipeline.map((row) => [String(row.level), Number(row.count)])),
    orders: orders[0], tasks: tasks[0], hot, health: health[0], feed,
    agent: { config: agent.config, health: agent.health, lastReplyAt: agent.lastReplyAt, queue: agent.queue, modes: agent.modes, errors: agent.errors.slice(0, 3), handoffs: agent.week.handoffs },
  });
}
