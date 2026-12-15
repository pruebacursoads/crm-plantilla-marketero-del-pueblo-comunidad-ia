// Pedidos que llegan desde tu catálogo web. El cliente arma su pedido en la web
// y lo envía por WhatsApp con un formato fijo; aquí lo leemos para registrarlo como pedido PENDIENTE.
// Lógica pura (sin base de datos) para poder probarla: tests/catalog-order.test.mjs.
//
// Formato esperado (tu web debe abrir WhatsApp con un texto así; ver README, "Pedidos desde tu catálogo web"):
//   ¡Hola! Quiero hacer este pedido:
//   *PREVENTA*
//   • 1 × Producto A — S/65
//   *Total: S/127* · ahorro S/54
//   *Adelanto para separar la preventa (50%):* S/50.50
//   *Entrega preventa:* Martes 22 de diciembre, 2:00 a 6:00 p. m.
//   *Delivery a:* Zona Norte        (o bien)   *Recojo en:* Tienda principal

export type CatalogOrderItem = {
  name: string;
  quantity: number;
  unitPricePen: string;
  subtotalPen: string;
  section: string | null;
  preorder: boolean;
};

export type CatalogOrder = {
  items: CatalogOrderItem[];
  totalPen: string;            // suma de las líneas (lo que se registra)
  statedTotalPen: string | null; // total escrito en el mensaje
  totalMatches: boolean;       // false si el cliente editó precios o cantidades
  depositPen: string | null;   // adelanto para separar la preventa
  deliveryLabel: string | null; // "Martes 22 de diciembre, 2:00 a 6:00 p. m."
  district: string | null;
  pickupPoint: string | null;
};

const MARKER = /quiero\s+hacer\s+este\s+pedido/i;
const ITEM = /^\s*[•·\-*]\s*(\d{1,4})\s*[×xX]\s*(.+?)\s+[—–-]\s*S\/\s*([\d.,]+)\s*$/;
const SECTION = /^\s*\*([^*]{2,60})\*\s*$/;

function toCents(raw: string): number | null {
  let value = raw.trim();
  // "1,234.50" → "1234.50"; "50,50" → "50.50"
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(value)) value = value.replace(/,/g, "");
  else value = value.replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

const pen = (cents: number) => (cents / 100).toFixed(2);
const clean = (value: string | undefined | null) => {
  const text = (value ?? "").replace(/[*_]/g, "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 160) : null;
};

function field(text: string, label: RegExp) {
  const match = text.match(new RegExp(`^\\s*\\*?${label.source}\\s*:?\\*?\\s*:?\\s*(.+)$`, "im"));
  return clean(match?.[1]);
}

export function looksLikeCatalogOrder(text: unknown): text is string {
  return typeof text === "string" && text.length <= 4000 && MARKER.test(text);
}

export function parseCatalogOrder(text: unknown): CatalogOrder | null {
  if (!looksLikeCatalogOrder(text)) return null;
  const items: CatalogOrderItem[] = [];
  let section: string | null = null;
  let totalCents = 0;

  for (const line of text.split(/\r?\n/)) {
    const header = line.match(SECTION);
    if (header && !/total|adelanto|entrega|delivery|recojo/i.test(header[1])) { section = clean(header[1]); continue; }
    const match = line.match(ITEM);
    if (!match) continue;
    const quantity = Number(match[1]);
    const subtotal = toCents(match[3]);
    const name = clean(match[2]);
    if (!name || !quantity || subtotal === null || subtotal <= 0) continue;
    const unit = Math.round(subtotal / quantity);
    totalCents += subtotal;
    items.push({
      name,
      quantity,
      unitPricePen: pen(unit),
      subtotalPen: pen(subtotal),
      section,
      preorder: /preventa/i.test(section ?? ""),
    });
    if (items.length >= 20) break;
  }
  if (!items.length || totalCents <= 0) return null;

  const statedMatch = text.match(/total\s*:\s*S\/\s*([\d.,]+)/i);
  const stated = statedMatch ? toCents(statedMatch[1]) : null;
  const depositMatch = text.match(/adelanto[^\n:]*:\*?\s*S\/\s*([\d.,]+)/i);
  const deposit = depositMatch ? toCents(depositMatch[1]) : null;

  return {
    items,
    totalPen: pen(totalCents),
    statedTotalPen: stated === null ? null : pen(stated),
    totalMatches: stated === null || stated === totalCents,
    depositPen: deposit === null ? null : pen(deposit),
    deliveryLabel: field(text, /entrega\s+preventa/),
    district: field(text, /delivery\s+a/),
    pickupPoint: field(text, /recojo\s+en/),
  };
}
