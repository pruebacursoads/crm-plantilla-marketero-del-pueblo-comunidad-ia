"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { BRAND } from "@/lib/brand";
import Icon from "@/components/icons";

type Live = { waiting: number; escalated: number; overdueTasks: number; pendingPayments?: number; agent: { ok: boolean; scope: "TEST" | "OFF" }; user: { name: string; role: "ADMIN" | "ADVISOR" } };
type Item = { href: string; icon: string; label: string; badge?: (live: Live) => number; tone?: "alert" | "warn"; admin?: boolean };
const sections: Array<{ title: string; items: Item[] }> = [
  { title: "Operación", items: [
    { href: "/dashboard", icon: "home", label: "Centro de mando", admin: true },
    { href: "/", icon: "chat", label: "Conversaciones", badge: (live) => live.waiting, tone: "alert" },
    { href: "/tasks", icon: "check", label: "Seguimientos", badge: (live) => live.overdueTasks, tone: "warn" },
  ] },
  { title: "Ventas", items: [
    { href: "/payments", icon: "check", label: "Pagos detectados", badge: (live) => live.pendingPayments ?? 0, tone: "warn", admin: true },
    { href: "/opportunities", icon: "funnel", label: "Oportunidades" },
    { href: "/contacts", icon: "users", label: "Contactos" },
    { href: "/campaigns", icon: "megaphone", label: "Campañas Meta" },
  ] },
  { title: "Inteligencia", items: [
    { href: "/metrics", icon: "chart", label: "Métricas", admin: true },
    { href: "/analysis", icon: "users", label: "Perfil de clientes", admin: true },
    { href: "/insights", icon: "spark", label: "Análisis IA", admin: true },
  ] },
  { title: "Agente IA", items: [
    { href: "/agent", icon: "bot", label: "Control del agente", badge: (live) => live.escalated, tone: "warn", admin: true },
    { href: "/knowledge", icon: "book", label: "Base de conocimiento" },
  ] },
];

export default function AppSidebar() {
  const pathname = usePathname();
  const [live, setLive] = useState<Live | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () => { if (document.visibilityState === "hidden") return; fetch("/api/live", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((data) => { if (active && data) setLive(data); }).catch(() => {}); };
    load();
    const timer = window.setInterval(load, 20000);
    document.addEventListener("visibilitychange", load);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, []);
  useEffect(() => { setOpen(false); }, [pathname]);
  const isAdmin = live ? live.user.role === "ADMIN" : true;
  const agentText = !live ? "Comprobando agente…" : !live.agent.ok ? "IA sin configurar" : live.agent.scope === "TEST" ? "IA en modo prueba" : "IA apagada";
  const agentTone = !live ? "" : !live.agent.ok ? "is-error" : live.agent.scope === "TEST" ? "is-test" : "is-off";
  return <>
    <header className="mobile-bar"><button className="icon-btn" aria-label="Abrir menú" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="menu" /></button><a href="/" className="mobile-brand">{BRAND.name}</a>{live?.waiting ? <a className="mobile-alert" href="/">{live.waiting} esperando</a> : <span />}</header>
    {open && <div className="nav-scrim" onClick={() => setOpen(false)} />}
    <nav className={`global-sidebar ${open ? "is-open" : ""}`} aria-label="Navegación principal">
      <div className="nav-brand"><a href="/" aria-label={`${BRAND.name}, ir a conversaciones`}><span><b>{BRAND.name}</b><small>{BRAND.product} · {BRAND.tagline}</small></span></a><button className="icon-btn nav-close" aria-label="Cerrar menú" onClick={() => setOpen(false)}><Icon name="close" /></button></div>
      <div className="nav-scroll">
        {sections.map((section) => {
          const items = section.items.filter((item) => !item.admin || isAdmin);
          if (!items.length) return null;
          return <div className="nav-section" key={section.title}><p>{section.title}</p>{items.map((item) => {
            const count = live && item.badge ? item.badge(live) : 0;
            const active = item.href === "/" ? pathname === "/" : pathname?.startsWith(item.href);
            return <a key={item.href} href={item.href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}><Icon name={item.icon} /><span>{item.label}</span>{count > 0 && <b className={`nav-badge ${item.tone ?? ""}`} aria-label={`${count} pendientes`}>{count > 99 ? "99+" : count}</b>}</a>;
          })}</div>;
        })}
      </div>
      <div className="nav-foot">
        {isAdmin ? <a href="/agent" className={`agent-pill ${agentTone}`}><i />{agentText}</a> : <span className={`agent-pill ${agentTone}`}><i />{agentText}</span>}
        <a href="/settings" className={`nav-user ${pathname === "/settings" ? "active" : ""}`}><span className="nav-avatar">{(live?.user.name || "·").slice(0, 1).toUpperCase()}</span><span><b>{live?.user.name ?? "Cuenta"}</b><small>{live ? (live.user.role === "ADMIN" ? "Administrador" : "Asesor") : ""} · Configuración</small></span><Icon name="gear" size={16} /></a>
      </div>
    </nav>
  </>;
}
