// Identidad de un cliente de WhatsApp. Desde 2026 se puede escribir con nombre de usuario sin compartir el número:
// YCloud omite el teléfono (`from` / `to`) y envía el BSUID ("US.13491208655302741918"), un identificador por negocio.
// Docs: https://docs.ycloud.com/reference/bsuid

export type WhatsappIdentity = { phone: string | null; userId: string | null; parentUserId: string | null; username: string | null };

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function normalizePhone(value: unknown) {
  const digits = text(value)?.replace(/\D/g, "") ?? "";
  return digits || null;
}

export function normalizeUsername(value: unknown) {
  return text(value)?.replace(/^@+/, "") || null;
}

// Un BSUID lleva el código de país en letras y un punto; un teléfono son solo dígitos.
export function isBsuid(value: unknown) {
  return /^[A-Z]{2}\.[A-Z0-9.]+$/i.test(text(value) ?? "");
}

// Mensaje entrante (whatsappInboundMessage).
export function inboundIdentity(message: Record<string, any> | null | undefined): WhatsappIdentity {
  return {
    phone: normalizePhone(message?.from),
    userId: text(message?.fromUserId),
    parentUserId: text(message?.fromParentUserId),
    username: normalizeUsername(message?.customerProfile?.username),
  };
}

// Mensaje saliente (whatsappMessage de echoes o estados): recipientUserId es el campo actual; toUserId, su alias antiguo.
export function recipientIdentity(message: Record<string, any> | null | undefined): WhatsappIdentity {
  return {
    phone: normalizePhone(message?.to),
    userId: text(message?.recipientUserId) ?? text(message?.toUserId),
    parentUserId: text(message?.parentRecipientUserId) ?? text(message?.toParentUserId),
    username: null,
  };
}

export function hasIdentity(identity: WhatsappIdentity) {
  return Boolean(identity.phone || identity.userId);
}

// Destino para POST /v2/whatsapp/messages: teléfono en `to`; BSUID en `recipient` (nunca los dos: `to` gana).
export function ycloudRecipient(address: string) {
  const value = address.trim();
  if (isBsuid(value)) return { recipient: value };
  const phone = normalizePhone(value);
  if (!phone) throw new Error("El contacto no tiene número ni usuario de WhatsApp para responder.");
  return { to: `+${phone}` };
}

// Aviso de WhatsApp cuando el cliente cambia de número o de BSUID (mensaje de tipo "system").
export function identityChange(message: Record<string, any> | null | undefined) {
  const system = message?.type === "system" ? message.system : null;
  if (!system || !["user_changed_number", "user_changed_user_id"].includes(system.type)) return null;
  return {
    type: String(system.type) as "user_changed_number" | "user_changed_user_id",
    previousUserId: text(system.previous_user_id),
    userId: text(system.user_id),
    parentUserId: text(system.parent_user_id),
    phone: system.type === "user_changed_number" ? normalizePhone(system.wa_id) : null,
  };
}
