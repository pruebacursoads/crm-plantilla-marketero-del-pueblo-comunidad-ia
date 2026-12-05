// Análisis de perfil de clientes a partir de lo que escriben por WhatsApp (SOLO LECTURA, sin IA y sin costo).
// Funciones puras: detectan distrito, dirección, productos e intenciones en el texto de los mensajes.
// No tiene imports para poder probarse directamente (tests/customer-analysis.test.mjs).

export function norm(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// Distritos de Lima Metropolitana y Callao con sus formas habituales de escribirlos. "Lima" a secas no se usa:
// casi todos lo mencionan y no indica distrito.
const DISTRICT_ALIASES: Array<[string, string[]]> = [
  ["Miraflores", ["miraflores"]], ["San Isidro", ["san isidro"]], ["Surquillo", ["surquillo"]],
  ["Santiago de Surco", ["santiago de surco", "surco", "chacarilla", "monterrico"]], ["Chorrillos", ["chorrillos"]], ["Barranco", ["barranco"]],
  ["Jesús María", ["jesus maria"]], ["Lince", ["lince"]], ["San Borja", ["san borja"]], ["La Molina", ["la molina", "molina"]],
  ["Magdalena del Mar", ["magdalena"]], ["Pueblo Libre", ["pueblo libre"]], ["San Miguel", ["san miguel"]], ["Breña", ["brena"]],
  ["Cercado de Lima", ["cercado de lima", "cercado", "centro de lima"]], ["La Victoria", ["la victoria"]], ["Rímac", ["rimac"]],
  ["San Luis", ["san luis"]], ["Ate", ["ate vitarte", "ate", "vitarte"]], ["Santa Anita", ["santa anita"]], ["El Agustino", ["el agustino", "agustino"]],
  ["San Juan de Lurigancho", ["san juan de lurigancho", "sjl"]], ["San Juan de Miraflores", ["san juan de miraflores", "sjm"]],
  ["Villa María del Triunfo", ["villa maria del triunfo", "vmt"]], ["Villa El Salvador", ["villa el salvador"]],
  ["San Martín de Porres", ["san martin de porres", "smp"]], ["Los Olivos", ["los olivos"]], ["Independencia", ["independencia"]],
  ["Comas", ["comas"]], ["Carabayllo", ["carabayllo"]], ["Puente Piedra", ["puente piedra"]], ["Callao", ["callao", "bellavista", "la perla"]],
  ["Ventanilla", ["ventanilla"]], ["Lurín", ["lurin"]], ["Pachacámac", ["pachacamac"]], ["Cieneguilla", ["cieneguilla"]],
  ["Chaclacayo", ["chaclacayo"]], ["Lurigancho-Chosica", ["chosica", "lurigancho"]], ["Punta Hermosa", ["punta hermosa"]], ["San Bartolo", ["san bartolo"]],
];
// Se prueban primero los alias más largos ("san juan de lurigancho" antes que "lurigancho").
const ALIAS_INDEX = DISTRICT_ALIASES.flatMap(([name, aliases]) => aliases.map((alias) => ({ name, alias, re: new RegExp(`(^|[^a-z])${alias.replace(/ /g, "\\s+")}([^a-z]|$)`) })))
  .sort((a, b) => b.alias.length - a.alias.length);

export function detectDistrict(text: string): string | null {
  const clean = norm(text);
  for (const { name, re } of ALIAS_INDEX) if (re.test(clean)) return name;
  return null;
}

// Canoniza lo escrito en la ficha del contacto (campo ciudad), p. ej. "surco" -> "Santiago de Surco".
export function canonicalDistrict(value: string | null | undefined) {
  if (!value || !value.trim()) return null;
  return detectDistrict(value) ?? value.trim();
}

const ADDRESS = /\b(av(?:enida)?\.?|calle|jr\.?|jir[oó]n|psje\.?|pasaje|mz\.?|manzana|urb\.?|urbanizaci[oó]n|condominio|edificio|edif\.?|dpto\.?|departamento|malec[oó]n|ovalo|óvalo|prolongaci[oó]n)\s+[a-z0-9áéíóúñ#°º.,\- ]{3,90}/i;
export function detectAddress(text: string): string | null {
  const match = ADDRESS.exec(text);
  return match ? match[0].replace(/\s+/g, " ").trim().slice(0, 90) : null;
}

export const INTENTS: Array<{ id: string; label: string; re: RegExp }> = [
  { id: "PRICE", label: "Precio o promociones", re: /\b(precio|precios|cuanto|cuesta|cuestan|costo|promo|promocion|oferta|descuento|2x1)\b/ },
  { id: "DELIVERY", label: "Delivery o cobertura", re: /\b(delivery|envio|envios|enviar|entrega|entregan|llegan|llega|reparto|despacho|cobertura|distrito)\b/ },
  { id: "PAYMENT", label: "Formas de pago", re: /\b(pago|pagar|pagos|yape|plin|transferencia|deposito|tarjeta|efectivo)\b/ },
  { id: "BUY", label: "Quiere comprar", re: /\b(pedido|pedir|comprar|compro|encargar|reservar|separar|me llevo|me los llevo|quiero (?:\d+|un|una|dos|tres|el|la|los|las|pedir|comprar))\b/ },
  { id: "MENU", label: "Sabores, carta o fotos", re: /\b(sabores|sabor|carta|menu|catalogo|foto|fotos|como se ve|como son|opciones)\b/ },
  { id: "INGREDIENTS", label: "Ingredientes o azúcar", re: /\b(ingrediente|ingredientes|azucar|sin azucar|stevia|endulza|endulzado|gluten|lactosa|vegano|keto|calorias|saludable)\b/ },
  { id: "SCHEDULE", label: "Horarios o tiempos", re: /\b(horario|hora|hoy|manana|cuando|demora|tiempo|abierto|atienden)\b/ },
  { id: "EVENTS", label: "Eventos o cantidades grandes", re: /\b(evento|cumpleanos|cumple|docena|docenas|mayor|mayorista|empresa|corporativo|bocaditos)\b/ },
];
export function detectIntents(text: string) {
  const clean = norm(text);
  return INTENTS.filter((intent) => intent.re.test(clean)).map((intent) => intent.id);
}

function words(value: string) {
  return (norm(value).match(/[a-z]{4,}/g) ?? []);
}
function close(a: string, b: string) {
  if (a === b) return true;
  if (a.length < 6 || Math.abs(a.length - b.length) > 2) return false;
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const temp = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1)); previous = temp; }
  }
  return row[b.length] <= (a.length >= 9 ? 2 : 1);
}

