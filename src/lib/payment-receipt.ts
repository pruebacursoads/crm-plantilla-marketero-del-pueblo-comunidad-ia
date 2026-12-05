// Lógica pura (sin dependencias) para detectar pagos en los chats:
// 1) validar lo que la IA leyó de una imagen (comprobante de Yape, Plin o transferencia);
// 2) reconocer menciones de pago en el texto que escribe el cliente ("ya te yapeé 45", "Pagado").
// Ninguna detección crea una venta por sí sola: alguien la confirma en /payments.

export const PAYMENT_METHODS = ["YAPE", "PLIN", "TRANSFERENCIA", "EFECTIVO", "OTRO"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const MAX_AMOUNT_PEN = 10000;
export const MIN_CONFIDENCE = 0.5;

export type Receipt = {
  isPayment: boolean;
  amount: number | null;
  currency: string;
  method: PaymentMethod | null;
  operationCode: string | null;
  payerName: string | null;
  receiptAt: string | null;
  confidence: number;
};

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function parseAmount(value: unknown): number | null {
  let amount: number;
  if (typeof value === "number") amount = value;
  else if (typeof value === "string") {
    const digits = value.replace(/[^\d.,]/g, "").replace(/^[.,]+|[.,]+$/g, ""); // "S/. 15" → "15"
    if (!digits) return null;
    // "1,250.50" → 1250.50 ; "49,90" → 49.90
    const normalized = /,\d{1,2}$/.test(digits) && !digits.includes(".") ? digits.replace(",", ".") : digits.replace(/,/g, "");
    amount = Number(normalized);
  } else return null;
  if (!Number.isFinite(amount) || amount <= 0 || amount >= MAX_AMOUNT_PEN) return null;
  return Math.round(amount * 100) / 100;
}

export function parseMethod(value: unknown): PaymentMethod | null {
  const text = clean(value, 40).toUpperCase();
  if (!text) return null;
  if (text.includes("YAPE")) return "YAPE";
  if (text.includes("PLIN")) return "PLIN";
  if (/TRANSFER|DEPOSIT|BCP|INTERBANK|BBVA|SCOTIA|BANCO/.test(text)) return "TRANSFERENCIA";
  if (text.includes("EFECTIVO")) return "EFECTIVO";
  return "OTRO";
}

export function parseReceiptDate(value: unknown, now = Date.now()): string | null {
  const text = clean(value, 40);
  if (!text) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00-05:00` : text);
  const time = date.getTime();
  if (Number.isNaN(time) || time > now + 86400000 || time < Date.UTC(2024, 0, 1)) return null;
  return date.toISOString();
}

// Valida la respuesta JSON de la IA. Si algo no cuadra, se descarta el dato (nunca se inventa un monto).
export function parseReceipt(raw: unknown, now = Date.now()): Receipt {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const confidence = Math.max(0, Math.min(1, Number(data.confidence) || 0));
  const currencyText = clean(data.currency, 8).toUpperCase();
  const currency = currencyText === "USD" || currencyText === "$" ? "USD" : "PEN";
  const operationCode = clean(data.operationCode, 40).replace(/[^\w-]/g, "") || null;
  const isPayment = data.isPaymentReceipt === true && confidence >= MIN_CONFIDENCE;
  return {
    isPayment,
    amount: isPayment ? parseAmount(data.amount) : null,
    currency,
    method: isPayment ? parseMethod(data.method) : null,
    operationCode: isPayment ? operationCode : null,
    payerName: isPayment ? clean(data.payerName, 80) || null : null,
    receiptAt: isPayment ? parseReceiptDate(data.date, now) : null,
    confidence,
  };
}

// ---------- Texto del cliente ----------

export type TextSignal = { kind: "DONE" | "INTENT"; method: PaymentMethod | null; amount: number | null };

const lower = (value: string) => value.toLowerCase();
const plain = (value: string) => lower(value).normalize("NFD").replace(/[̀-ͯ]/g, "");

// Los patrones se aplican al texto SIN tildes (\b de JavaScript no reconoce letras con tilde).
// Pago ya hecho (pasado): "ya te yapeé", "pagado", "transferí", "ahí va la captura".
const DONE = [
  // "ya te pago" en Perú suele ser futuro ("ahorita te pago"): queda como intención, no como pago hecho.
  /\byapee\b/, /\bplinee\b/,
  /\bya\s+(?:te\s+|le\s+|les\s+)?(?:yapee|yape\b|plinee|pague|pagu|transferi|deposite|abone|envie\s+el\s+pago)/,
  /\bpagad[oa]\b/, /\bya\s+esta\s+pagad/, /\btransferi\b/, /\bdeposite\b/, /\babone\b/,
  /\b(?:te|le|les)\s+(?:envie|mande|pase)\s+(?:el\s+|la\s+)?(?:yape|plin|captura|comprobante|voucher|pago)/,
  /\b(?:ahi|aqui)\s+(?:va|esta|te\s+(?:mando|envio|paso))\s+(?:el\s+|la\s+)?(?:captura|comprobante|voucher|yape|plin|pago)/,
  /\blisto\s+(?:el\s+)?(?:yape|plin|pago)\b/,
];
// "yapeó"/"yapeé" solo se distinguen de "yapeo" (presente) por la tilde: se revisa el texto original.
const DONE_ACCENTED = /(?:yape|pline)[óé](?![a-záéíóúñ])/;
// Intención de pagar (aún no confirmado): "te yapeo 14.50", "¿a qué número yapeo?".
const INTENT = [
  /\b(?:te|le|les)\s+(?:yapeo|plineo|transfiero|deposito|pago)\b/, /\byapeo\b/, /\bplineo\b/,
  /\ble\s+hago\s+el\s+(?:yape|plin|pago)/, /\bnumero\s+(?:para\s+)?(?:yapear|plinear|pagar|el\s+yape)/,
  /\ba\s+que\s+numero/, /\b(?:se\s+puede|puedo)\s+pagar\b/, /\bpagar\s+(?:con|por)\s+(?:yape|plin)/,
  /\bpaso\s+el\s+(?:yape|plin)/, /\bhago\s+el\s+(?:yape|plin)/,
];
const NEGATIVE = /\bno\s+(?:tengo|uso|cuento\s+con)\s+(?:yape|plin)|\bsin\s+yape\b/;

export function amountFromText(body: string): number | null {
  const text = lower(body);
  const patterns = [
    /s\/\.?\s*(\d{1,4}(?:[.,]\d{1,2})?)/, /(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:soles|sol\b|lucas)/,
    /(?:yape\w*|pline\w*|pag\w*|transfer\w*|deposit\w*|abon\w*)\s+(?:de\s+|el\s+|los\s+)?(\d{1,4}(?:[.,]\d{1,2})?)\b/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) { const amount = parseAmount(match[1]); if (amount !== null) return amount; }
  }
  return null;
}

export function detectPaymentText(body: string | null | undefined): TextSignal | null {
  if (!body || body.length > 600) return null;
  const text = plain(body);
  if (NEGATIVE.test(text)) return null;
  const method = /yape/.test(text) ? "YAPE" : /plin/.test(text) ? "PLIN" : /transfer|deposit|bcp|interbank|bbva|scotiabank/.test(text) ? "TRANSFERENCIA" : null;
  const isQuestion = /\?\s*$/.test(text.trim()) || /^[¿]/.test(text.trim());
  const done = DONE_ACCENTED.test(lower(body)) || DONE.some((pattern) => pattern.test(text));
  if (done && !isQuestion) return { kind: "DONE", method, amount: amountFromText(body) };
  if (done || INTENT.some((pattern) => pattern.test(text))) return { kind: "INTENT", method, amount: amountFromText(body) };
  return null;
}

// Mismo número de operación en dos comprobantes = posible duplicado (reenvío de la misma captura).
export function duplicateCodes(rows: { operationCode: string | null }[]): Set<string> {
  const seen = new Map<string, number>();
  for (const row of rows) if (row.operationCode) seen.set(row.operationCode, (seen.get(row.operationCode) ?? 0) + 1);
  return new Set([...seen].filter(([, count]) => count > 1).map(([code]) => code));
}

export const RECEIPT_PROMPT = `Mira esta imagen enviada por un cliente de una pastelería en Lima (Perú) por WhatsApp.
¿Es un comprobante o captura de pago (Yape, Plin, transferencia bancaria, depósito, voucher)?
Fotos de productos, menús, direcciones, stickers o memes NO son comprobantes.
Devuelve SOLO JSON con esta forma:
{"isPaymentReceipt": true|false, "amount": número en la moneda del comprobante (sin símbolo) o null, "currency": "PEN"|"USD",
 "method": "YAPE"|"PLIN"|"TRANSFERENCIA"|"OTRO"|null, "operationCode": "número de operación" o null,
 "payerName": "nombre de quien paga" o null, "date": "fecha y hora en ISO 8601 con -05:00" o null, "confidence": 0 a 1}
Si no se lee el monto con claridad, usa null. No inventes datos.`;
