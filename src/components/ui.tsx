"use client";
import type { ReactNode } from "react";
import Icon from "@/components/icons";

// Piezas visuales compartidas (solo presentación).
export const pen = (value: number | string) => `S/ ${Number(value || 0).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const int = (value: number | string) => Number(value || 0).toLocaleString("es-PE");
export const pct = (part: number, total: number) => total ? Math.round(part / total * 100) : 0;

export function duration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return "—";
  const s = Number(seconds);
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${(s / 3600).toFixed(1).replace(".0", "")} h`;
  return `${(s / 86400).toFixed(1).replace(".0", "")} d`;
}

export function ago(value: string | null | undefined) {
  if (!value) return "—";
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "ahora";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.floor(hours / 24)} d`;
}

export function waitLabel(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return <header className="page-header"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{subtitle && <span>{subtitle}</span>}</div>{actions && <div className="page-actions">{actions}</div>}</header>;
}

export function Delta({ now, before, invert = false }: { now: number; before: number; invert?: boolean }) {
  if (!before && !now) return <span className="delta neutral">sin cambios</span>;
  if (!before) return <span className="delta up">nuevo hoy</span>;
  const change = Math.round((now - before) / before * 100);
  const good = invert ? change < 0 : change > 0;
  return <span className={`delta ${change === 0 ? "neutral" : good ? "up" : "down"}`}>{change > 0 ? "▲" : change < 0 ? "▼" : "="} {Math.abs(change)}% vs ayer</span>;
}

export function Kpi({ label, value, foot, tone, icon, href }: { label: string; value: ReactNode; foot?: ReactNode; tone?: "alert" | "ok" | "warn"; icon?: string; href?: string }) {
  const body = <><span className="kpi-label">{icon && <Icon name={icon} size={15} />}{label}</span><strong className="kpi-value">{value}</strong>{foot && <span className="kpi-foot">{foot}</span>}</>;
  return href ? <a className={`kpi-card ${tone ? `tone-${tone}` : ""} is-link`} href={href}>{body}</a> : <article className={`kpi-card ${tone ? `tone-${tone}` : ""}`}>{body}</article>;
}

export function Card({ title, subtitle, action, children, className = "" }: { title?: string; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{(title || action) && <header className="card-head"><div>{title && <h2>{title}</h2>}{subtitle && <p>{subtitle}</p>}</div>{action}</header>}{children}</section>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty-state"><b>{title}</b>{children && <span>{children}</span>}</div>;
}

export function HBar({ label, value, total, tone = "", detail }: { label: ReactNode; value: number; total: number; tone?: string; detail?: ReactNode }) {
  return <div className={`hbar ${tone ? `tone-${tone}` : ""}`}><div className="hbar-top"><span>{label}</span><b>{int(value)}{detail && <small> {detail}</small>}</b></div><div className="hbar-track"><i style={{ width: `${total ? Math.max(value ? 3 : 0, value / total * 100) : 0}%` }} /></div></div>;
}

// Barras verticales con una o dos series (p. ej. mensajes de clientes vs respuestas).
export function Bars({ data, keys, labels, format = int, height = 150 }: { data: Array<Record<string, number | string>>; keys: string[]; labels: Array<(row: Record<string, number | string>, index: number) => string>; format?: (value: number) => string; height?: number }) {
  const max = Math.max(1, ...data.flatMap((row) => keys.map((key) => Number(row[key]) || 0)));
  return <div className="bars" style={{ height }} role="img" aria-label="Gráfico de barras">
    {data.map((row, index) => <div className="bars-col" key={index} title={keys.map((key, k) => `${labels[k]?.(row, index) ?? key}: ${format(Number(row[key]) || 0)}`).join(" · ")}>
      <div className="bars-stack">{keys.map((key, k) => <i key={key} className={`s${k}`} style={{ height: `${(Number(row[key]) || 0) / max * 100}%` }} />)}</div>
    </div>)}
  </div>;
}

const DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
export function Heatmap({ cells }: { cells: Array<{ dow: number; hour: number; count: number }> }) {
  const grid = new Map(cells.map((cell) => [`${cell.dow}-${cell.hour}`, Number(cell.count)]));
  const max = Math.max(1, ...cells.map((cell) => Number(cell.count)));
  const peak = cells.reduce((best, cell) => Number(cell.count) > Number(best?.count ?? 0) ? cell : best, cells[0]);
  return <div className="heatmap-wrap">
    <div className="heatmap" role="img" aria-label="Mapa de calor de mensajes por día y hora">
      <span />{Array.from({ length: 24 }, (_, hour) => <small key={hour}>{hour % 3 === 0 ? hour : ""}</small>)}
      {DAYS.map((day, d) => <div className="heat-row" key={day}><span>{day}</span>{Array.from({ length: 24 }, (_, hour) => { const value = grid.get(`${d + 1}-${hour}`) ?? 0; return <i key={hour} title={`${day} ${hour}:00 · ${value} mensajes`} style={{ opacity: value ? 0.18 + value / max * 0.82 : 1 }} className={value ? "on" : ""} />; })}</div>)}
    </div>
    {peak && Number(peak.count) > 0 && <p className="hint">Hora pico: <b>{DAYS[peak.dow - 1]} {peak.hour}:00–{peak.hour + 1}:00</b>. Asegura atención rápida en ese horario.</p>}
  </div>;
}

export function Spinner({ label = "Cargando…" }: { label?: string }) {
  return <div className="loading" role="status"><span className="spinner" />{label}</div>;
}
