import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { agentOverview } from "@/lib/agent-status";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "El control del agente está disponible solo para administradores." }, { status: 403 });
  return NextResponse.json(await agentOverview());
}

// Cambio de modo en lote: hace lo mismo que los botones "IA activa" / "Tomar control" de cada chat.
// No amplía a quién responde la IA: el filtro AI_TEST_PHONE sigue aplicando.
export async function POST(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo un administrador puede cambiar el modo en lote." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const mode = body?.mode;
  const ids: string[] = Array.isArray(body?.ids) ? [...new Set<string>(body.ids.filter((id: unknown): id is string => typeof id === "string" && UUID.test(id)))] : [];
  if (mode !== "AI" && mode !== "HUMAN") return NextResponse.json({ error: "Modo inválido." }, { status: 400 });
  if (!ids.length || ids.length > 200) return NextResponse.json({ error: "Selecciona entre 1 y 200 conversaciones." }, { status: 400 });
  const updated = await db().begin(async (tx) => {
    const rows = await tx`UPDATE conversations SET automation_mode=${mode}, updated_at=now() WHERE id = ANY(${ids}::uuid[]) AND automation_mode <> ${mode} RETURNING id`;
    const changed = rows.map((row) => String(row.id));
    if (changed.length && mode === "HUMAN") await tx`UPDATE ai_response_jobs SET generation=generation+1, status='IDLE', claimed_at=NULL, updated_at=now()
      WHERE conversation_id = ANY(${changed}::uuid[])`;
    for (const id of changed) await tx`INSERT INTO crm_audit_log(conversation_id, action, details, actor_name)
      VALUES (${id}, 'CONVERSATION_UPDATED', ${JSON.stringify({ mode, bulk: true })}::text::jsonb, ${user.name})`;
    return changed.length;
  });
  return NextResponse.json({ ok: true, updated });
}
