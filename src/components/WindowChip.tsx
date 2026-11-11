"use client";
import { useEffect, useState } from "react";
import { formatLeft, serviceWindow } from "@/lib/lead-score";

// Solo informativo: muestra cuánto queda de la ventana de 24 h para escribir texto libre por WhatsApp.
export default function WindowChip({ lastInboundAt, long = false }: { lastInboundAt?: string | null; long?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => window.clearInterval(timer); }, []);
  const win = serviceWindow(lastInboundAt, now);
  if (win.state === "NONE") return null;
  if (win.state === "CLOSED") return <span className="win win-closed" title="Pasaron más de 24 h desde el último mensaje del cliente: solo plantillas aprobadas.">{long ? "Ventana 24 h cerrada · solo plantillas" : "24 h cerrada"}</span>;
  return <span className={`win ${win.state === "CLOSING" ? "win-closing" : "win-open"}`} title="Tiempo que queda para escribirle texto libre.">{long ? `Ventana 24 h · quedan ${formatLeft(win.msLeft)}` : `⏱ ${formatLeft(win.msLeft)}`}</span>;
}
