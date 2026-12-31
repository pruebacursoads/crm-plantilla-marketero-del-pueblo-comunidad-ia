"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import Icon from "@/components/icons";
import { ago, Bars, Card, Empty, HBar, Kpi, PageHeader, pct, pen, int, Spinner } from "@/components/ui";

type Profile = { conversationId: string; name: string; phone: string; source: string; headline: string | null; level: string; district: string | null; districtFrom: "ficha" | "mensaje" | null;
  address: string | null; products: string[]; intents: string[]; messages: number; firstAt: string | null; lastAt: string | null; orders: number; paidOrders: number; paidTotal: number; bought: Record<string, number> };
type Data = {
  generatedAt: string; coverage: string[]; truncated: boolean;
  totals: { customers: number; messages: number; withDistrict: number; withAddress: number; askedProduct: number; ordered: number; buyers: number; revenue: number; avgTicket: number; repeatBuyers: number; outsideCoverage: number };
  districts: Array<{ name: string; covered: boolean; chats: number; withAddress: number; ordered: number; buyers: number; revenue: number }>;
  products: Array<{ title: string; chats: number; mentions: number; buyers: number; units: number }>;
  intents: Array<{ id: string; label: string; chats: number }>;
  sources: Array<{ source: string; chats: number; buyers: number; revenue: number }>;
  hours: Array<{ hour: number; count: number }>;
  profiles: Profile[];
};
type Insights = { resumen: string; hallazgos: string[]; oportunidades: string[]; acciones: string[]; model: string };
type SortKey = "paidTotal" | "lastAt" | "messages" | "name" | "district";

const SOURCE: Record<string, string> = { META_AD: "Anuncio", META_POST: "Publicación", META_ENTRY_UNSPECIFIED: "Meta", UNKNOWN: "Directo" };
const INTENT: Record<string, string> = { PRICE: "Precio", DELIVERY: "Delivery", PAYMENT: "Pago", BUY: "Quiere comprar", MENU: "Sabores/fotos", INGREDIENTS: "Ingredientes", SCHEDULE: "Horarios", EVENTS: "Eventos" };
const LEVEL: Record<string, string> = { NEW: "Nuevo", INTERESTED: "Interesado", POTENTIAL: "Potencial", HOT: "Listo para comprar", PAYMENT_PENDING: "Pago pendiente", WON: "Ganado", LOST: "Perdido" };
const PRESETS: Array<[string, number]> = [["7 días", 6], ["30 días", 29], ["90 días", 89], ["Todo el año", 364]];
const limaDate = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(date);

