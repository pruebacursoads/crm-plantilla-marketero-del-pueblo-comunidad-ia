"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import Icon from "@/components/icons";
import { Bars, Card, duration, Empty, HBar, Heatmap, Kpi, PageHeader, pct, pen, int, Spinner } from "@/components/ui";

type Analytics = {
  range: { from: string; to: string };
  summary: { leads: number; replied: number; unanswered: number; converted: number; medianReplySeconds: number | null; medianAiSeconds: number | null; medianCrmSeconds: number | null; medianPhoneSeconds: number | null;
    firstByAi: number; firstByCrm: number; firstByPhone: number; within15: number; activeConversations: number; inboundMessages: number };
  sources: Array<{ source: string; leads: number; replied: number; paid: number }>;
  ads: Array<{ headline: string; leads: number; replied: number; hot: number; paid: number }>;
  funnel: { leads: number; replied: number; interested: number; hot: number; ordered: number; paid: number; lost: number };
  sales: { paid: number; revenue: number; aiRevenue: number; humanRevenue: number; aiSales: number; humanSales: number; unknownSales: number; pending: number; pendingTotal: number };
  ai: { replies: number; conversations: number; calls: number; tokens: number; costUsd: number; costPen: number; ratesConfigured: boolean; audioFailures: number; handoffs: Array<{ label: string; count: number }> };
  daily: Array<{ day: string; leads: number; inbound: number; replies: number; revenue: number }>;
  heatmap: Array<{ dow: number; hour: number; count: number }>;
  delivery: Array<{ label: string; value: number }>;
  whatsapp: { allowance: { limit: number; used: number; remaining: number; percent: number }; paidMessages: number; delivered: number; costPen: number };
};

const SOURCE_LABEL: Record<string, string> = { META_AD: "Anuncio de Meta", META_POST: "Publicación de Meta", META_ENTRY_UNSPECIFIED: "Entrada Meta sin detalle", UNKNOWN: "Directo / sin origen" };
const DELIVERY_LABEL: Record<string, string> = { READ: "Leídos", DELIVERED: "Entregados", SENT: "Enviados", ACCEPTED: "Aceptados", FAILED: "Fallidos", PENDING: "Pendientes" };
const PRESETS: Array<[string, number]> = [["Hoy", 0], ["7 días", 6], ["30 días", 29], ["90 días", 89]];
const limaDate = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(date);
const shortDay = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString("es-PE", { day: "numeric", month: "short" });

