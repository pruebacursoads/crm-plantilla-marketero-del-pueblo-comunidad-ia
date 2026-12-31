import { db } from "@/lib/database";
import { usingOpenRouter } from "@/lib/llm";

// SOLO LECTURA: estado del agente de IA para el panel de control. No cambia el filtro de pruebas
// (AI_TEST_PHONE), que sigue decidiendo a quién responde la IA.
export function agentConfig() {
  const testPhone = (process.env.AI_TEST_PHONE ?? "").replace(/\D/g, "");
  const keyConfigured = Boolean(process.env.OPENROUTER_API_KEY?.trim() || process.env.GOOGLE_AI_API_KEY?.trim());
  const model = process.env.GOOGLE_AI_MODEL?.trim() || "";
  return {
    provider: usingOpenRouter() ? "OpenRouter" : "Google AI",
    model,
    keyConfigured: keyConfigured && Boolean(model),
    scope: testPhone ? "TEST" : "OFF",
    testPhoneLast4: testPhone.slice(-4),
    inputRate: Number(process.env.GOOGLE_AI_INPUT_COST_PER_MILLION ?? 0),
    outputRate: Number(process.env.GOOGLE_AI_OUTPUT_COST_PER_MILLION ?? 0),
    exchangeRate: Number(process.env.USD_TO_PEN_EXCHANGE_RATE ?? 3.7),
  };
}

export const HANDOFF_REASON: Record<string, string> = {
  COMPLAINT: "Reclamo del cliente", UNANSWERED: "Pregunta sin información aprobada", AUDIO_UNCLEAR: "Audio no comprendido", PROCESSING_ERROR: "Error de la IA tras 3 intentos",
};

