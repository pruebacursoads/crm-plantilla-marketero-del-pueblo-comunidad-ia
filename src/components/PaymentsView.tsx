"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import Icon from "@/components/icons";
import { ago, Card, Empty, Kpi, PageHeader, pen, int, Spinner } from "@/components/ui";

type Detection = {
  messageId: string; conversationId: string; name: string; phone: string; source: "IMAGE" | "TEXT"; signal: "RECEIPT" | "DONE" | "INTENT" | null;
  amount: number | null; currency: string | null; method: string | null; operationCode: string | null; payerName: string | null; receiptAt: string | null;
  messageAt: string; confidence: number | null; reviewStatus: "PENDING" | "CONFIRMED" | "DISMISSED"; saleId: string | null; reviewedBy: string | null; body: string | null; hasPaidSale: boolean;
};
type Data = {
  generatedAt: string; autoScan: boolean; aiConfigured: boolean;
  images: { total: number; inWindow: number; scanned: number; expired: number; errors: number; pending: number };
  sales: { count: number; amount: number };
  detections: Detection[];
  expiredChats: Array<{ conversationId: string; name: string; phone: string; images: number; lastAt: string; hasPaidSale: boolean }>;
};
type Scan = { running: boolean; scanned: number; payments: number; message: string | null };

const PRESETS: Array<[string, number]> = [["7 días", 6], ["30 días", 29], ["90 días", 89]];
const STATUS: Record<string, string> = { PENDING: "Por revisar", CONFIRMED: "Venta confirmada", DISMISSED: "Descartado" };
const SIGNAL: Record<string, string> = { RECEIPT: "Comprobante", DONE: "Dijo que ya pagó", INTENT: "Va a pagar" };
const METHOD: Record<string, string> = { YAPE: "Yape", PLIN: "Plin", TRANSFERENCIA: "Transferencia", EFECTIVO: "Efectivo", OTRO: "Otro" };
const limaDate = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(date);
const when = (value: string) => new Date(value).toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export default function PaymentsView() {
  const [range, setRange] = useState(() => ({ from: limaDate(new Date(Date.now() - 29 * 86400000)), to: limaDate(new Date()) }));
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [scan, setScan] = useState<Scan>({ running: false, scanned: 0, payments: 0, message: null });
  const [status, setStatus] = useState<"PENDING" | "CONFIRMED" | "DISMISSED" | "ALL">("PENDING");
  const [kind, setKind] = useState<"ACTIONABLE" | "ALL" | "RECEIPT" | "DONE" | "INTENT">("ACTIONABLE");
  const [search, setSearch] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const autoScanned = useRef(false);

  const params = useMemo(() => new URLSearchParams({ from: new Date(`${range.from}T00:00:00-05:00`).toISOString(), to: new Date(`${range.to}T23:59:59.999-05:00`).toISOString() }).toString(), [range]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/payments?${params}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error ?? "No se pudieron cargar los pagos."); return null; }
      setData(body); setError(null); return body as Data;
    } catch { setError("Sin conexión con el servidor."); return null; }
    finally { setLoading(false); }
  }, [params]);

  // Analiza por lotes hasta terminar (cada lote dura hasta ~40 s en el servidor).
  const runScan = useCallback(async () => {
    setScan({ running: true, scanned: 0, payments: 0, message: "Leyendo los chats…" });
    let scanned = 0; let payments = 0;
    try {
      for (let round = 0; round < 40; round += 1) {
        const response = await fetch("/api/payments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "scan" }) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error ?? "No se pudo analizar.");
        if (body.busy) { setScan((value) => ({ ...value, message: "El análisis automático está trabajando; reintentando…" })); await new Promise((resolve) => setTimeout(resolve, 6000)); continue; }
        scanned += body.scanned; payments += body.payments;
        setScan({ running: true, scanned, payments, message: body.remaining > 0 ? `Analizadas ${scanned} imágenes · faltan ${body.remaining}` : null });
        await load();
        if (body.remaining <= 0 || body.scanned === 0) break;
      }
      setScan({ running: false, scanned, payments, message: `Listo: ${scanned} imágenes analizadas, ${payments} comprobantes nuevos.` });
    } catch (cause) {
      setScan({ running: false, scanned, payments, message: cause instanceof Error ? cause.message : "No se pudo analizar." });
    }
    await load();
  }, [load]);

  useEffect(() => { void load().then((body) => {
    if (body && !autoScanned.current && body.aiConfigured && body.images.pending > 0) { autoScanned.current = true; void runScan(); }
  }); }, [load, runScan]);

  const act = async (row: Detection, action: "confirm" | "dismiss" | "reopen") => {
    const amount = amounts[row.messageId] ?? (row.amount ? row.amount.toFixed(2) : "");
    if (action === "confirm" && !(Number(amount.replace(",", ".")) > 0)) { setError(`Escribe el monto pagado por ${row.name} antes de confirmar.`); return false; }
    setBusy(row.messageId);
    try {
      const response = await fetch("/api/payments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, messageId: row.messageId, amount }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error ?? "No se pudo guardar."); return false; }
      setError(null); return true;
    } finally { setBusy(null); }
  };
  // Otras detecciones del mismo chat en ±48 h: suelen ser el MISMO pago (la captura y el "ya te yapeé").
  const siblings = useCallback((row: Detection) => (data?.detections ?? []).filter((other) => other.messageId !== row.messageId && other.conversationId === row.conversationId
    && other.reviewStatus !== "DISMISSED" && Math.abs(Date.parse(other.messageAt) - Date.parse(row.messageAt)) < 48 * 3600000), [data]);
  const single = async (row: Detection, action: "confirm" | "dismiss" | "reopen") => {
    const done = action === "confirm" ? siblings(row).find((other) => other.reviewStatus === "CONFIRMED") : undefined;
    if (done && !window.confirm(`Ya confirmaste un pago de ${row.name} (${done.amount ? pen(done.amount) : "sin monto"}) de esos mismos días. ¿Es un pago distinto? Si es el mismo, usa «Descartar».`)) return;
    if (await act(row, action)) { setSelected((value) => { const next = new Set(value); next.delete(row.messageId); return next; }); await load(); } };

  const dupCodes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const row of data?.detections ?? []) if (row.operationCode && row.reviewStatus !== "DISMISSED") seen.set(row.operationCode, (seen.get(row.operationCode) ?? 0) + 1);
    return new Set([...seen].filter(([, count]) => count > 1).map(([code]) => code));
  }, [data]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.detections ?? []).filter((row) => (status === "ALL" || row.reviewStatus === status) && (kind === "ALL" || (kind === "ACTIONABLE" ? row.signal !== "INTENT" : row.signal === kind))
      && (!term || `${row.name} ${row.phone} ${row.payerName ?? ""} ${row.operationCode ?? ""} ${row.body ?? ""}`.toLowerCase().includes(term)));
  }, [data, status, kind, search]);

  const bulkConfirm = async () => {
    // Un pago por chat en ±48 h: primero el comprobante; los demás del mismo chat se dejan para revisar a mano.
    const order = { RECEIPT: 0, DONE: 1, INTENT: 2 } as Record<string, number>;
    const targets = rows.filter((row) => selected.has(row.messageId) && row.reviewStatus === "PENDING").sort((a, b) => (order[a.signal ?? ""] ?? 3) - (order[b.signal ?? ""] ?? 3));
    const taken: Detection[] = []; let skipped = 0;
    for (const row of targets) {
      const clash = siblings(row).some((other) => other.reviewStatus === "CONFIRMED" || taken.includes(other));
      if (clash) { skipped += 1; continue; }
      if (await act(row, "confirm")) taken.push(row);
    }
    setSelected(new Set()); await load();
    if (skipped) setError(`${skipped} detecciones no se confirmaron porque su chat ya tiene un pago de esos días (probablemente es el mismo). Revísalas una por una.`);
  };
  const exportCsv = () => {
    const header = ["Cliente", "Teléfono", "Señal", "Monto (S/)", "Medio", "Nº operación", "Pagador", "Fecha", "Estado", "Texto del cliente"];
    const lines = rows.map((row) => [row.name, row.phone, SIGNAL[row.signal ?? ""] ?? "", row.amount ?? "", METHOD[row.method ?? ""] ?? "", row.operationCode ?? "", row.payerName ?? "", row.receiptAt ?? row.messageAt, STATUS[row.reviewStatus], row.body ?? ""]);
    const csv = [header, ...lines].map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `pagos-detectados-${range.from}-a-${range.to}.csv`; link.click(); URL.revokeObjectURL(url);
  };

  const activePreset = PRESETS.find(([, days]) => range.to === limaDate(new Date()) && range.from === limaDate(new Date(Date.now() - days * 86400000)))?.[0];
  const header = <PageHeader eyebrow="Ventas" title="Pagos detectados"
    subtitle={data ? <>Comprobantes (Yape, Plin, transferencias) y menciones de pago en los chats · actualizado {ago(data.generatedAt)}</> : "Cargando…"}
    actions={<div className="range-bar">
      <div className="seg" role="group" aria-label="Periodo">{PRESETS.map(([label, days]) => <button key={label} className={activePreset === label ? "active" : ""} onClick={() => setRange({ from: limaDate(new Date(Date.now() - days * 86400000)), to: limaDate(new Date()) })}>{label}</button>)}</div>
      <label className="date-input"><span>Desde</span><input type="date" value={range.from} max={range.to} onChange={(event) => event.target.value && setRange((value) => ({ ...value, from: event.target.value }))} /></label>
      <label className="date-input"><span>Hasta</span><input type="date" value={range.to} min={range.from} onChange={(event) => event.target.value && setRange((value) => ({ ...value, to: event.target.value }))} /></label>
      <button className="btn" onClick={() => void runScan()} disabled={scan.running || loading}><Icon name="refresh" size={16} />{scan.running ? "Analizando…" : "Analizar chats ahora"}</button>
    </div>} />;
  if (!data) return <main className="app-shell"><AppSidebar /><section className="page">{header}{error ? <div className="alert danger">{error}</div> : <Spinner label="Buscando pagos en los chats…" />}</section></main>;

  const active = data.detections.filter((row) => row.reviewStatus !== "DISMISSED");
  const receipts = active.filter((row) => row.signal === "RECEIPT");
  const confirmed = data.detections.filter((row) => row.reviewStatus === "CONFIRMED");
  const saidPaid = active.filter((row) => row.signal === "DONE");
  const pendingCount = data.detections.filter((row) => row.reviewStatus === "PENDING" && row.signal !== "INTENT").length;
  const sum = (list: Detection[]) => list.reduce((total, row) => total + (row.amount ?? 0), 0);
  const allSelected = rows.length > 0 && rows.filter((row) => row.reviewStatus === "PENDING").every((row) => selected.has(row.messageId));

  return <main className="app-shell"><AppSidebar /><section className={`page ${loading ? "is-loading" : ""}`}>
    {header}
    {!data.aiConfigured && <div className="alert warn">Falta la clave de IA o el modelo en EasyPanel: sin eso no se pueden leer las imágenes (las menciones de pago en texto sí se detectan).</div>}
    {scan.message && <div className={`alert ${scan.running ? "info" : "pay-done"} pay-progress`}>{scan.running && <span className="spinner" />}{scan.message}</div>}
    {error && <div className="alert danger">{error}</div>}

    <div className="kpi-grid">
      <Kpi icon="check" label="Comprobantes detectados" value={int(receipts.length)} foot={`${pen(sum(receipts))} leídos de las capturas`} tone={receipts.length ? "ok" : undefined} />
      <Kpi icon="chat" label="Dijeron que ya pagaron" value={int(saidPaid.length)} foot="mensajes tipo «ya te yapeé», «pagado»" />
      <Kpi icon="bag" label="Confirmados como venta" value={int(confirmed.length)} foot={`${pen(sum(confirmed))} · ${pendingCount} por revisar`} />
      <Kpi icon="chart" label="Ventas pagadas en el CRM" value={int(data.sales.count)} foot={`${pen(data.sales.amount)} en el periodo`} />
      <Kpi icon="clock" label="Imágenes analizadas" value={`${int(data.images.scanned)} / ${int(data.images.total)}`}
        foot={`${data.images.expired} vencidas en YCloud · ${data.images.pending} pendientes${data.images.errors ? ` · ${data.images.errors} con error` : ""}`} tone={data.images.expired ? "warn" : undefined} />
    </div>
    <p className="hint pay-note">{data.autoScan ? "La detección automática revisa las imágenes nuevas cada 2 minutos." : "La detección automática está apagada (PAYMENT_SCAN_AUTO=off): usa el botón."} YCloud guarda las imágenes solo ~7 días; después ya no se pueden leer. Ninguna detección suma ventas hasta que la confirmas.</p>

    <Card title="Pagos encontrados" subtitle={`${rows.length} de ${data.detections.length} detecciones. Revisa la captura, corrige el monto si hace falta y confirma: se crea la venta PAGADA en el chat.`}
      action={<button className="btn ghost sm" onClick={exportCsv} disabled={!rows.length}><Icon name="arrow" size={14} />Exportar CSV</button>}>
      <div className="table-tools">
        <div className="seg" role="group" aria-label="Estado">{(["PENDING", "CONFIRMED", "DISMISSED", "ALL"] as const).map((value) => <button key={value} className={status === value ? "active" : ""} onClick={() => setStatus(value)}>{value === "ALL" ? "Todos" : STATUS[value]}</button>)}</div>
        <select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)} aria-label="Tipo de señal">
          <option value="ACTIONABLE">Comprobantes y «ya pagó»</option><option value="ALL">Todas las señales</option><option value="RECEIPT">Comprobantes (imagen)</option><option value="DONE">Dijo que ya pagó</option><option value="INTENT">Va a pagar</option>
        </select>
        <label className="inbox-search-box"><Icon name="search" size={16} /><input placeholder="Buscar cliente, pagador u operación" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {selected.size > 0 && <button className="btn sm" onClick={() => void bulkConfirm()} disabled={busy !== null}>Confirmar {selected.size} como venta</button>}
      </div>
      {rows.length ? <div className="table-scroll"><table className="table pay-table"><thead><tr>
        <th><input type="checkbox" aria-label="Seleccionar todos" checked={allSelected} onChange={(event) => setSelected(event.target.checked ? new Set(rows.filter((row) => row.reviewStatus === "PENDING" && (row.amount || amounts[row.messageId])).map((row) => row.messageId)) : new Set())} /></th>
        <th>Captura / mensaje</th><th>Cliente</th><th>Monto</th><th>Medio y operación</th><th>Fecha</th><th>Estado</th><th />
      </tr></thead><tbody>{rows.map((row) => <tr key={row.messageId} className={row.reviewStatus === "DISMISSED" ? "is-muted" : ""}>
        <td>{row.reviewStatus === "PENDING" && <input type="checkbox" aria-label={`Seleccionar pago de ${row.name}`} checked={selected.has(row.messageId)} onChange={(event) => setSelected((value) => { const next = new Set(value); if (event.target.checked) next.add(row.messageId); else next.delete(row.messageId); return next; })} />}</td>
        <td>{row.source === "IMAGE"
          ? broken.has(row.messageId) ? <span className="pay-thumb-missing">Imagen ya no disponible</span>
            : <a href={`/api/media/${row.messageId}`} target="_blank" rel="noreferrer" className="pay-thumb" title="Ver captura completa"><img src={`/api/media/${row.messageId}`} alt={`Comprobante de ${row.name}`} loading="lazy" onError={() => setBroken((value) => new Set(value).add(row.messageId))} /></a>
          : <blockquote className="pay-quote">“{row.body}”</blockquote>}
          <span className={`tag ${row.signal === "RECEIPT" ? "lvl-won" : row.signal === "DONE" ? "" : "soft"}`}>{SIGNAL[row.signal ?? ""] ?? "Señal"}</span></td>
        <td><b>{row.name}</b><small>{/^\d/.test(String(row.phone)) ? `+${row.phone}` : row.phone}</small>{row.payerName && <small>Pagó: {row.payerName}</small>}{row.hasPaidSale && row.reviewStatus !== "CONFIRMED" && <span className="tag warn-tag">ya tiene una venta pagada</span>}{row.reviewStatus === "PENDING" && siblings(row).length > 0 && <span className="tag warn-tag" title="La captura y el mensaje «ya te yapeé» suelen ser el mismo pago: confirma solo uno.">¿mismo pago que otra fila?</span>}</td>
        <td>{row.reviewStatus === "PENDING"
          ? <label className="pay-amount"><span>S/</span><input inputMode="decimal" placeholder="0.00" value={amounts[row.messageId] ?? (row.amount ? row.amount.toFixed(2) : "")} onChange={(event) => setAmounts((value) => ({ ...value, [row.messageId]: event.target.value }))} aria-label={`Monto pagado por ${row.name}`} /></label>
          : row.amount ? <b>{pen(row.amount)}</b> : <span className="muted">—</span>}
          {row.currency === "USD" && <small className="warn-text">El comprobante está en dólares</small>}</td>
        <td>{METHOD[row.method ?? ""] ?? <span className="muted">—</span>}{row.operationCode && <small>Op. {row.operationCode}{dupCodes.has(row.operationCode) && <span className="tag warn-tag">repetida</span>}</small>}</td>
        <td><small>{when(row.receiptAt ?? row.messageAt)}</small>{row.receiptAt && <small className="muted">enviado {ago(row.messageAt)}</small>}</td>
        <td><span className={`tag ${row.reviewStatus === "CONFIRMED" ? "lvl-won" : row.reviewStatus === "DISMISSED" ? "soft" : ""}`}>{STATUS[row.reviewStatus]}</span>{row.reviewedBy && <small>{row.reviewedBy}</small>}</td>
        <td><div className="pay-actions">
          {row.reviewStatus === "PENDING" && <><button className="btn sm" disabled={busy === row.messageId} onClick={() => void single(row, "confirm")}>Confirmar venta</button>
            <button className="btn ghost sm" disabled={busy === row.messageId} onClick={() => void single(row, "dismiss")}>Descartar</button></>}
          {row.reviewStatus === "DISMISSED" && <button className="btn ghost sm" disabled={busy === row.messageId} onClick={() => void single(row, "reopen")}>Volver a revisar</button>}
          <a className="btn ghost sm" href={`/?conversation=${row.conversationId}`}>Abrir chat</a>
        </div></td>
      </tr>)}</tbody></table></div>
        : <Empty title={status === "PENDING" ? "No hay pagos por revisar" : "Sin resultados con estos filtros"}>{data.images.pending ? "Pulsa «Analizar chats ahora» para leer las imágenes pendientes." : "Cuando un cliente envíe una captura de pago aparecerá aquí."}</Empty>}
    </Card>

    {data.expiredChats.length > 0 && <Card title="Imágenes que ya no se pueden leer" subtitle={`YCloud borró ${data.images.expired} imágenes de más de 7 días en ${data.expiredChats.length} chats. Si alguno pagó, revisa la captura en el WhatsApp del celular y registra la venta desde el chat.`}>
      <div className="table-scroll"><table className="table compact pay-expired"><thead><tr><th>Cliente</th><th>Imágenes</th><th>Última</th><th>Venta registrada</th><th /></tr></thead><tbody>
        {data.expiredChats.map((row) => <tr key={row.conversationId}>
          <td><b>{row.name}</b><small>{/^\d/.test(String(row.phone)) ? `+${row.phone}` : row.phone}</small></td><td>{row.images}</td><td><small>{when(row.lastAt)}</small></td>
          <td>{row.hasPaidSale ? <span className="tag lvl-won">Sí</span> : <span className="muted">No</span>}</td>
          <td><a className="btn ghost sm" href={`/?conversation=${row.conversationId}`}>Abrir chat</a></td>
        </tr>)}
      </tbody></table></div>
    </Card>}
  </section></main>;
}