// Palabras que distinguen a cada producto del catálogo (se descartan las que comparten varios, como "porción").
export function productMatcher(titles: string[]) {
  const counts = new Map<string, number>();
  const perTitle = titles.map((title) => [...new Set(words(title))].filter((word) => !["para", "with", "porcion"].includes(word)));
  perTitle.forEach((list) => list.forEach((word) => counts.set(word, (counts.get(word) ?? 0) + 1)));
  const keys = titles.map((title, index) => ({ title, keys: perTitle[index].filter((word) => (counts.get(word) ?? 0) === 1) }));
  return (text: string) => {
    const found = new Set(words(text));
    // Singular/plural sencillo ("galleta" / "galletas").
    for (const word of [...found]) { found.add(word.replace(/s$/, "")); found.add(`${word}s`); }
    return keys.filter(({ keys: list }) => list.some((key) => found.has(key) || [...found].some((word) => close(word, key)))).map(({ title }) => title);
  };
}

export type InboundRow = { conversationId: string; body: string | null; createdAt: string };
export type CustomerRow = {
  conversationId: string; name: string; phone: string; city: string | null; source: string; headline: string | null; level: string;
  orders: Array<{ status: string; total: number; createdAt: string; items: Array<{ name: string; quantity: number; subtotalPen: string }> }>;
};