export async function agentOverview() {
  const sql = db();
  const config = agentConfig();
  const [queue, last, errors, stats, handoffs, audio, modes, escalated, recent, knowledge, human] = await Promise.all([
    sql`SELECT COUNT(*) FILTER (WHERE status='PENDING')::int AS pending, COUNT(*) FILTER (WHERE status='PROCESSING')::int AS processing,
      COUNT(*) FILTER (WHERE status='PROCESSING' AND claimed_at < now() - interval '2 minutes')::int AS stuck FROM ai_response_jobs`,
    sql`SELECT MAX(created_at) AS "lastReplyAt" FROM messages WHERE sender='AI' AND direction='OUTBOUND'`,
    sql`SELECT j.conversation_id::text AS "conversationId", COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, j.last_error AS error, j.updated_at AS at
      FROM ai_response_jobs j JOIN conversations c ON c.id=j.conversation_id JOIN contacts ct ON ct.id=c.contact_id
      WHERE j.last_error IS NOT NULL AND j.updated_at > now() - interval '7 days' ORDER BY j.updated_at DESC LIMIT 8`,
    sql`SELECT
      (SELECT COUNT(*) FROM messages WHERE sender='AI' AND direction='OUTBOUND' AND created_at > now() - interval '7 days')::int AS replies,
      (SELECT COUNT(DISTINCT conversation_id) FROM messages WHERE sender='AI' AND direction='OUTBOUND' AND created_at > now() - interval '7 days')::int AS conversations,
      (SELECT COUNT(*) FROM ai_usage WHERE created_at > now() - interval '7 days')::int AS calls,
      (SELECT COALESCE(SUM(input_tokens),0) FROM ai_usage WHERE created_at > now() - interval '7 days')::float AS input,
      (SELECT COALESCE(SUM(output_tokens),0) FROM ai_usage WHERE created_at > now() - interval '7 days')::float AS output`,
    sql`SELECT COALESCE(details->>'reason','OTRO') AS reason, COUNT(*)::int AS count FROM crm_audit_log
      WHERE action='AI_HANDOFF' AND created_at > now() - interval '7 days' GROUP BY 1 ORDER BY 2 DESC`,
    sql`SELECT COUNT(*)::int AS count FROM crm_audit_log WHERE action='AUDIO_NOT_TRANSCRIBED' AND created_at > now() - interval '7 days'`,
    sql`SELECT automation_mode AS mode, COUNT(*)::int AS count FROM conversations GROUP BY 1`,
    sql`SELECT c.id::text AS id, COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, c.updated_at AS "updatedAt",
      h.details->>'reason' AS reason, h.created_at AS "handoffAt"
      FROM conversations c JOIN contacts ct ON ct.id=c.contact_id
      LEFT JOIN LATERAL (SELECT details, created_at FROM crm_audit_log WHERE conversation_id=c.id AND action='AI_HANDOFF' ORDER BY created_at DESC LIMIT 1) h ON TRUE
      WHERE c.automation_mode='ESCALATED' ORDER BY COALESCE(h.created_at, c.updated_at) DESC LIMIT 30`,
    sql`SELECT m.conversation_id::text AS "conversationId", COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, m.body, m.content_type AS "contentType", m.status, m.created_at AS at
      FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN contacts ct ON ct.id=c.contact_id
      WHERE m.sender='AI' AND m.direction='OUTBOUND' ORDER BY m.created_at DESC LIMIT 12`,
    sql`SELECT COUNT(*) FILTER (WHERE status='APPROVED')::int AS approved, COUNT(*) FILTER (WHERE status='DRAFT')::int AS drafts,
      COUNT(*) FILTER (WHERE status='APPROVED' AND category='PRODUCTO')::int AS products,
      COUNT(*) FILTER (WHERE status='APPROVED' AND category='PRODUCTO' AND media_url IS NOT NULL)::int AS "productsWithPhoto",
      MAX(updated_at) FILTER (WHERE status='APPROVED') AS "lastPublishedAt" FROM knowledge_entries`,
    sql`SELECT c.id::text AS id, COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, c.updated_at AS "updatedAt", c.automation_mode AS mode
      FROM conversations c JOIN contacts ct ON ct.id=c.contact_id WHERE c.automation_mode IN ('HUMAN','PAUSED') ORDER BY c.updated_at DESC LIMIT 30`,
  ]);
  const s = stats[0];
  const costUsd = Number(s.input) * config.inputRate / 1_000_000 + Number(s.output) * config.outputRate / 1_000_000;
  const modeCounts = Object.fromEntries(modes.map((row) => [String(row.mode), Number(row.count)]));
  const health = !config.keyConfigured ? "ERROR" : Number(queue[0].stuck) > 0 || errors.some((row) => Date.now() - new Date(row.at).getTime() < 3600_000) ? "WARN" : "OK";
  return {
    config: { provider: config.provider, model: config.model, keyConfigured: config.keyConfigured, scope: config.scope, testPhoneLast4: config.testPhoneLast4, ratesConfigured: config.inputRate > 0 && config.outputRate > 0 },
    health, queue: queue[0], lastReplyAt: last[0]?.lastReplyAt ?? null, errors,
    week: { replies: Number(s.replies), conversations: Number(s.conversations), calls: Number(s.calls), tokens: Number(s.input) + Number(s.output), costUsd, costPen: costUsd * config.exchangeRate,
      handoffs: handoffs.map((row) => ({ reason: String(row.reason), label: HANDOFF_REASON[String(row.reason)] ?? "Otro motivo", count: Number(row.count) })), audioFailures: Number(audio[0].count) },
    modes: { AI: modeCounts.AI ?? 0, HUMAN: modeCounts.HUMAN ?? 0, ESCALATED: modeCounts.ESCALATED ?? 0, PAUSED: modeCounts.PAUSED ?? 0 },
    escalated: escalated.map((row) => ({ ...row, reasonLabel: row.reason ? HANDOFF_REASON[String(row.reason)] ?? "Derivado" : "Derivado a un asesor" })),
    human, recent, knowledge: knowledge[0],
  };
}
