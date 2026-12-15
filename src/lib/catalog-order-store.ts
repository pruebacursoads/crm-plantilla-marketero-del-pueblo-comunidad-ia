// Registra como pedido PENDIENTE el mensaje que envía el catálogo web. Se llama desde el webhook de YCloud
// después de guardar el mensaje entrante; si algo falla solo se registra en el log (nunca rompe el webhook).
// Idempotente: request_id = id del mensaje, así un reintento de YCloud no duplica el pedido.
import { db } from "@/lib/database";
import { looksLikeCatalogOrder, parseCatalogOrder } from "@/lib/catalog-order";

export async function recordCatalogOrder(input: { conversationId: string; ycloudMessageId: string; text: string }) {
  if (!looksLikeCatalogOrder(input.text)) return null;
  const order = parseCatalogOrder(input.text);
  if (!order) return null;
  return db().begin(async (tx) => {
    const messages = await tx`SELECT id::text AS id FROM messages
      WHERE ycloud_message_id=${input.ycloudMessageId} AND conversation_id=${input.conversationId}`;
    if (!messages.length) return null;
    const messageId = messages[0].id as string;
    const items = order.items.map(({ name, quantity, unitPricePen, subtotalPen }) => ({ name, quantity, unitPricePen, subtotalPen }));
    const rows = await tx`INSERT INTO sales_orders(conversation_id,request_id,items,total_pen,status,closed_by,paid_at,
        source,source_message_id,deposit_pen,stated_total_pen,delivery_label,delivery_district,pickup_point)
      VALUES (${input.conversationId},${messageId},${JSON.stringify(items)}::text::jsonb,${order.totalPen}::numeric,
        'PENDING','UNKNOWN',NULL,'CATALOG',${messageId},${order.depositPen}::numeric,${order.statedTotalPen}::numeric,
        ${order.deliveryLabel},${order.district},${order.pickupPoint})
      ON CONFLICT (conversation_id,request_id) DO NOTHING
      RETURNING id::text AS id`;
    if (!rows.length) return null;
    await tx`UPDATE conversations SET lead_level='PAYMENT_PENDING',updated_at=now()
      WHERE id=${input.conversationId} AND lead_level NOT IN ('WON','LOST')`;
    // El distrito del pedido completa la ficha solo si estaba vacía (no pisa lo que escribió el equipo).
    if (order.district) await tx`UPDATE contacts SET city=${order.district},updated_at=now()
      WHERE id=(SELECT contact_id FROM conversations WHERE id=${input.conversationId}) AND (city IS NULL OR btrim(city)='')`;
    await tx`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
      VALUES (${input.conversationId},'SALE_CREATED',${JSON.stringify({ orderId: rows[0].id, status: "PENDING", totalPen: order.totalPen, source: "CATALOG", totalMatches: order.totalMatches })}::text::jsonb,'Catálogo web')`;
    return { orderId: rows[0].id as string, totalMatches: order.totalMatches };
  });
}