export default function CustomerAnalysis() {
  const [range, setRange] = useState(() => ({ from: limaDate(new Date(Date.now() - 29 * 86400000)), to: limaDate(new Date()) }));
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [aiState, setAiState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [district, setDistrict] = useState<string | null>(null);
  const [product, setProduct] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [onlyBuyers, setOnlyBuyers] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "paidTotal", dir: -1 });
  const [limit, setLimit] = useState(50);

  const params = useMemo(() => new URLSearchParams({ from: new Date(`${range.from}T00:00:00-05:00`).toISOString(), to: new Date(`${range.to}T23:59:59.999-05:00`).toISOString() }).toString(), [range]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/customer-analysis?${params}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error ?? "No se pudo generar el análisis."); return; }
      setData(body); setError(null); setInsights(null);
    } catch { setError("Sin conexión con el servidor."); }
    finally { setLoading(false); }
  }, [params]);
  useEffect(() => { void load(); }, [load]);

  const askAi = async () => {
    setAiState({ busy: true, error: null });
    try {
      const response = await fetch(`/api/customer-analysis?${params}`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "No se pudo generar el análisis con IA.");
      setInsights(body.insights); setAiState({ busy: false, error: null });
    } catch (cause) { setAiState({ busy: false, error: cause instanceof Error ? cause.message : "No se pudo generar el análisis con IA." }); }
  };

  const rows = useMemo(() => {
    if (!data) return [];
    const term = search.trim().toLowerCase();
    const filtered = data.profiles.filter((row) => (!district || (district === "__none" ? !row.district : row.district === district)) && (!product || row.products.includes(product) || row.bought[product]) && (!onlyBuyers || row.paidOrders > 0)
      && (!term || `${row.name} ${row.phone} ${row.district ?? ""} ${row.address ?? ""} ${row.products.join(" ")}`.toLowerCase().includes(term)));
    const value = (row: Profile) => sort.key === "paidTotal" ? row.paidTotal : sort.key === "messages" ? row.messages : sort.key === "lastAt" ? row.lastAt ?? "" : sort.key === "district" ? row.district ?? "~" : row.name.toLowerCase();
    return [...filtered].sort((a, b) => { const x = value(a); const y = value(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [data, district, product, search, onlyBuyers, sort]);

  const exportCsv = () => {
    const header = ["Cliente", "Teléfono", "Distrito", "Distrito según", "Dirección mencionada", "Productos consultados", "Productos comprados", "Qué preguntó", "Mensajes", "Pedidos", "Pagado (S/)", "Origen", "Anuncio", "Etapa", "Último mensaje"];
    const lines = rows.map((row) => [row.name, row.phone, row.district ?? "", row.districtFrom ?? "", row.address ?? "", row.products.join(" | "), Object.entries(row.bought).map(([title, units]) => `${title} x${units}`).join(" | "),
      row.intents.map((id) => INTENT[id] ?? id).join(" | "), row.messages, row.orders, row.paidTotal.toFixed(2), SOURCE[row.source] ?? row.source, row.headline ?? "", LEVEL[row.level] ?? row.level, row.lastAt ?? ""]);
    const csv = [header, ...lines].map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `perfil-clientes-${range.from}-a-${range.to}.csv`; link.click(); URL.revokeObjectURL(url);
  };

  const activePreset = PRESETS.find(([, days]) => range.to === limaDate(new Date()) && range.from === limaDate(new Date(Date.now() - days * 86400000)))?.[0];
  const header = <PageHeader eyebrow="Inteligencia comercial" title="Perfil de clientes"
    subtitle={data ? <>Análisis de lo que escriben los clientes por WhatsApp · generado {ago(data.generatedAt)}</> : "Analizando conversaciones…"}
    actions={<div className="range-bar">
      <div className="seg" role="group" aria-label="Periodo">{PRESETS.map(([label, days]) => <button key={label} className={activePreset === label ? "active" : ""} onClick={() => setRange({ from: limaDate(new Date(Date.now() - days * 86400000)), to: limaDate(new Date()) })}>{label}</button>)}</div>
      <label className="date-input"><span>Desde</span><input type="date" value={range.from} max={range.to} onChange={(event) => event.target.value && setRange((value) => ({ ...value, from: event.target.value }))} /></label>
      <label className="date-input"><span>Hasta</span><input type="date" value={range.to} min={range.from} onChange={(event) => event.target.value && setRange((value) => ({ ...value, to: event.target.value }))} /></label>
      <button className="btn" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={16} />{loading ? "Analizando…" : "Actualizar análisis"}</button>
    </div>} />;
  if (!data) return <main className="app-shell"><AppSidebar /><section className="page">{header}{error ? <div className="alert danger">{error}</div> : <Spinner label="Leyendo todas las conversaciones…" />}</section></main>;

  const t = data.totals;
  const maxDistrict = Math.max(1, ...data.districts.map((row) => row.chats));
  const paidDistricts = data.districts.filter((row) => row.revenue > 0).sort((a, b) => b.revenue - a.revenue);
  const maxRevenue = Math.max(1, ...paidDistricts.map((row) => row.revenue));
  const maxProduct = Math.max(1, ...data.products.map((row) => row.chats));
  const outside = data.districts.filter((row) => !row.covered);
  const toggle = (key: SortKey) => setSort((current) => current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: key === "name" || key === "district" ? 1 : -1 });
  const sortMark = (key: SortKey) => sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : "";
  const pick = (name: string) => { setDistrict((current) => current === name ? null : name); setLimit(50); document.getElementById("perfiles")?.scrollIntoView({ behavior: "smooth" }); };

  return <main className="app-shell"><AppSidebar /><section className={`page ${loading ? "is-loading" : ""}`}>
    {header}
    {error && <div className="alert warn">{error}</div>}
    {data.truncated && <div className="alert warn">El periodo tiene muchísimos mensajes: se analizaron los primeros 30 000. Acorta el rango para un detalle exacto.</div>}

    <div className="kpi-grid">
      <Kpi icon="users" label="Clientes analizados" value={int(t.customers)} foot={`${int(t.messages)} mensajes leídos`} />
      <Kpi icon="home" label="Con distrito identificado" value={`${pct(t.withDistrict, t.customers)}%`} foot={`${t.withDistrict} clientes · ${t.withAddress} dieron dirección`} />
      <Kpi icon="bag" label="Consultaron un producto" value={`${pct(t.askedProduct, t.customers)}%`} foot={`${t.askedProduct} clientes`} />
      <Kpi icon="check" label="Compraron" value={int(t.buyers)} foot={`${pct(t.buyers, t.customers)}% · ${t.repeatBuyers} repiten compra`} tone={t.buyers ? "ok" : undefined} />
      <Kpi icon="chart" label="Ingresos y ticket" value={pen(t.revenue)} foot={`ticket promedio ${pen(t.avgTicket)}`} />
    </div>

    <Card title="Conclusiones con IA" subtitle="Lee las cifras de esta página y propone acciones. Usa solo datos agregados (sin nombres ni teléfonos) y cuesta centavos."
      action={<button className="btn" onClick={() => void askAi()} disabled={aiState.busy}><Icon name="spark" size={16} />{aiState.busy ? "Analizando…" : insights ? "Volver a generar" : "Generar conclusiones"}</button>}>
      {aiState.error && <div className="alert danger">{aiState.error}</div>}
      {insights ? <div className="ai-insights">
        <p className="ai-summary">{insights.resumen}</p>
        <div className="grid-3">
          {([["Hallazgos", insights.hallazgos, "chart"], ["Oportunidades", insights.oportunidades, "spark"], ["Acciones sugeridas", insights.acciones, "check"]] as Array<[string, string[], string]>).map(([title, items, icon]) =>
            <div key={title} className="ai-block"><h3><Icon name={icon} size={15} />{title}</h3>{items.length ? <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="hint">Sin elementos.</p>}</div>)}
        </div>
      </div> : !aiState.error && <p className="hint">Pulsa “Generar conclusiones” para obtener un resumen de lo que más piden, dónde están y qué hacer.</p>}
    </Card>

    <div className="grid-2">
      <Card title="Distritos que más consultan" subtitle="Clientes por distrito (de la ficha o de lo que escribieron). Toca uno para ver sus clientes.">
        {data.districts.length ? <div className="click-bars">{data.districts.slice(0, 14).map((row) => <button key={row.name} className={district === row.name ? "active" : ""} onClick={() => pick(row.name)}>
          <HBar label={<>{row.name} {!row.covered && <span className="tag warn-tag">sin delivery</span>}</>} value={row.chats} total={maxDistrict} tone={row.covered ? "brand" : "warn"} detail={`· ${row.withAddress} con dirección · ${row.buyers} compraron`} />
        </button>)}</div> : <Empty title="Aún no hay distritos identificados">Cuando los clientes mencionen su distrito aparecerán aquí.</Empty>}
        {t.customers - t.withDistrict > 0 && <button className="link" onClick={() => pick("__none")}>{t.customers - t.withDistrict} clientes no dijeron su distrito <Icon name="arrow" size={13} /></button>}
      </Card>
      <Card title="Distritos que más compran" subtitle="Pedidos pagados del periodo según el distrito del cliente">
        {paidDistricts.length ? <>
          <table className="table compact"><thead><tr><th>Distrito</th><th>Compradores</th><th>Conversión</th><th>Ingresos</th></tr></thead><tbody>
            {paidDistricts.slice(0, 10).map((row) => <tr key={row.name} className="is-click" onClick={() => pick(row.name)}><td>{row.name}</td><td>{row.buyers}</td><td>{pct(row.buyers, row.chats)}%</td><td>{pen(row.revenue)}</td></tr>)}
          </tbody></table>
          {t.revenue - paidDistricts.reduce((sum, row) => sum + row.revenue, 0) > 0.5 && <p className="hint">{pen(t.revenue - paidDistricts.reduce((sum, row) => sum + row.revenue, 0))} en ventas de clientes sin distrito identificado: completa la ciudad en su ficha para ubicarlos.</p>}
          <div className="mini-bars">{paidDistricts.slice(0, 6).map((row) => <HBar key={row.name} label={row.name} value={Math.round(row.revenue)} total={maxRevenue} tone="ok" detail="soles" />)}</div>
        </> : <Empty title="Sin ventas pagadas con distrito en el periodo">Registra los pedidos en la ficha del contacto para verlos aquí.</Empty>}
      </Card>
    </div>

    <div className="grid-2">
      <Card title="Top de productos más consultados" subtitle="Clientes que preguntaron por cada producto vs. unidades vendidas. Toca uno para filtrar.">
        {data.products.some((row) => row.chats || row.units) ? <div className="click-bars">{data.products.filter((row) => row.chats || row.units).map((row, index) => <button key={row.title} className={product === row.title ? "active" : ""} onClick={() => { setProduct((current) => current === row.title ? null : row.title); document.getElementById("perfiles")?.scrollIntoView({ behavior: "smooth" }); }}>
          <HBar label={<><b className="rank">{index + 1}</b>{row.title}</>} value={row.chats} total={maxProduct} tone="brand" detail={`clientes · ${row.mentions} menciones · ${row.units} vendidos`} />
        </button>)}</div> : <Empty title="Nadie mencionó productos del catálogo" />}
      </Card>
      <Card title="¿Qué preguntan los clientes?" subtitle="Temas detectados en sus mensajes (un cliente puede tener varios)">
        {data.intents.map((row) => <HBar key={row.id} label={row.label} value={row.chats} total={Math.max(1, t.customers)} detail={`· ${pct(row.chats, t.customers)}%`} />)}
      </Card>
    </div>

    <div className="grid-3">
      <Card title="Demanda fuera de cobertura" subtitle={`Delivery actual: ${data.coverage.join(", ")}`}>
        {outside.length ? <>{outside.slice(0, 8).map((row) => <HBar key={row.name} label={row.name} value={row.chats} total={Math.max(...outside.map((item) => item.chats))} tone="warn" />)}
          <p className="hint">{t.outsideCoverage} clientes escribieron desde zonas sin delivery: evalúa ampliar cobertura o un punto de recojo.</p></> : <Empty title="Todos están dentro de la cobertura" />}
      </Card>
      <Card title="¿De dónde llegan?" subtitle="Origen del cliente y lo que compró">
        {data.sources.map((row) => <HBar key={row.source} label={SOURCE[row.source] ?? row.source} value={row.chats} total={Math.max(1, t.customers)} tone={row.source === "META_AD" ? "brand" : ""} detail={`· ${row.buyers} compraron · ${pen(row.revenue)}`} />)}
      </Card>
      <Card title="¿A qué hora escriben?" subtitle="Mensajes de clientes por hora (Lima)">
        <Bars data={data.hours} keys={["count"]} labels={[(row) => `${row.hour}:00`]} height={140} />
        <div className="axis">{data.hours.map((row) => <span key={row.hour}>{row.hour % 4 === 0 ? `${row.hour}h` : ""}</span>)}</div>
      </Card>
    </div>

    <Card title="Perfil de cada cliente" className="anchor" subtitle={<span id="perfiles">Todo lo que se sabe de cada persona que escribió en el periodo. {rows.length} de {data.profiles.length} clientes.</span>}
      action={<button className="btn ghost sm" onClick={exportCsv} disabled={!rows.length}><Icon name="arrow" size={14} />Exportar a Excel (CSV)</button>}>
      <div className="table-tools">
        <label className="inbox-search-box"><Icon name="search" size={16} /><input placeholder="Buscar cliente, distrito, dirección o producto" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(50); }} /></label>
        <select value={district ?? ""} onChange={(event) => { setDistrict(event.target.value || null); setLimit(50); }} aria-label="Filtrar por distrito">
          <option value="">Todos los distritos</option><option value="__none">Sin distrito</option>{data.districts.map((row) => <option key={row.name} value={row.name}>{row.name} ({row.chats})</option>)}
        </select>
        <select value={product ?? ""} onChange={(event) => { setProduct(event.target.value || null); setLimit(50); }} aria-label="Filtrar por producto">
          <option value="">Todos los productos</option>{data.products.map((row) => <option key={row.title} value={row.title}>{row.title}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={onlyBuyers} onChange={(event) => setOnlyBuyers(event.target.checked)} />Solo compradores</label>
        {(district || product || search || onlyBuyers) && <button className="link" onClick={() => { setDistrict(null); setProduct(null); setSearch(""); setOnlyBuyers(false); }}>Quitar filtros</button>}
      </div>
      {rows.length ? <div className="table-scroll"><table className="table profile-table"><thead><tr>
        <th><button onClick={() => toggle("name")}>Cliente{sortMark("name")}</button></th>
        <th><button onClick={() => toggle("district")}>Distrito y dirección{sortMark("district")}</button></th>
        <th>Productos consultados / comprados</th><th>Qué preguntó</th>
        <th><button onClick={() => toggle("messages")}>Mensajes{sortMark("messages")}</button></th>
        <th><button onClick={() => toggle("paidTotal")}>Pagado{sortMark("paidTotal")}</button></th>
        <th><button onClick={() => toggle("lastAt")}>Último mensaje{sortMark("lastAt")}</button></th><th />
      </tr></thead><tbody>{rows.slice(0, limit).map((row) => <tr key={row.conversationId}>
        <td><b>{row.name}</b><small>{/^\d/.test(String(row.phone)) ? `+${row.phone}` : row.phone} · {SOURCE[row.source] ?? row.source}{row.level && row.level !== "NEW" ? ` · ${LEVEL[row.level] ?? row.level}` : ""}</small></td>
        <td>{row.district ? <><b>{row.district}</b><small>{row.districtFrom === "ficha" ? "según la ficha" : "lo escribió en el chat"}</small></> : <span className="muted">—</span>}{row.address && <small className="address" title={row.address}>📍 {row.address}</small>}</td>
        <td><div className="tag-wrap">{row.products.map((title) => <span key={title} className="tag">{title}</span>)}{Object.entries(row.bought).map(([title, units]) => <span key={title} className="tag lvl-won">✓ {title} ×{units}</span>)}{!row.products.length && !Object.keys(row.bought).length && <span className="muted">—</span>}</div></td>
        <td><div className="tag-wrap">{row.intents.map((id) => <span key={id} className="tag soft">{INTENT[id] ?? id}</span>)}</div></td>
        <td>{row.messages}</td>
        <td>{row.paidTotal ? <b>{pen(row.paidTotal)}</b> : row.orders ? <small>pedido sin pagar</small> : <span className="muted">—</span>}</td>
        <td><small>{ago(row.lastAt)}</small></td>
        <td><a className="btn sm ghost" href={`/?conversation=${row.conversationId}`}>Abrir chat</a></td>
      </tr>)}</tbody></table></div> : <Empty title="Ningún cliente coincide con los filtros" />}
      {rows.length > limit && <button className="btn ghost block" onClick={() => setLimit((value) => value + 100)}>Ver más ({rows.length - limit} restantes)</button>}
      <p className="hint">El distrito se toma de la ficha del contacto; si está vacía, del último distrito que el cliente escribió. La dirección es la última que mencionó en el chat. Son lecturas automáticas del texto: revisa el chat ante cualquier duda.</p>
    </Card>
  </section></main>;
}