export default function MetricsDashboard() {
  const [range, setRange] = useState(() => ({ from: limaDate(new Date(Date.now() - 29 * 86400000)), to: limaDate(new Date()) }));
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ from: new Date(`${range.from}T00:00:00-05:00`).toISOString(), to: new Date(`${range.to}T23:59:59.999-05:00`).toISOString() });
      const response = await fetch(`/api/analytics?${params}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error ?? "No se pudieron cargar las métricas."); return; }
      setData(body); setError(null);
    } catch { setError("Sin conexión con el servidor."); }
    finally { setLoading(false); }
  }, [range]);
  useEffect(() => { void load(); }, [load]);

  const activePreset = useMemo(() => PRESETS.find(([, days]) => range.to === limaDate(new Date()) && range.from === limaDate(new Date(Date.now() - days * 86400000)))?.[0], [range]);
  const header = <PageHeader eyebrow="Inteligencia comercial" title="Métricas" subtitle="Leads contados por la fecha de su primer mensaje. Todas las tarjetas usan el mismo grupo de personas."
    actions={<div className="range-bar">
      <div className="seg" role="group" aria-label="Periodo">{PRESETS.map(([label, days]) => <button key={label} className={activePreset === label ? "active" : ""} onClick={() => setRange({ from: limaDate(new Date(Date.now() - days * 86400000)), to: limaDate(new Date()) })}>{label}</button>)}</div>
      <label className="date-input"><span>Desde</span><input type="date" value={range.from} max={range.to} onChange={(event) => event.target.value && setRange((value) => ({ ...value, from: event.target.value }))} /></label>
      <label className="date-input"><span>Hasta</span><input type="date" value={range.to} min={range.from} onChange={(event) => event.target.value && setRange((value) => ({ ...value, to: event.target.value }))} /></label>
    </div>} />;

  if (!data) return <main className="app-shell"><AppSidebar /><section className="page">{header}{error ? <div className="alert danger">{error}</div> : <Spinner />}</section></main>;
  const { summary: s, funnel: f, sales, ai } = data;
  const replyRate = pct(s.replied, s.leads);
  const phoneShare = pct(s.firstByPhone, s.replied);
  const maxSource = Math.max(1, ...data.sources.map((row) => row.leads));
  const deliveryTotal = data.delivery.reduce((sum, row) => sum + row.value, 0);
  const funnelSteps: Array<[string, number, string]> = [["Leads nuevos", f.leads, "Escribieron por primera vez"], ["Respondidos", f.replied, "Recibieron respuesta"], ["Interesados", f.interested, "Mostraron interés"], ["Listos para comprar", f.hot, "Calientes o con pedido"], ["Con pedido", f.ordered, "Pedido registrado"], ["Pagaron", f.paid, "Venta cerrada"]];

  return <main className="app-shell"><AppSidebar /><section className={`page ${loading ? "is-loading" : ""}`}>
    {header}
    {error && <div className="alert warn">{error}</div>}
    {phoneShare >= 30 && <div className="alert info"><Icon name="phone" /><span>El {phoneShare}% de las primeras respuestas se enviaron <b>desde la app del celular</b>. El CRM ve que se entregaron, pero no su texto. Para verlas completas, activa el evento <code>whatsapp.smb.message.echoes</code> en el webhook de YCloud.</span></div>}

    <div className="kpi-grid">
      <Kpi icon="users" label="Leads nuevos" value={int(s.leads)} foot={`${int(s.activeConversations)} chats con actividad · ${int(s.inboundMessages)} mensajes`} />
      <Kpi icon="send" label="Tasa de respuesta" value={`${replyRate}%`} tone={replyRate < 70 ? "alert" : replyRate < 90 ? "warn" : "ok"} foot={`${int(s.replied)} respondidos · ${int(s.unanswered)} sin respuesta`} />
      <Kpi icon="clock" label="Tiempo de 1.ª respuesta" value={duration(s.medianReplySeconds)} foot={`mediana · ${pct(s.within15, s.replied)}% en menos de 15 min`} />
      <Kpi icon="bag" label="Ventas del periodo" value={pen(sales.revenue)} foot={`${sales.paid} pagadas · conversión ${pct(s.converted, s.leads)}%`} />
      <Kpi icon="bot" label="Respuestas de la IA" value={int(ai.replies)} foot={`${ai.conversations} chats · ${ai.ratesConfigured ? pen(ai.costPen) : "tarifa sin configurar"}`} />
    </div>

    <div className="grid-main">
      <Card title="Embudo de ventas" subtitle="Cada paso sobre los mismos leads nuevos del periodo">
        <ol className="funnel">{funnelSteps.map(([label, value, hint], index) => <li key={label} style={{ ["--w" as string]: `${f.leads ? Math.max(6, value / f.leads * 100) : 0}%` }}>
          <div className="funnel-bar"><b>{int(value)}</b><span>{label}</span></div>
          <small>{index === 0 ? hint : `${pct(value, f.leads)}% del total · ${hint.toLowerCase()}`}</small>
        </li>)}</ol>
        {f.lost > 0 && <p className="hint">{f.lost} leads marcados como perdidos.</p>}
      </Card>
      <Card title="¿Quién respondió primero?" subtitle="Velocidad por canal (mediana)">
        <div className="channel-list">
          <div className="channel"><span className="feed-icon brand"><Icon name="bot" size={15} /></span><span><b>IA</b><small>{s.firstByAi} chats</small></span><strong>{duration(s.medianAiSeconds)}</strong></div>
          <div className="channel"><span className="feed-icon ok"><Icon name="user" size={15} /></span><span><b>Asesor en el CRM</b><small>{s.firstByCrm} chats</small></span><strong>{duration(s.medianCrmSeconds)}</strong></div>
          <div className="channel"><span className="feed-icon info"><Icon name="phone" size={15} /></span><span><b>App del celular</b><small>{s.firstByPhone} chats · estimado por entrega</small></span><strong>{duration(s.medianPhoneSeconds)}</strong></div>
          <div className="channel muted"><span className="feed-icon danger"><Icon name="alert" size={15} /></span><span><b>Sin respuesta</b><small>leads que nadie atendió</small></span><strong>{int(s.unanswered)}</strong></div>
        </div>
      </Card>
    </div>

    <Card title="Evolución diaria" subtitle={<><i className="legend s0" />Mensajes de clientes <i className="legend s1" />Respuestas · <b>{int(data.daily.reduce((sum, row) => sum + row.leads, 0))}</b> leads nuevos</>}>
      {data.daily.length ? <>
        <Bars data={data.daily} keys={["inbound", "replies"]} labels={[(row) => `${shortDay(String(row.day))} · clientes`, (row) => `${shortDay(String(row.day))} · respuestas`]} height={180} />
        <div className="axis">{data.daily.map((row, index) => <span key={row.day}>{index % Math.ceil(data.daily.length / 8) === 0 ? shortDay(row.day) : ""}</span>)}</div>
      </> : <Empty title="Sin actividad en el periodo" />}
    </Card>

    <div className="grid-2">
      <Card title="Origen de los leads" subtitle="Leads, respuesta y ventas por canal de entrada">
        {data.sources.length ? data.sources.map((row) => <HBar key={row.source} label={SOURCE_LABEL[row.source] ?? row.source} value={row.leads} total={maxSource} tone={row.source === "META_AD" ? "brand" : ""} detail={`· ${pct(row.replied, row.leads)}% resp. · ${row.paid} ventas`} />) : <Empty title="Sin leads en el periodo" />}
      </Card>
      <Card title="Rendimiento por anuncio" subtitle="Leads que llegaron desde anuncios o publicaciones" action={<a className="link" href="/campaigns">Campañas <Icon name="arrow" size={14} /></a>}>
        {data.ads.length ? <table className="table compact"><thead><tr><th>Anuncio</th><th>Leads</th><th>Resp.</th><th>Calientes</th><th>Ventas</th></tr></thead><tbody>
          {data.ads.map((row) => <tr key={row.headline}><td title={row.headline}>{row.headline}</td><td>{row.leads}</td><td>{pct(row.replied, row.leads)}%</td><td>{row.hot}</td><td>{row.paid}</td></tr>)}
        </tbody></table> : <Empty title="Sin leads de anuncios en el periodo" />}
      </Card>
    </div>

    <div className="grid-2">
      <Card title="¿Cuándo escriben los clientes?" subtitle="Mensajes recibidos por día y hora (Lima)">
        {data.heatmap.length ? <Heatmap cells={data.heatmap} /> : <Empty title="Sin mensajes en el periodo" />}
      </Card>
      <Card title="Ventas" subtitle="Pedidos pagados en el periodo">
        <div className="split-stat"><div><small>Cerradas con IA</small><b>{pen(sales.aiRevenue)}</b><span>{sales.aiSales} ventas</span></div><div><small>Cerradas por asesor</small><b>{pen(sales.humanRevenue)}</b><span>{sales.humanSales} ventas</span></div></div>
        {sales.unknownSales > 0 && <p className="hint">{sales.unknownSales} ventas sin registrar quién las cerró.</p>}
        <ul className="stat-list"><li><a href="/opportunities"><span><Icon name="bag" size={16} />Pedidos pendientes de pago (al día de hoy)</span><b>{sales.pending} · {pen(sales.pendingTotal)}</b></a></li></ul>
      </Card>
    </div>

    <div className="grid-3">
      <Card title="Agente IA en el periodo" action={<a className="link" href="/agent">Control <Icon name="arrow" size={14} /></a>}>
        <dl className="facts">
          <div><dt>Respuestas</dt><dd>{int(ai.replies)}</dd></div>
          <div><dt>Llamadas al modelo</dt><dd>{int(ai.calls)}</dd></div>
          <div><dt>Tokens</dt><dd>{int(ai.tokens)}</dd></div>
          <div><dt>Costo estimado</dt><dd>{ai.ratesConfigured ? `${pen(ai.costPen)} (US$ ${ai.costUsd.toFixed(3)})` : "Configura las tarifas"}</dd></div>
          <div><dt>Audios no entendidos</dt><dd>{ai.audioFailures}</dd></div>
        </dl>
      </Card>
      <Card title="Derivaciones a asesor" subtitle="Por qué la IA pasó el chat a una persona">
        {ai.handoffs.length ? ai.handoffs.map((row) => <HBar key={row.label} label={row.label} value={row.count} total={Math.max(...ai.handoffs.map((item) => item.count))} tone="warn" />) : <Empty title="Sin derivaciones">La IA no necesitó pasar chats a un asesor.</Empty>}
      </Card>
      <Card title="Entrega y costo de WhatsApp">
        {deliveryTotal ? data.delivery.sort((a, b) => b.value - a.value).map((row) => <HBar key={row.label} label={DELIVERY_LABEL[row.label] ?? row.label} value={row.value} total={deliveryTotal} tone={row.label === "FAILED" ? "danger" : row.label === "READ" ? "ok" : ""} />) : <Empty title="Sin mensajes enviados desde el CRM" />}
        <p className="hint">Este mes: {data.whatsapp.allowance.used} de {int(data.whatsapp.allowance.limit)} conversaciones de servicio gratis · {data.whatsapp.paidMessages} mensajes con costo ({pen(data.whatsapp.costPen)}).</p>
      </Card>
    </div>
  </section></main>;
}
