"use client";
import { useCallback, useEffect, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import Icon from "@/components/icons";
import { ago, Bars, Card, Delta, Empty, HBar, Kpi, PageHeader, pen, int, Spinner, waitLabel } from "@/components/ui";

type Day = { newLeads: number; inbound: number; conversations: number; aiReplies: number; crmReplies: number; phoneReplies: number; sales: number; revenue: number };
type Data = {
  generatedAt: string; today: Day; yesterday: Day;
  waiting: Array<{ id: string; name: string; mode: string; level: string; source: string; headline: string | null; lastInbound: string; lastMessage: string | null; pending: number }>;
  backlog: { waitingOpen: number; waitingLate: number; waitingClosed: number; neverAnswered: number };
  hourly: Array<{ hour: string; inbound: number; replies: number }>;
  pipeline: Record<string, number>; orders: { count: number; total: number }; tasks: { overdue: number; today: number };
  hot: Array<{ id: string; name: string; level: string; product: string | null; updatedAt: string }>;
  health: { lastWebhookAt: string | null; webhookErrors: number; echoes7d: number; phoneReplies7d: number; failed24h: number };
  feed: Array<{ kind: "IN" | "AI" | "HUMAN" | "HANDOFF" | "SALE" | "ORDER"; conversationId: string; name: string; detail: string | null; at: string }>;
  agent: { config: { provider: string; model: string; keyConfigured: boolean; scope: "TEST" | "OFF"; testPhoneLast4: string }; health: "OK" | "WARN" | "ERROR"; lastReplyAt: string | null;
    queue: { pending: number; processing: number; stuck: number }; modes: Record<string, number>; errors: Array<{ name: string; error: string; at: string }>; handoffs: Array<{ label: string; count: number }> };
};

const LEVELS: Array<[string, string]> = [["NEW", "Nuevos"], ["INTERESTED", "Interesados"], ["POTENTIAL", "Potenciales"], ["HOT", "Listos para comprar"], ["PAYMENT_PENDING", "Pago pendiente"], ["WON", "Ganados"], ["LOST", "Perdidos"]];
const LEVEL_LABEL = Object.fromEntries(LEVELS);
const MODE_LABEL: Record<string, string> = { AI: "IA activa", HUMAN: "Asesor", ESCALATED: "Derivado", PAUSED: "Pausado" };
const FEED: Record<string, { label: string; icon: string; tone: string }> = {
  IN: { label: "escribió", icon: "chat", tone: "info" }, AI: { label: "IA respondió", icon: "bot", tone: "brand" }, HUMAN: { label: "Asesor respondió", icon: "user", tone: "ok" },
  HANDOFF: { label: "derivado a asesor", icon: "alert", tone: "warn" }, SALE: { label: "venta pagada", icon: "bag", tone: "ok" }, ORDER: { label: "pedido registrado", icon: "bag", tone: "info" },
};
const chat = (id: string) => `/?conversation=${id}`;

export default function CommandCenter() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/command-center", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error ?? "No se pudo cargar el centro de mando."); return; }
      setData(body); setError(null);
    } catch { setError("Sin conexión con el servidor. Reintentando…"); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    const clock = window.setInterval(() => setTick((value) => value + 1), 30000);
    return () => { window.clearInterval(timer); window.clearInterval(clock); };
  }, [load]);

  const header = <PageHeader eyebrow="Operación en vivo" title="Centro de mando"
    subtitle={data ? <><i className="live-dot" />Actualiza cada 15 s · {ago(data.generatedAt)}</> : "Cargando datos en vivo…"}
    actions={<><a className="btn ghost" href="/metrics"><Icon name="chart" size={16} />Métricas del periodo</a><button className="btn" onClick={() => void load()}><Icon name="refresh" size={16} />Actualizar</button></>} />;

  if (!data) return <main className="app-shell"><AppSidebar /><section className="page">{header}{error ? <div className="alert danger">{error}{error.includes("administradores") && <> <a href="/">Ir a conversaciones</a></>}</div> : <Spinner />}</section></main>;

  const { today: t, yesterday: y, backlog, agent } = data;
  const repliesToday = t.aiReplies + t.crmReplies + t.phoneReplies;
  const repliesYesterday = y.aiReplies + y.crmReplies + y.phoneReplies;
  const pipelineTotal = Object.values(data.pipeline).reduce((sum, value) => sum + value, 0);
  const agentTone = agent.health === "ERROR" ? "danger" : agent.health === "WARN" ? "warn" : "ok";
  const phoneOnly = data.health.echoes7d === 0 && data.health.phoneReplies7d > 0;

  return <main className="app-shell"><AppSidebar /><section className="page">
    {header}
    {error && <div className="alert warn">{error}</div>}
    {backlog.waitingLate > 0 && <a className="alert danger is-link" href="/?filter=waiting"><Icon name="clock" /><span><b>{backlog.waitingLate} {backlog.waitingLate === 1 ? "cliente espera" : "clientes esperan"} respuesta hace más de 15 minutos.</b> Responder rápido es lo que más sube la venta.</span><Icon name="arrow" /></a>}

    <div className="kpi-grid">
      <Kpi icon="users" label="Leads nuevos hoy" value={int(t.newLeads)} foot={<Delta now={t.newLeads} before={y.newLeads} />} />
      <Kpi icon="chat" label="Mensajes de clientes" value={int(t.inbound)} foot={<><span>{int(t.conversations)} chats activos</span> · <Delta now={t.inbound} before={y.inbound} /></>} />
      <Kpi icon="send" label="Respuestas enviadas" value={int(repliesToday)} foot={<span>IA {t.aiReplies} · CRM {t.crmReplies} · celular {t.phoneReplies}</span>} />
      <Kpi icon="clock" label="Esperando respuesta" value={int(backlog.waitingOpen)} tone={backlog.waitingLate ? "alert" : backlog.waitingOpen ? "warn" : "ok"} href="/?filter=waiting" foot={backlog.waitingLate ? `${backlog.waitingLate} con más de 15 min` : "dentro de la ventana de 24 h"} />
      <Kpi icon="bag" label="Ventas hoy" value={pen(t.revenue)} foot={<><span>{t.sales} pagadas</span> · <Delta now={t.revenue} before={y.revenue} /></>} />
    </div>

    <div className="grid-main">
      <Card title="Atender ahora" subtitle="Clientes cuyo último mensaje sigue sin respuesta (ventana de 24 h abierta). El que más espera, primero." action={<a className="link" href="/?filter=waiting">Ver bandeja <Icon name="arrow" size={14} /></a>}>
        {data.waiting.length ? <ul className="queue-list">{data.waiting.map((row) => {
          const minutes = (Date.now() - new Date(row.lastInbound).getTime()) / 60000;
          return <li key={row.id}><a href={chat(row.id)}>
            <span className="avatar-sm">{row.name.slice(0, 1).toUpperCase()}</span>
            <span className="queue-copy"><b>{row.name}</b><em>{row.lastMessage || "Mensaje sin texto (audio, imagen o sticker)"}</em>
              <small>{MODE_LABEL[row.mode] ?? row.mode}{row.level && row.level !== "NEW" ? ` · ${LEVEL_LABEL[row.level] ?? row.level}` : ""}{row.source === "META_AD" ? " · Anuncio" : ""}{row.pending > 1 ? ` · ${row.pending} mensajes` : ""}</small></span>
            <span className={`wait-chip ${minutes > 60 ? "danger" : minutes > 15 ? "warn" : ""}`}><Icon name="clock" size={13} />{waitLabel(row.lastInbound)}</span>
          </a></li>;
        })}</ul> : <Empty title="Todo al día 🎉">No hay clientes esperando respuesta dentro de la ventana de 24 h.</Empty>}
        {(backlog.waitingClosed > 0 || backlog.neverAnswered > 0) && <p className="hint">{backlog.waitingClosed > 0 && <>{backlog.waitingClosed} conversaciones quedaron sin respuesta y ya pasaron 24 h (para escribirles hace falta una plantilla aprobada). </>}{backlog.neverAnswered > 0 && <>{backlog.neverAnswered} nunca recibieron respuesta registrada en el CRM.</>}</p>}
      </Card>

      <Card title="Agente IA" action={<a className="link" href="/agent">Controlar <Icon name="arrow" size={14} /></a>} className="agent-card">
        <div className="agent-status"><span className={`status-dot ${agentTone}`} /><div><b>{agent.health === "ERROR" ? "Sin configurar" : agent.config.scope === "TEST" ? "Modo prueba" : "Apagado"}</b>
          <small>{agent.health === "ERROR" ? "Falta la clave de IA o el modelo en EasyPanel" : agent.config.scope === "TEST" ? `Responde solo al número de prueba ••••${agent.config.testPhoneLast4}` : "No responde a ningún cliente (falta AI_TEST_PHONE)"}</small></div></div>
        <dl className="facts">
          <div><dt>Proveedor</dt><dd>{agent.config.provider}</dd></div>
          <div><dt>Modelo</dt><dd>{agent.config.model || "—"}</dd></div>
          <div><dt>Última respuesta</dt><dd>{ago(agent.lastReplyAt)}</dd></div>
          <div><dt>En cola</dt><dd>{agent.queue.pending + agent.queue.processing}{agent.queue.stuck ? <b className="text-danger"> · {agent.queue.stuck} trabado</b> : ""}</dd></div>
        </dl>
        <div className="mode-strip">{Object.entries(MODE_LABEL).map(([mode, label]) => <span key={mode} className={`mode-chip m-${mode.toLowerCase()}`}>{label} <b>{agent.modes[mode] ?? 0}</b></span>)}</div>
        {agent.errors[0] && <p className="hint danger">Último error: {agent.errors[0].error.slice(0, 120)} · {ago(agent.errors[0].at)}</p>}
        {(agent.modes.ESCALATED ?? 0) > 0 && <a className="btn block warn" href="/agent#derivados">{agent.modes.ESCALATED} {agent.modes.ESCALATED === 1 ? "chat derivado espera" : "chats derivados esperan"} a un asesor</a>}
      </Card>
    </div>

    <div className="grid-3">
      <Card title="Actividad de las últimas 24 h" subtitle={<><i className="legend s0" />Mensajes de clientes <i className="legend s1" />Respuestas</>} className="span-2">
        <Bars data={data.hourly} keys={["inbound", "replies"]} labels={[(row) => `${row.hour}:00 · clientes`, (row) => `${row.hour}:00 · respuestas`]} height={170} />
        <div className="axis">{data.hourly.map((row, index) => <span key={index}>{index % 3 === 0 ? `${row.hour}h` : ""}</span>)}</div>
      </Card>
      <Card title="Pendientes del equipo">
        <ul className="stat-list">
          <li><a href="/tasks"><span><Icon name="check" size={16} />Seguimientos vencidos</span><b className={data.tasks.overdue ? "text-danger" : ""}>{data.tasks.overdue}</b></a></li>
          <li><a href="/tasks"><span><Icon name="clock" size={16} />Seguimientos para hoy</span><b>{data.tasks.today}</b></a></li>
          <li><a href="/opportunities"><span><Icon name="bag" size={16} />Pedidos por cobrar</span><b>{data.orders.count} · {pen(data.orders.total)}</b></a></li>
          <li><a href="/agent#derivados"><span><Icon name="alert" size={16} />Derivados a asesor</span><b className={(agent.modes.ESCALATED ?? 0) ? "text-warn" : ""}>{agent.modes.ESCALATED ?? 0}</b></a></li>
        </ul>
      </Card>
    </div>

    <div className="grid-3">
      <Card title="Embudo actual" subtitle="Todas las conversaciones según su etapa" action={<a className="link" href="/opportunities">Oportunidades <Icon name="arrow" size={14} /></a>}>
        {LEVELS.map(([level, label]) => <HBar key={level} label={label} value={data.pipeline[level] ?? 0} total={pipelineTotal} tone={level === "WON" ? "ok" : level === "LOST" ? "muted" : level === "HOT" || level === "PAYMENT_PENDING" ? "brand" : ""} />)}
      </Card>
      <Card title="Clientes calientes" subtitle="Listos para comprar o con pago pendiente">
        {data.hot.length ? <ul className="mini-list">{data.hot.map((row) => <li key={row.id}><a href={chat(row.id)}><b>{row.name}</b><span>{LEVEL_LABEL[row.level]}{row.product ? ` · ${row.product}` : ""}</span><small>{ago(row.updatedAt)}</small></a></li>)}</ul> : <Empty title="Sin clientes calientes">Cuando un lead esté listo para comprar aparecerá aquí.</Empty>}
      </Card>
      <Card title="Actividad en vivo">
        <ul className="feed">{data.feed.map((item, index) => { const meta = FEED[item.kind]; return <li key={index}><a href={chat(item.conversationId)}>
          <span className={`feed-icon ${meta.tone}`}><Icon name={meta.icon} size={14} /></span>
          <span><b>{item.kind === "IN" ? item.name : meta.label}</b> {item.kind === "IN" ? meta.label : `· ${item.name}`}
            <em>{item.kind === "SALE" || item.kind === "ORDER" ? pen(Number(item.detail)) : item.kind === "HANDOFF" ? handoffText(item.detail) : (item.detail || "Mensaje multimedia").slice(0, 90)}</em></span>
          <small>{ago(item.at)}</small></a></li>; })}</ul>
      </Card>
    </div>

    <Card title="Calidad de los datos" subtitle="Qué tan completo es lo que ve el CRM" className="health-card">
      <div className="health-grid">
        <div className={`health-item ${data.health.lastWebhookAt && Date.now() - new Date(data.health.lastWebhookAt).getTime() < 6 * 3600_000 ? "ok" : "warn"}`}><Icon name="plug" /><span><b>WhatsApp → CRM</b><small>Último evento {ago(data.health.lastWebhookAt)}{data.health.webhookErrors ? ` · ${data.health.webhookErrors} errores en 24 h` : " · sin errores"}</small></span></div>
        <div className={`health-item ${phoneOnly ? "warn" : "ok"}`}><Icon name="phone" /><span><b>Respuestas desde el celular</b><small>{phoneOnly ? `${data.health.phoneReplies7d} respuestas enviadas desde la app en 7 días llegaron sin texto. Activa el evento "whatsapp.smb.message.echoes" en el webhook de YCloud para verlas en el chat.` : data.health.echoes7d ? `${data.health.echoes7d} mensajes del celular sincronizados en 7 días.` : "Sin respuestas desde el celular en 7 días."}</small></span></div>
        <div className={`health-item ${data.health.failed24h ? "warn" : "ok"}`}><Icon name="send" /><span><b>Entrega de mensajes</b><small>{data.health.failed24h ? `${data.health.failed24h} mensajes fallaron en 24 h.` : "Sin fallos de entrega en 24 h."}</small></span></div>
      </div>
    </Card>
  </section></main>;
}

function handoffText(reason: string | null) {
  return ({ COMPLAINT: "Reclamo del cliente", UNANSWERED: "Pregunta sin información aprobada", AUDIO_UNCLEAR: "Audio no comprendido", PROCESSING_ERROR: "Error de la IA" } as Record<string, string>)[reason ?? ""] ?? "Necesita un asesor";
}
