import type postgres from "postgres";

// SOLO LECTURA. Estado de respuesta de cada conversación con UNA definición común para todo el CRM.
// Una conversación cuenta como respondida si hay un mensaje saliente del CRM (IA o asesor) o si WhatsApp
// confirmó una entrega a ese número que el CRM no envió: es una respuesta escrita desde la app del celular.
// Esas entregas llegan en `whatsapp_message_pricing` aunque el evento "echoes" no esté activo en YCloud.
export function replyStateRows(sql: postgres.Sql, assignedUserId: string | null = null) {
  return sql`
    SELECT c.id, c.automation_mode AS mode, c.lead_level AS level, c.entry_source AS source,
      c.referral_headline AS headline, c.inbox_state AS state, c.assigned_user_id,
      COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, COALESCE(ct.whatsapp_phone, '@' || ct.whatsapp_username, ct.whatsapp_user_id) AS phone,
      li.at AS last_inbound, lo.at AS last_crm_out, lp.at AS last_phone_out,
      GREATEST(COALESCE(lo.at, to_timestamp(0)), COALESCE(lp.at, to_timestamp(0))) AS last_reply
    FROM conversations c
    JOIN contacts ct ON ct.id = c.contact_id
    LEFT JOIN LATERAL (SELECT MAX(created_at) AS at FROM messages WHERE conversation_id = c.id AND direction = 'INBOUND') li ON TRUE
    LEFT JOIN LATERAL (SELECT MAX(created_at) AS at FROM messages WHERE conversation_id = c.id AND direction = 'OUTBOUND') lo ON TRUE
    LEFT JOIN LATERAL (
      SELECT MAX(p.delivered_at) AS at FROM whatsapp_message_pricing p
      WHERE p.recipient_phone = ct.whatsapp_phone
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.ycloud_message_id = p.provider_message_id)
    ) lp ON TRUE
    WHERE (${assignedUserId}::uuid IS NULL OR c.assigned_user_id = ${assignedUserId}::uuid)`;
}

// Inicio del día en Lima (las métricas "hoy/ayer" se cortan a medianoche de Perú).
export function limaDayStart(sql: postgres.Sql, offsetDays = 0) {
  return sql`((date_trunc('day', now() AT TIME ZONE 'America/Lima') + ${offsetDays} * interval '1 day') AT TIME ZONE 'America/Lima')`;
}

export const SOURCE_LABEL: Record<string, string> = {
  META_AD: "Anuncio de Meta", META_POST: "Publicación de Meta", META_ENTRY_UNSPECIFIED: "Entrada Meta sin detalle", UNKNOWN: "Directo / sin origen",
};
