"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { type ConversationPreview } from "@/lib/crm";
import AppSidebar from "@/components/AppSidebar";
import ContactPanel from "@/components/ContactPanel";
import WindowChip from "@/components/WindowChip";
import Icon from "@/components/icons";

type Filter = "WAITING" | "UNREAD" | "ESCALATED" | "HUMAN" | "ALL";
type Source = "ALL" | "META_AD" | "META_POST" | "FREE_ENTRY";
type AgentMode = "IA" | "HUMANO" | "PAUSADO" | "DERIVADO";
type Message = { id: string; direction: "INBOUND" | "OUTBOUND"; sender: string; body: string; contentType?: string; mediaUrl?: string | null; status: string | null; errorDetail?: string | null; createdAt: string };

const leadLabels: Record<string, string> = { NEW: "Nuevo", INTERESTED: "Interesado", POTENTIAL: "Potencial", HOT: "Listo para comprar", PAYMENT_PENDING: "Pago pendiente", WON: "Ganado", LOST: "Perdido" };
const modeBadge: Record<string, { label: string; tone: string }> = { AI: { label: "IA", tone: "m-ai" }, HUMAN: { label: "Asesor", tone: "m-human" }, ESCALATED: { label: "Derivado", tone: "m-escalated" }, PAUSED: { label: "Pausado", tone: "m-paused" } };
const statusLabels: Record<string, string> = { READ: "Leído", DELIVERED: "Entregado", SENT: "Enviado", ACCEPTED: "Enviando", FAILED: "Falló", PENDING: "Pendiente" };
const DAY = 86400000;

