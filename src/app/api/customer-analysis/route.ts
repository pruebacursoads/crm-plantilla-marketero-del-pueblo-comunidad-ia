import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { buildProfiles, summarize, type CustomerRow, type InboundRow } from "@/lib/customer-analysis";
import { BRAND, DELIVERY_ZONES } from "@/lib/brand";
import { geminiJson, list, text } from "@/lib/gemini";

// SOLO LECTURA. Perfil de clientes del periodo: se lee lo que escribieron los clientes (mensajes entrantes),
// la ficha del contacto y sus pedidos. GET no usa IA (sin costo). POST agrega conclusiones con IA usando
// solo cifras agregadas (sin nombres, teléfonos ni direcciones).
function range(request: NextRequest) {
  const parse = (value: string | null, fallback: number) => { const date = value ? new Date(value) : new Date(fallback); return Number.isNaN(date.getTime()) ? new Date(fallback) : date; };
  const to = parse(request.nextUrl.searchParams.get("to"), Date.now());
  const from = parse(request.nextUrl.searchParams.get("from"), Date.now() - 29 * 86400000);
  return { from: from.toISOString(), to: to.toISOString(), invalid: from > to || to.getTime() - from.getTime() > 370 * 86400000 };
}

async function analyze(from: string, to: string) {
  const sql = db();
  const [conversations, inbound, orders, catalog] = await Promise.all([
    sql`SELECT c.id::text AS "conversationId", COALESCE(ct.display_name, ct.whatsapp_phone, '@' || ct.whatsapp_username, 'Usuario de WhatsApp') AS name, COALESCE(ct.whatsapp_phone, '@' || ct.whatsapp_username, ct.whatsapp_user_id) AS phone, ct.city,
        c.entry_source AS source, c.referral_headline AS headline, c.lead_level AS level
      FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
      WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.direction = 'INBOUND' AND m.created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz)`,
    sql`SELECT conversation_id::text AS "conversationId", body, created_at AS "createdAt" FROM messages
      WHERE direction = 'INBOUND' AND created_at BETWEEN ${from}::timestamptz AND ${to}::timestamptz ORDER BY created_at LIMIT 30000`,
    sql`SELECT conversation_id::text AS "conversationId", status, total_pen::float AS total, created_at AS "createdAt", items
      FROM sales_orders WHERE status <> 'CANCELLED' AND COALESCE(paid_at, created_at) BETWEEN ${from}::timestamptz AND ${to}::timestamptz`,
    sql`SELECT title FROM knowledge_entries WHERE status = 'APPROVED' AND category = 'PRODUCTO' ORDER BY title`,
  ]);
  const ordersBy = new Map<string, CustomerRow["orders"]>();
  for (const order of orders) {
    const items = typeof order.items === "string" ? JSON.parse(order.items) : order.items;
    const listFor = ordersBy.get(String(order.conversationId)) ?? [];
    listFor.push({ status: String(order.status), total: Number(order.total), createdAt: new Date(order.createdAt).toISOString(), items: Array.isArray(items) ? items : [] });
    ordersBy.set(String(order.conversationId), listFor);
  }
  const customers: CustomerRow[] = conversations.map((row) => ({
    conversationId: String(row.conversationId), name: String(row.name), phone: String(row.phone), city: row.city ? String(row.city) : null,
    source: String(row.source ?? "UNKNOWN"), headline: row.headline ? String(row.headline) : null, level: String(row.level ?? "NEW"), orders: ordersBy.get(String(row.conversationId)) ?? [],
  }));
  const messages: InboundRow[] = inbound.map((row) => ({ conversationId: String(row.conversationId), body: row.body ? String(row.body) : null, createdAt: new Date(row.createdAt).toISOString() }));
  const titles = catalog.map((row) => String(row.title));
  const profiles = buildProfiles(customers, messages, titles).sort((a, b) => b.paidTotal - a.paidTotal || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
  return { range: { from, to }, generatedAt: new Date().toISOString(), coverage: DELIVERY_ZONES.covered, truncated: inbound.length >= 30000, ...summarize(profiles, messages, titles, DELIVERY_ZONES.covered), profiles };
}

async function admin(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "El análisis de clientes está disponible solo para administradores." }, { status: 403 });
  return null;
}

export async function GET(request: NextRequest) {
  const denied = await admin(request); if (denied) return denied;
  const { from, to, invalid } = range(request);
  if (invalid) return NextResponse.json({ error: "Revisa las fechas: la inicial debe ser anterior y el periodo máximo es un año." }, { status: 400 });
  return NextResponse.json(await analyze(from, to));
}

export async function POST(request: NextRequest) {
  const denied = await admin(request); if (denied) return denied;
  const { from, to, invalid } = range(request);
  if (invalid) return NextResponse.json({ error: "Revisa las fechas del periodo." }, { status: 400 });
  const data = await analyze(from, to);
  if (!data.totals.customers) return NextResponse.json({ error: "No hay conversaciones en el periodo para analizar." }, { status: 400 });
  const facts = { periodo: { desde: from.slice(0, 10), hasta: to.slice(0, 10) }, totales: data.totals, coberturaDelivery: data.coverage,
    distritos: data.districts.slice(0, 15), productos: data.products.slice(0, 12), preguntas: data.intents, origen: data.sources,
    horasConMasMensajes: [...data.hours].sort((a, b) => b.count - a.count).slice(0, 4) };
  const prompt = `Eres analista comercial de ${BRAND.name}.
Con estas cifras agregadas de clientes que escribieron por WhatsApp, escribe conclusiones accionables en español peruano, claras y cortas.
No inventes datos que no estén aquí. Si una muestra es pequeña, dilo.
Devuelve SOLO JSON: {"resumen": "2-3 frases", "hallazgos": ["..."], "oportunidades": ["..."], "acciones": ["..."]} (máximo 5 elementos por lista).
DATOS: ${JSON.stringify(facts)}`;
  try {
    const result = await geminiJson(prompt, { maxOutputTokens: 1200 });
    return NextResponse.json({ insights: { resumen: text(result.data.resumen, 600), hallazgos: list(result.data.hallazgos, 5, 260), oportunidades: list(result.data.oportunidades, 5, 260), acciones: list(result.data.acciones, 5, 260), model: result.model } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo generar el análisis con IA." }, { status: 502 });
  }
}
