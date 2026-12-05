import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { replyStateRows } from "@/lib/reply-state";
import { agentConfig } from "@/lib/agent-status";

// SOLO LECTURA: contadores en vivo para el menú lateral (se consulta cada 20 s).
export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const sql = db();
  const assigned = user.role === "ADVISOR" ? user.id : null;
  const [counts, tasks, payments] = await Promise.all([
    sql`SELECT
      COUNT(*) FILTER (WHERE last_inbound > last_reply AND last_inbound > now() - interval '24 hours')::int AS waiting,
      COUNT(*) FILTER (WHERE mode = 'ESCALATED')::int AS escalated
      FROM (${replyStateRows(sql, assigned)}) r`,
    sql`SELECT COUNT(*)::int AS overdue FROM follow_up_tasks t JOIN conversations c ON c.id=t.conversation_id
      WHERE t.status='OPEN' AND t.due_at < now() AND (${assigned}::uuid IS NULL OR c.assigned_user_id=${assigned}::uuid)`,
    // Comprobantes y "ya pagué" por revisar (solo administradores ven /payments).
    user.role === "ADMIN"
      ? sql`SELECT COUNT(*)::int AS pending FROM payment_detections WHERE result='PAYMENT' AND review_status='PENDING' AND signal IN ('RECEIPT','DONE')`.catch(() => [{ pending: 0 }])
      : Promise.resolve([{ pending: 0 }]),
  ]);
  const config = agentConfig();
  return NextResponse.json({
    waiting: counts[0].waiting, escalated: counts[0].escalated, overdueTasks: tasks[0].overdue, pendingPayments: Number(payments[0]?.pending ?? 0),
    agent: { ok: config.keyConfigured, scope: config.scope }, user: { name: user.name, role: user.role },
  });
}
