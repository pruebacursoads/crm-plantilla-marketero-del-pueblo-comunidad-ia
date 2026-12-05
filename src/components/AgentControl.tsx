"use client";
import { useCallback, useEffect, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import Icon from "@/components/icons";
import { ago, Card, Empty, HBar, Kpi, PageHeader, pen, int, Spinner } from "@/components/ui";

type Row = { id: string; name: string; updatedAt: string; mode?: string; reason?: string | null; reasonLabel?: string; handoffAt?: string | null };
type Overview = {
  config: { provider: string; model: string; keyConfigured: boolean; scope: "TEST" | "OFF"; testPhoneLast4: string; ratesConfigured: boolean };
  health: "OK" | "WARN" | "ERROR"; queue: { pending: number; processing: number; stuck: number }; lastReplyAt: string | null;
  errors: Array<{ conversationId: string; name: string; error: string; at: string }>;
  week: { replies: number; conversations: number; calls: number; tokens: number; costUsd: number; costPen: number; handoffs: Array<{ label: string; count: number }>; audioFailures: number };
  modes: { AI: number; HUMAN: number; ESCALATED: number; PAUSED: number };
  escalated: Row[]; human: Row[];
  recent: Array<{ conversationId: string; name: string; body: string | null; contentType: string; status: string | null; at: string }>;
  knowledge: { approved: number; drafts: number; products: number; productsWithPhoto: number; lastPublishedAt: string | null };
};
const STATUS: Record<string, string> = { READ: "Leído", DELIVERED: "Entregado", SENT: "Enviado", ACCEPTED: "Aceptado", FAILED: "Falló", PENDING: "Pendiente" };
const chat = (id: string) => `/?conversation=${id}`;

export default function AgentControl() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/agent", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error ?? "No se pudo cargar el estado del agente."); return; }
      setData(body); setError(null);
    } catch { setError("Sin conexión con el servidor."); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20000);
    return () => window.clearInterval(timer);
  }, [load]);

  const setMode = async (ids: string[], mode: "AI" | "HUMAN") => {
    if (!ids.length || busy) return;
    setBusy(true); setNotice(null);
    try {
      const response = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, mode }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "No se pudo cambiar el modo.");
      setNotice(mode === "AI" ? `${body.updated} ${body.updated === 1 ? "chat volvió" : "chats volvieron"} al modo IA.` : `Tomaste el control de ${body.updated} ${body.updated === 1 ? "chat" : "chats"}.`);
      setSelected(new Set());
      await load();
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "No se pudo cambiar el modo."); }
    finally { setBusy(false); }
  };
  const toggle = (id: string) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const header = <PageHeader eyebrow="Agente IA" title="Control del agente" subtitle="Estado, cola, errores y qué chats atiende la IA o un asesor."
    actions={<><a className="btn ghost" href="/knowledge"><Icon name="book" size={16} />Base de conocimiento</a><button className="btn" onClick={() => void load()}><Icon name="refresh" size={16} />Actualizar</button></>} />;
  if (!data) return <main className="app-shell"><AppSidebar /><section className="page">{header}{error ? <div className="alert danger">{error}</div> : <Spinner />}</section></main>;

  const { config, week, modes, knowledge } = data;
  const tone = data.health === "ERROR" ? "danger" : data.health === "WARN" ? "warn" : "ok";
  const totalModes = modes.AI + modes.HUMAN + modes.ESCALATED + modes.PAUSED;
  const list = (rows: Row[], kind: "escalated" | "human") => {
    const ids = rows.map((row) => row.id);
    const chosen = ids.filter((id) => selected.has(id));
    return rows.length ? <>
      <div className="bulk-bar">
        <label className="check"><input type="checkbox" checked={chosen.length === ids.length} onChange={() => setSelected((current) => { const next = new Set(current); const all = chosen.length === ids.length; ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; })} />Seleccionar todo</label>
        <button className="btn sm" disabled={!chosen.length || busy} onClick={() => void setMode(chosen, "AI")}><Icon name="bot" size={14} />Devolver a la IA ({chosen.length})</button>
        {kind === "escalated" && <button className="btn sm ghost" disabled={!chosen.length || busy} onClick={() => void setMode(chosen, "HUMAN")}><Icon name="user" size={14} />Tomar control ({chosen.length})</button>}
      </div>
      <ul className="select-list">{rows.map((row) => <li key={row.id} className={selected.has(row.id) ? "is-selected" : ""}>
        <input type="checkbox" aria-label={`Seleccionar ${row.name}`} checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
        <span className="avatar-sm">{row.name.slice(0, 1).toUpperCase()}</span>
        <span className="queue-copy"><b>{row.name}</b><small>{kind === "escalated" ? `${row.reasonLabel} · ${ago(row.handoffAt ?? row.updatedAt)}` : `${row.mode === "PAUSED" ? "IA pausada" : "Asesor a cargo"} · ${ago(row.updatedAt)}`}</small></span>
        <a className="btn sm ghost" href={chat(row.id)}>Abrir chat</a>
        <button className="btn sm" disabled={busy} onClick={() => void setMode([row.id], "AI")} title="La IA vuelve a atender este chat (solo responde al número de prueba)">Devolver a IA</button>
      </li>)}</ul>
    </> : <Empty title={kind === "escalated" ? "Ningún chat derivado" : "Ningún chat en control humano"}>{kind === "escalated" ? "Cuando la IA no sepa responder o detecte un reclamo, el chat aparecerá aquí." : "Los chats que un asesor tome aparecerán aquí."}</Empty>;
  };

  return <main className="app-shell"><AppSidebar /><section className="page">
    {header}
    {error && <div className="alert warn">{error}</div>}
    {notice && <div className="alert info" role="status">{notice}</div>}

    <section className={`agent-hero ${tone}`}>
      <div className="agent-hero-main"><span className={`status-dot lg ${tone}`} />
        <div><p className="eyebrow">Estado del agente</p>
          <h2>{data.health === "ERROR" ? "Falta configurar la IA" : config.scope === "TEST" ? "Modo prueba" : "Agente apagado"}</h2>
          <p>{data.health === "ERROR" ? <>Falta la clave de IA (OPENROUTER_API_KEY o GOOGLE_AI_API_KEY) o el modelo (GOOGLE_AI_MODEL) en EasyPanel. Mientras tanto la IA no responde a nadie.</> : config.scope === "TEST" ? <>La IA responde <b>solo al número de prueba ••••{config.testPhoneLast4}</b>. Los demás clientes no reciben respuestas automáticas: atiéndelos desde la bandeja o el celular.</> : "AI_TEST_PHONE está vacío: la IA no responde a nadie."}</p>
          {data.health === "WARN" && <p className="text-warn">Hay errores recientes o trabajos trabados en la cola. Revisa la sección de errores.</p>}
        </div></div>
      <dl className="facts hero-facts">
        <div><dt>Proveedor</dt><dd>{config.provider}</dd></div>
        <div><dt>Modelo</dt><dd>{config.model || "—"}</dd></div>
        <div><dt>Clave de IA</dt><dd>{config.keyConfigured ? "Configurada" : "Falta"}</dd></div>
        <div><dt>Última respuesta</dt><dd>{ago(data.lastReplyAt)}</dd></div>
        <div><dt>Cola</dt><dd>{data.queue.pending} pendientes · {data.queue.processing} en proceso{data.queue.stuck ? ` · ${data.queue.stuck} trabados` : ""}</dd></div>
      </dl>
      <p className="hero-note"><Icon name="alert" size={14} />El alcance de la IA se cambia solo en EasyPanel (variable AI_TEST_PHONE). Este panel no lo modifica.</p>
    </section>

    <div className="kpi-grid">
      <Kpi icon="send" label="Respuestas (7 días)" value={int(week.replies)} foot={`${week.conversations} chats atendidos`} />
      <Kpi icon="bot" label="Llamadas al modelo" value={int(week.calls)} foot={`${int(week.tokens)} tokens`} />
      <Kpi icon="bag" label="Costo IA (7 días)" value={config.ratesConfigured ? pen(week.costPen) : "—"} foot={config.ratesConfigured ? `US$ ${week.costUsd.toFixed(3)}` : "Configura las tarifas en EasyPanel"} />
      <Kpi icon="alert" label="Derivados ahora" value={int(modes.ESCALATED)} tone={modes.ESCALATED ? "warn" : "ok"} foot={`${week.handoffs.reduce((sum, row) => sum + row.count, 0)} derivaciones en 7 días`} />
      <Kpi icon="phone" label="Audios no entendidos" value={int(week.audioFailures)} tone={week.audioFailures ? "warn" : undefined} foot="últimos 7 días" />
    </div>

    <div className="grid-main">
      <Card title="Derivados a un asesor" subtitle="La IA dejó de responder en estos chats hasta que alguien los atienda." className="anchor" action={<span id="derivados" />}>
        {list(data.escalated, "escalated")}
      </Card>
      <Card title="¿Quién atiende los chats?" subtitle={`${int(totalModes)} conversaciones`}>
        <HBar label="IA activa" value={modes.AI} total={totalModes} tone="brand" />
        <HBar label="Asesor a cargo" value={modes.HUMAN} total={totalModes} tone="ok" />
        <HBar label="Derivado (esperando asesor)" value={modes.ESCALATED} total={totalModes} tone="warn" />
        <HBar label="Pausado" value={modes.PAUSED} total={totalModes} tone="muted" />
        <p className="hint">“IA activa” significa que la IA puede tomar el chat, pero hoy solo contesta al número de prueba.</p>
        <h3 className="sub">Motivos de derivación (7 días)</h3>
        {week.handoffs.length ? week.handoffs.map((row) => <HBar key={row.label} label={row.label} value={row.count} total={Math.max(...week.handoffs.map((item) => item.count))} tone="warn" />) : <p className="hint">Sin derivaciones esta semana.</p>}
      </Card>
    </div>

    <div className="grid-2">
      <Card title="En control humano o pausados" subtitle="Devuélvelos a la IA cuando ya no necesiten a un asesor.">{list(data.human, "human")}</Card>
      <Card title="Errores recientes" subtitle="Fallos de la IA en los últimos 7 días">
        {data.errors.length ? <ul className="error-list">{data.errors.map((row, index) => <li key={index}><a href={chat(row.conversationId)}><b>{row.name}</b><code>{row.error.slice(0, 180)}</code><small>{ago(row.at)}</small></a></li>)}</ul> : <Empty title="Sin errores 🎉">La IA no registró fallos esta semana.</Empty>}
      </Card>
    </div>

    <div className="grid-2">
      <Card title="Últimas respuestas de la IA" subtitle="Para revisar el tono y la exactitud">
        {data.recent.length ? <ul className="reply-list">{data.recent.map((row, index) => <li key={index}><a href={chat(row.conversationId)}>
          <span className="reply-head"><b>{row.name}</b><small>{ago(row.at)}{row.status ? ` · ${STATUS[row.status] ?? row.status}` : ""}</small></span>
          <p className={row.status === "FAILED" ? "text-danger" : ""}>{row.contentType === "image" ? "📷 Foto del producto" : (row.body || "").slice(0, 220)}</p>
        </a></li>)}</ul> : <Empty title="La IA aún no respondió" />}
      </Card>
      <Card title="Base de conocimiento" subtitle="Solo lo APROBADO alimenta a la IA" action={<a className="link" href="/knowledge">Editar <Icon name="arrow" size={14} /></a>}>
        <dl className="facts">
          <div><dt>Fichas aprobadas</dt><dd>{knowledge.approved}</dd></div>
          <div><dt>Borradores sin aprobar</dt><dd className={knowledge.drafts ? "text-warn" : ""}>{knowledge.drafts}</dd></div>
          <div><dt>Productos publicados</dt><dd>{knowledge.products}</dd></div>
          <div><dt>Productos con foto</dt><dd className={knowledge.productsWithPhoto < knowledge.products ? "text-warn" : ""}>{knowledge.productsWithPhoto} de {knowledge.products}</dd></div>
          <div><dt>Última publicación</dt><dd>{ago(knowledge.lastPublishedAt)}</dd></div>
        </dl>
        {knowledge.drafts > 0 && <p className="hint">Tienes {knowledge.drafts} borradores: la IA no los usa hasta que los apruebes.</p>}
      </Card>
    </div>
  </section></main>;
}