export function buildProfiles(customers: CustomerRow[], inbound: InboundRow[], catalog: string[]) {
  const match = productMatcher(catalog);
  const byConversation = new Map<string, InboundRow[]>();
  for (const row of inbound) { const list = byConversation.get(row.conversationId) ?? []; list.push(row); byConversation.set(row.conversationId, list); }
  return customers.map((customer) => {
    const messages = (byConversation.get(customer.conversationId) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    let mentioned: string | null = null; let address: string | null = null;
    const products = new Map<string, number>(); const intents = new Set<string>();
    for (const message of messages) {
      const body = message.body ?? "";
      if (!body) continue;
      mentioned = detectDistrict(body) ?? mentioned;
      address = detectAddress(body) ?? address;
      for (const title of match(body)) products.set(title, (products.get(title) ?? 0) + 1);
      detectIntents(body).forEach((intent) => intents.add(intent));
    }
    const fromCard = canonicalDistrict(customer.city);
    const paid = customer.orders.filter((order) => order.status === "PAID");
    const bought = new Map<string, number>();
    for (const order of customer.orders.filter((item) => item.status !== "CANCELLED")) for (const item of order.items) {
      const title = match(item.name)[0] ?? item.name;
      bought.set(title, (bought.get(title) ?? 0) + Number(item.quantity || 0));
    }
    return {
      conversationId: customer.conversationId, name: customer.name, phone: customer.phone, source: customer.source, headline: customer.headline, level: customer.level,
      district: fromCard ?? mentioned, districtFrom: fromCard ? "ficha" : mentioned ? "mensaje" : null, address,
      products: [...products.entries()].sort((a, b) => b[1] - a[1]).map(([title]) => title), productMentions: Object.fromEntries(products), intents: [...intents],
      messages: messages.length, firstAt: messages[0]?.createdAt ?? null, lastAt: messages.at(-1)?.createdAt ?? null,
      orders: customer.orders.filter((order) => order.status !== "CANCELLED").length, paidOrders: paid.length,
      paidTotal: Math.round(paid.reduce((sum, order) => sum + Number(order.total), 0) * 100) / 100,
      bought: Object.fromEntries(bought),
    };
  });
}
export type Profile = ReturnType<typeof buildProfiles>[number];

export function summarize(profiles: Profile[], inbound: InboundRow[], catalog: string[], covered: string[]) {
  const coveredSet = new Set(covered.map((name) => canonicalDistrict(name)));
  const districts = new Map<string, { name: string; covered: boolean; chats: number; withAddress: number; ordered: number; buyers: number; revenue: number }>();
  const products = new Map<string, { title: string; chats: number; mentions: number; buyers: number; units: number }>();
  catalog.forEach((title) => products.set(title, { title, chats: 0, mentions: 0, buyers: 0, units: 0 }));
  const intents = new Map(INTENTS.map((intent) => [intent.id, { id: intent.id, label: intent.label, chats: 0 }]));
  const sources = new Map<string, { source: string; chats: number; buyers: number; revenue: number }>();
  for (const profile of profiles) {
    if (profile.district) {
      const entry = districts.get(profile.district) ?? { name: profile.district, covered: coveredSet.has(profile.district), chats: 0, withAddress: 0, ordered: 0, buyers: 0, revenue: 0 };
      entry.chats += 1; if (profile.address) entry.withAddress += 1; if (profile.orders) entry.ordered += 1;
      if (profile.paidOrders) { entry.buyers += 1; entry.revenue += profile.paidTotal; }
      districts.set(profile.district, entry);
    }
    for (const title of profile.products) { const entry = products.get(title) ?? { title, chats: 0, mentions: 0, buyers: 0, units: 0 }; entry.chats += 1; entry.mentions += profile.productMentions[title] ?? 0; products.set(title, entry); }
    for (const [title, units] of Object.entries(profile.bought)) { const entry = products.get(title) ?? { title, chats: 0, mentions: 0, buyers: 0, units: 0 }; entry.buyers += 1; entry.units += units; products.set(title, entry); }
    profile.intents.forEach((id) => { const entry = intents.get(id); if (entry) entry.chats += 1; });
    const source = sources.get(profile.source) ?? { source: profile.source, chats: 0, buyers: 0, revenue: 0 };
    source.chats += 1; if (profile.paidOrders) { source.buyers += 1; source.revenue += profile.paidTotal; }
    sources.set(profile.source, source);
  }
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  const limaHour = new Intl.DateTimeFormat("en-US", { timeZone: "America/Lima", hour: "numeric", hourCycle: "h23" });
  for (const row of inbound) hours[Number(limaHour.format(new Date(row.createdAt))) % 24].count += 1;
  const buyers = profiles.filter((profile) => profile.paidOrders > 0);
  const revenue = buyers.reduce((sum, profile) => sum + profile.paidTotal, 0);
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    totals: {
      customers: profiles.length, messages: inbound.length,
      withDistrict: profiles.filter((profile) => profile.district).length,
      withAddress: profiles.filter((profile) => profile.address).length,
      askedProduct: profiles.filter((profile) => profile.products.length).length,
      ordered: profiles.filter((profile) => profile.orders).length,
      buyers: buyers.length, revenue: round(revenue), avgTicket: buyers.length ? round(revenue / buyers.reduce((sum, profile) => sum + profile.paidOrders, 0)) : 0,
      repeatBuyers: buyers.filter((profile) => profile.paidOrders > 1).length,
      outsideCoverage: profiles.filter((profile) => profile.district && !coveredSet.has(profile.district)).length,
    },
    districts: [...districts.values()].map((entry) => ({ ...entry, revenue: round(entry.revenue) })).sort((a, b) => b.chats - a.chats || b.revenue - a.revenue),
    products: [...products.values()].sort((a, b) => b.chats - a.chats || b.units - a.units),
    intents: [...intents.values()].sort((a, b) => b.chats - a.chats),
    sources: [...sources.values()].map((entry) => ({ ...entry, revenue: round(entry.revenue) })).sort((a, b) => b.chats - a.chats),
    hours,
  };
}