// En espera = el último mensaje es del cliente, sin respuesta posterior (CRM o celular) y con la ventana de 24 h abierta.
function waitingSince(item: ConversationPreview) {
  if (!item.lastCustomerAt) return null;
  const customer = new Date(item.lastCustomerAt).getTime();
  const reply = item.lastReplyAt ? new Date(item.lastReplyAt).getTime() : 0;
  return customer > reply && Date.now() - customer < DAY ? customer : null;
}
function waitText(since: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export default function CrmWorkspace() {
  const [filter, setFilter] = useState<Filter>("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [sourceFilter, setSourceFilter] = useState<Source>("ALL");
  const [allConversations, setAllConversations] = useState<ConversationPreview[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [contactOpen, setContactOpen] = useState(false);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [newMessages, setNewMessages] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const lastMessageIdRef = useRef<string | undefined>(undefined);
  const [agentMode, setAgentMode] = useState<AgentMode>("IA");
  const [liveMode, setLiveMode] = useState(false);
  const [ycloudConnected, setYcloudConnected] = useState(false);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [currentUser, setCurrentUser] = useState<{ name: string; role: "ADMIN" | "ADVISOR" } | null>(null);
  const [assignableUsers, setAssignableUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [, setTick] = useState(0);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("filter");
    if (requested === "waiting") setFilter("WAITING");
    else if (requested === "escalated") setFilter("ESCALATED");
    const clock = window.setInterval(() => setTick((value) => value + 1), 30000);
    return () => window.clearInterval(clock);
  }, []);

  const setAutomation = async (mode: "IA" | "HUMANO") => {
    if (modeBusy) return;
    setModeBusy(true); setSendError(null);
    try {
      const response = await fetch(`/api/conversations/${selectedId}/automation`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: mode === "IA" ? "AI" : "HUMAN" }) });
      if (!response.ok) { setSendError("No se pudo actualizar el control de la IA."); return; }
      setAgentMode(mode);
      setAllConversations((items) => items.map((item) => item.id === selectedId ? { ...item, automationMode: mode === "IA" ? "AI" : "HUMAN" } : item));
      if (mode === "HUMANO") window.requestAnimationFrame(() => composerRef.current?.focus());
    } finally { setModeBusy(false); }
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch("/api/dashboard", { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (active && Array.isArray(data.conversations)) {
          setLiveMode(data.source === "live");
          const nextConversations: ConversationPreview[] = data.conversations;
          setAllConversations(nextConversations);
          setSelectedId((current) => {
            const requested = !current ? new URLSearchParams(window.location.search).get("conversation") : null;
            if (requested && !current && window.matchMedia("(max-width: 700px)").matches) setMobileChatOpen(true);
            return nextConversations.some((item) => item.id === current) ? current
              : nextConversations.some((item) => item.id === requested) ? requested || ""
              : nextConversations[0]?.id ?? "";
          });
        }
        if (active) { setLoaded(true); setYcloudConnected(Boolean(data.integrations?.ycloud)); setAiConfigured(Boolean(data.integrations?.ai)); setCurrentUser(data.currentUser ?? null); }
      } catch {}
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [reloadKey]);

  useEffect(() => { if (currentUser?.role !== "ADMIN") return; fetch("/api/users?assignable=1", { cache: "no-store" }).then(response => response.ok ? response.json() : null).then(data => setAssignableUsers(data?.users ?? [])).catch(() => {}); }, [currentUser?.role]);

  useEffect(() => {
    if (!liveMode || !selectedId) return;
    let active = true;
    let firstLoad = true;
    setMessages([]);
    lastMessageIdRef.current = undefined;
    setNewMessages(false);
    const load = async () => {
      try {
        const response = await fetch(`/api/conversations/${selectedId}/messages`, { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (active) {
          const next = data.messages ?? [];
          const panel = messagesRef.current;
          const nearBottom = panel ? panel.scrollHeight - panel.scrollTop - panel.clientHeight < 130 : true;
          if (!firstLoad && lastMessageIdRef.current && next.at(-1)?.id !== lastMessageIdRef.current && !nearBottom) setNewMessages(true);
          lastMessageIdRef.current = next.at(-1)?.id;
          setMessages(next);
          if (firstLoad || nearBottom) {
            window.requestAnimationFrame(() => { if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight; });
            setNewMessages(false);
          }
          firstLoad = false;
        }
      } catch {}
    };
    load();
    const timer = window.setInterval(load, 3500);
    return () => { active = false; window.clearInterval(timer); };
  }, [liveMode, selectedId]);

  const latestInboundId = [...messages].reverse().find((message) => message.direction === "INBOUND")?.id;
  useEffect(() => {
    if (!liveMode || !selectedId || !latestInboundId) return;
    if (window.matchMedia("(max-width: 700px)").matches && !mobileChatOpen) return;
    fetch(`/api/conversations/${selectedId}/seen`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ throughMessageId: latestInboundId }) }).catch(() => {});
  }, [liveMode, selectedId, latestInboundId, mobileChatOpen]);

  useEffect(() => {
    if (!liveMode || !selectedId) return;
    const load = () => fetch(`/api/conversations/${selectedId}/automation`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((data) => { if (data?.mode) setAgentMode(data.mode === "HUMAN" ? "HUMANO" : data.mode === "PAUSED" ? "PAUSADO" : data.mode === "ESCALATED" ? "DERIVADO" : "IA"); }).catch(() => {});
    void load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, [liveMode, selectedId]);

  const counts = useMemo(() => ({
    WAITING: allConversations.filter((item) => waitingSince(item) !== null).length,
    UNREAD: allConversations.filter((item) => item.unread > 0).length,
    ESCALATED: allConversations.filter((item) => item.automationMode === "ESCALATED").length,
    HUMAN: allConversations.filter((item) => item.automationMode === "HUMAN").length,
    ALL: allConversations.length,
  }), [allConversations]);

  const conversations = useMemo(() => {
    const term = searchTerm.trim().toLocaleLowerCase();
    const rows = allConversations.filter((item) =>
      (filter === "ALL" || (filter === "WAITING" && waitingSince(item) !== null) || (filter === "UNREAD" && item.unread > 0) || (filter === "ESCALATED" && item.automationMode === "ESCALATED") || (filter === "HUMAN" && item.automationMode === "HUMAN")) &&
      (sourceFilter === "ALL" || (sourceFilter === "FREE_ENTRY" ? Boolean(item.freeEntryExpiresAt && new Date(item.freeEntryExpiresAt).getTime() > Date.now()) : item.entrySource === sourceFilter)) &&
      (!term || `${item.contact} ${item.phone} ${item.lastMessage} ${item.tags.join(" ")}`.toLocaleLowerCase().includes(term)));
    // En "Esperando" se atiende primero a quien más tiempo lleva sin respuesta.
    return filter === "WAITING" ? rows.sort((a, b) => (waitingSince(a) ?? 0) - (waitingSince(b) ?? 0)) : rows;
  }, [filter, sourceFilter, allConversations, searchTerm]);

  const selected = allConversations.find((item) => item.id === selectedId) ?? allConversations[0];

  if (!loaded) return <main className="workspace crm-workspace"><AppSidebar /><section className="empty-module"><div className="loading"><span className="spinner" />Cargando conversaciones…</div></section></main>;
  if (!selected) return <main className="workspace crm-workspace"><AppSidebar /><section className="empty-module"><h1>Sin conversaciones todavía</h1><span>La bandeja mostrará aquí los mensajes reales que lleguen por WhatsApp (YCloud).</span></section></main>;

  const sendMessage = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); setSendError(null);
    try {
      const response = await fetch(`/api/conversations/${selected.id}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No se pudo enviar el mensaje.");
      setDraft("");
      if (data.warning) setSendError(data.warning);
      const messagesResponse = await fetch(`/api/conversations/${selected.id}/messages`, { cache: "no-store" });
      if (messagesResponse.ok) {
        const latest = (await messagesResponse.json()).messages ?? [];
        setMessages(latest);
        lastMessageIdRef.current = latest.at(-1)?.id;
        window.requestAnimationFrame(() => { if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight; });
      }
    } catch (error) { setSendError(error instanceof Error ? error.message : "No se pudo enviar el mensaje."); }
    finally { setSending(false); }
  };

  const canCompose = agentMode === "HUMANO" && liveMode && ycloudConnected;
  const selectedWaiting = waitingSince(selected);
  const lastOutboundAt = [...messages].reverse().find((message) => message.direction === "OUTBOUND")?.createdAt;
  const lastInboundAt = [...messages].reverse().find((message) => message.direction === "INBOUND")?.createdAt;
  const phoneReplyHidden = selected.lastPhoneReplyAt && (!lastOutboundAt || new Date(selected.lastPhoneReplyAt) > new Date(lastOutboundAt)) && (!lastInboundAt || new Date(selected.lastPhoneReplyAt) > new Date(lastInboundAt));
  const filterChips: Array<[Filter, string, string]> = [["WAITING", "Esperando", "alert"], ["UNREAD", "Sin leer", ""], ["ESCALATED", "Derivados", "warn"], ["HUMAN", "Con asesor", ""], ["ALL", "Todas", ""]];

  return (
    <main className={`workspace crm-workspace ${mobileChatOpen ? "mobile-chat-open" : ""}`}>
      <AppSidebar />
      <section className="crm-grid">
        <aside className="inbox" aria-label="Bandeja de conversaciones">
          <div className="inbox-head">
            <div><h1>Conversaciones</h1><span>{counts.WAITING ? <b className="text-danger">{counts.WAITING} esperando respuesta</b> : "Todo respondido"} · {counts.ALL} chats</span></div>
            <span className={`connection-dot ${ycloudConnected ? "ok" : "off"}`} title={ycloudConnected ? "WhatsApp (YCloud) conectado" : "YCloud sin configurar"} />
          </div>
          <label className="inbox-search-box"><Icon name="search" size={16} /><input aria-label="Buscar conversaciones" placeholder="Buscar nombre, número, mensaje o etiqueta" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} />{searchTerm && <button aria-label="Limpiar búsqueda" onClick={() => setSearchTerm("")}><Icon name="close" size={14} /></button>}</label>
          <nav className="chip-row" aria-label="Filtros de bandeja">
            {filterChips.map(([id, label, tone]) => <button key={id} onClick={() => setFilter(id)} className={`chip ${filter === id ? "active" : ""}`} aria-pressed={filter === id}>{label}{id !== "ALL" && counts[id] > 0 && <b className={tone}>{counts[id]}</b>}</button>)}
          </nav>
          <div className="inbox-subbar">
            <select aria-label="Origen del lead" value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value as Source)}>
              <option value="ALL">Todos los orígenes</option><option value="META_AD">Desde anuncios</option><option value="META_POST">Desde publicaciones</option><option value="FREE_ENTRY">Ventana gratis activa</option>
            </select>
            <span>{conversations.length} {conversations.length === 1 ? "resultado" : "resultados"}</span>
          </div>
          <div className="conversation-list">
            {conversations.map((conversation) => {
              const since = waitingSince(conversation);
              const minutes = since ? (Date.now() - since) / 60000 : 0;
              const badge = modeBadge[conversation.automationMode ?? "AI"];
              return <button key={conversation.id} onClick={() => { setSelectedId(conversation.id); setMobileChatOpen(true); setContactOpen(false); setSendError(null); }} className={`conversation ${selected.id === conversation.id ? "selected" : ""} ${conversation.unread > 0 ? "is-unread" : ""}`}>
                <span className="contact-avatar">{conversation.contact.slice(0, 1).toUpperCase()}</span>
                <span className="conversation-copy">
                  <span className="row-top"><strong>{conversation.contact}</strong><time>{relativeTime(conversation.lastAt)}</time></span>
                  <em>{conversation.lastMessage || "Mensaje multimedia"}</em>
                  <span className="row-tags">
                    {since ? <span className={`wait-chip ${minutes > 60 ? "danger" : minutes > 15 ? "warn" : ""}`}><Icon name="clock" size={12} />{waitText(since)}</span> : null}
                    <span className={`mode-chip ${badge.tone}`}>{badge.label}</span>
                    {conversation.leadLevel && conversation.leadLevel !== "NEW" && <span className={`tag lvl-${conversation.leadLevel.toLowerCase()}`}>{leadLabels[conversation.leadLevel]}</span>}
                    {conversation.entrySource === "META_AD" && <span className="tag">Anuncio</span>}
                    {conversation.entrySource === "META_POST" && <span className="tag">Publicación</span>}
                  </span>
                </span>
                {conversation.unread > 0 ? <b className="unread-count" aria-label={`${conversation.unread} sin leer`}>{conversation.unread}</b> : null}
              </button>;
            })}
            {!conversations.length && <div className="inbox-empty"><b>{filter === "WAITING" ? "Nadie está esperando respuesta 🎉" : "No hay conversaciones para este filtro"}</b>{(searchTerm || sourceFilter !== "ALL" || filter !== "ALL") && <button className="link" onClick={() => { setFilter("ALL"); setSourceFilter("ALL"); setSearchTerm(""); }}>Ver todas</button>}</div>}
          </div>
        </aside>

        <section className="chat" aria-label={`Conversación con ${selected.contact}`}>
          <header className="chat-header">
            <button className="chat-back icon-btn" onClick={() => setMobileChatOpen(false)} aria-label="Volver a conversaciones"><Icon name="back" /></button>
            <span className="contact-avatar lg">{selected.contact.slice(0, 1).toUpperCase()}</span>
            <div className="chat-title"><h2>{selected.contact}</h2><p>{selected.phone}{selected.leadLevel ? ` · ${leadLabels[selected.leadLevel] ?? selected.leadLevel}` : ""}{selected.owner ? ` · ${selected.owner}` : ""}</p></div>
            <div className="mode-switch" role="group" aria-label="Quién responde este chat">
              <button className={agentMode === "IA" ? "on ai" : ""} disabled={!aiConfigured || modeBusy} onClick={() => void setAutomation("IA")} title={aiConfigured ? "La IA responde automáticamente" : "Falta configurar la clave de IA"}><Icon name="bot" size={15} />IA</button>
              <button className={agentMode === "HUMANO" ? "on human" : ""} disabled={modeBusy} onClick={() => void setAutomation("HUMANO")} title="Tú respondes y la IA se detiene en este chat"><Icon name="user" size={15} />Asesor</button>
            </div>
            <button className="contact-toggle btn sm ghost" onClick={() => setContactOpen(true)}><Icon name="user" size={14} />Ficha</button>
          </header>

          <div className="chat-state">
            <WindowChip long lastInboundAt={selected.lastInboundAt} freeEntryExpiresAt={selected.freeEntryExpiresAt} freeEntryConfirmedAt={selected.freeEntryConfirmedAt} />
            {selectedWaiting ? <span className="wait-chip warn"><Icon name="clock" size={12} />Esperando hace {waitText(selectedWaiting)}</span> : <span className="muted">Conversación al día</span>}
            {selected.referralHeadline && <span className="tag" title={selected.referralHeadline}>Anuncio: {selected.referralHeadline}</span>}
          </div>

          {agentMode === "DERIVADO" && <div className="chat-banner warn"><Icon name="alert" size={16} /><span><b>La IA derivó este chat a un asesor.</b> No responderá hasta que lo atiendas o lo devuelvas a la IA.</span><button className="btn sm" onClick={() => void setAutomation("HUMANO")}>Atender ahora</button><button className="btn sm ghost" onClick={() => void setAutomation("IA")}>Devolver a IA</button></div>}
          {agentMode === "PAUSADO" && <div className="chat-banner"><Icon name="alert" size={16} /><span><b>IA pausada en este chat.</b></span><button className="btn sm ghost" onClick={() => void setAutomation("IA")}>Reactivar IA</button></div>}
          {agentMode === "IA" && selected.aiEligible === false && <div className="chat-banner info"><Icon name="bot" size={16} /><span><b>IA en modo prueba:</b> este cliente no recibe respuestas automáticas. Toma el control para responder desde aquí o contesta desde el celular.</span></div>}

          <div className="messages" ref={messagesRef} onScroll={() => { const panel = messagesRef.current; if (panel && panel.scrollHeight - panel.scrollTop - panel.clientHeight < 130) setNewMessages(false); }}>
            {messages.map((message, index) => {
              const previous = messages[index - 1];
              const showDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt);
              const who = message.direction === "INBOUND" ? selected.contact : message.sender === "AI" ? "IA" : "Asesor";
              return <Fragment key={message.id}>
                {showDay && <div className="day-sep"><span>{dayLabel(message.createdAt)}</span></div>}
                <div className={`bubble ${message.direction === "INBOUND" ? "inbound" : "outbound"} ${message.sender === "AI" ? "by-ai" : ""} ${message.status === "FAILED" ? "failed" : ""}`}>
                  <small>{who} · {clock(message.createdAt)}{message.status ? <> · <span className={`ticks s-${message.status.toLowerCase()}`}>{message.status === "READ" ? "✓✓" : message.status === "DELIVERED" ? "✓✓" : message.status === "FAILED" ? "!" : "✓"}</span> {statusLabels[message.status] ?? message.status}</> : null}</small>
                  {message.mediaUrl && message.contentType === "image" ? <img className="message-media" src={message.mediaUrl} alt={message.body || "Imagen compartida"} /> : null}
                  {message.mediaUrl && message.contentType === "audio" ? <audio className="message-audio" controls src={message.mediaUrl}>Audio recibido</audio> : null}
                  {message.body ? <p>{message.body}</p> : null}
                  {message.status === "FAILED" && message.errorDetail ? <span className="message-error">{message.errorDetail}</span> : null}
                </div>
              </Fragment>;
            })}
            {phoneReplyHidden && <div className="system-note"><Icon name="phone" size={14} />Se respondió desde la app del celular {relativeTime(selected.lastPhoneReplyAt!).toLowerCase()}. El texto no se sincroniza con el CRM.</div>}
          </div>
          {newMessages && <button className="new-message-button" onClick={() => { if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight; setNewMessages(false); }}>↓ Mensajes nuevos</button>}

          {canCompose ? <form className="composer" onSubmit={sendMessage}>
            <textarea ref={composerRef} aria-label="Mensaje" rows={1} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Escribe un mensaje… (Enter envía, Shift+Enter nueva línea)" disabled={sending}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void sendMessage(); } }} />
            <button className="send-btn" disabled={sending || !draft.trim()} aria-label="Enviar mensaje"><Icon name="send" size={17} />{sending ? "Enviando…" : "Enviar"}</button>
          </form> : <div className="composer composer-locked">
            <span>{!ycloudConnected ? "WhatsApp (YCloud) no está configurado: no se pueden enviar mensajes." : agentMode === "IA" ? "La IA atiende este chat. Toma el control para escribir tú." : "Toma el control para responder manualmente."}</span>
            {ycloudConnected && <button className="btn" disabled={modeBusy} onClick={() => void setAutomation("HUMANO")}><Icon name="user" size={15} />Tomar control y responder</button>}
          </div>}
          {sendError ? <p className="send-error" role="alert">{sendError}</p> : null}
        </section>

        {liveMode && <ContactPanel key={selected.id} conversation={selected} open={contactOpen} onClose={() => setContactOpen(false)} onChange={() => setReloadKey(value => value + 1)} isAdmin={currentUser?.role === "ADMIN"} assignableUsers={assignableUsers} />}
      </section>
    </main>
  );
}

const dayKey = (value: string) => new Date(value).toLocaleDateString("es-PE", { timeZone: "America/Lima" });
function dayLabel(value: string) {
  const key = dayKey(value);
  if (key === dayKey(new Date().toISOString())) return "Hoy";
  if (key === dayKey(new Date(Date.now() - DAY).toISOString())) return "Ayer";
  const label = new Date(value).toLocaleDateString("es-PE", { timeZone: "America/Lima", weekday: "long", day: "numeric", month: "long" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}
const clock = (value: string) => new Date(value).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit" });

function relativeTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return "Ahora";
  if (minutes < 60) return `Hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `Hace ${hours} h` : `Hace ${Math.floor(hours / 24)} d`;
}
