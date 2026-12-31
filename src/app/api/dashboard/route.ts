import { NextRequest, NextResponse } from "next/server";
import { listInbox } from "@/lib/conversations";
import { getSession } from "@/lib/auth";
import { isAiTestPhone } from "@/lib/ai";

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const live = await listInbox(user.role === "ADVISOR" ? user.id : undefined);
  // aiEligible: la IA solo contesta al número de prueba (AI_TEST_PHONE). Se informa en la bandeja; no cambia el filtro.
  const conversations = live.map((item) => ({ ...item, aiEligible: isAiTestPhone(String(item.address ?? "")) }));
  return NextResponse.json({
    source: "live",
    integrations: { ycloud: Boolean(process.env.YCLOUD_API_KEY && process.env.YCLOUD_WHATSAPP_NUMBER && process.env.YCLOUD_WEBHOOK_SECRET), ai: Boolean((process.env.OPENROUTER_API_KEY || process.env.GOOGLE_AI_API_KEY) && process.env.GOOGLE_AI_MODEL) },
    currentUser: { name: user.name, role: user.role },
    conversations,
    metrics: {
      unread: live.filter((item) => item.unread > 0).length,
      pending: live.filter((item) => item.state === "PENDING_REPLY").length,
      inProgress: live.filter((item) => item.state === "IN_PROGRESS").length,
      responded: live.filter((item) => item.state === "RESPONDED").length,
    },
  });
}
