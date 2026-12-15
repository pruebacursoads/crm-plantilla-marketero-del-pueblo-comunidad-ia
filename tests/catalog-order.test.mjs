import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/catalog-order.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const module = { exports: {} };
new Function("module", "exports", outputText)(module, module.exports);
const { parseCatalogOrder, looksLikeCatalogOrder } = module.exports;

// Mensaje tal como debe enviarlo el catálogo web.
const PREVENTA = `¡Hola! ✨ Quiero hacer este pedido:

*PREVENTA*
• 1 × Producto A — S/65
• 1 × Caja regalo · 12 unidades — S/36

*ACCESORIOS*
• 1 × Producto B — S/26

*Total: S/127* · ahorro S/54
*Adelanto para separar la preventa (50%):* S/50.50
_El delivery no está incluido._

*Entrega preventa:* Martes 22 de diciembre, 2:00 a 6:00 p. m.
*Delivery a:* Zona Norte
Les envío mi ubicación para que me coticen el delivery.`;

test("lee un pedido del catálogo con preventa, adelanto, entrega y distrito", () => {
  const order = parseCatalogOrder(PREVENTA);
  assert.ok(order);
  assert.equal(order.items.length, 3);
  assert.deepEqual(order.items[0], { name: "Producto A", quantity: 1, unitPricePen: "65.00", subtotalPen: "65.00", section: "PREVENTA", preorder: true });
  assert.equal(order.items[2].section, "ACCESORIOS");
  assert.equal(order.items[2].preorder, false);
  assert.equal(order.totalPen, "127.00");
  assert.equal(order.statedTotalPen, "127.00");
  assert.equal(order.totalMatches, true);
  assert.equal(order.depositPen, "50.50");
  assert.equal(order.deliveryLabel, "Martes 22 de diciembre, 2:00 a 6:00 p. m.");
  assert.equal(order.district, "Zona Norte");
  assert.equal(order.pickupPoint, null);
});

test("cantidades mayores a 1 y variantes entre paréntesis; recojo en tienda", () => {
  const order = parseCatalogOrder(`¡Hola! ✨ Quiero hacer este pedido:

*OFERTAS*
• 3 × Producto C (color azul) — S/48
• 2 × Producto D — S/48

*Total: S/96*
_El delivery no está incluido._

*Recojo en:* Tienda principal`);
  assert.equal(order.items[0].name, "Producto C (color azul)");
  assert.equal(order.items[0].quantity, 3);
  assert.equal(order.items[0].unitPricePen, "16.00");
  assert.equal(order.items[0].subtotalPen, "48.00");
  assert.equal(order.totalPen, "96.00");
  assert.equal(order.depositPen, null);
  assert.equal(order.deliveryLabel, null);
  assert.equal(order.district, null);
  assert.equal(order.pickupPoint, "Tienda principal");
});

test("avisa si el total escrito no coincide con las líneas (mensaje editado)", () => {
  const edited = PREVENTA.replace("*Total: S/127*", "*Total: S/100*");
  const order = parseCatalogOrder(edited);
  assert.equal(order.totalPen, "127.00");
  assert.equal(order.statedTotalPen, "100.00");
  assert.equal(order.totalMatches, false);
});

test("tolera el mensaje copiado sin viñeta especial ni guion largo", () => {
  const order = parseCatalogOrder("Quiero hacer este pedido:\n- 2 x Caja regalo · 21 unidades - S/100\n*Total: S/100*");
  assert.equal(order.items[0].quantity, 2);
  assert.equal(order.items[0].unitPricePen, "50.00");
});

test("ignora mensajes que no son del catálogo o sin productos", () => {
  assert.equal(looksLikeCatalogOrder("Hola, ¿tienen el producto B?"), false);
  assert.equal(parseCatalogOrder("Hola, ¿tienen el producto B?"), null);
  assert.equal(parseCatalogOrder("Quiero hacer este pedido: dos cajas"), null);
  assert.equal(parseCatalogOrder(null), null);
  assert.equal(parseCatalogOrder("Quiero hacer este pedido:\n• 0 × Producto A — S/65"), null);
});

test("preventa que el cliente necesita antes de las fechas fijas (a consultar)", () => {
  const order = parseCatalogOrder(PREVENTA.replace(
    "*Entrega preventa:* Martes 22 de diciembre, 2:00 a 6:00 p. m.",
    "*Entrega preventa:* La necesito antes, para mañana sábado 13 (a consultar disponibilidad)"));
  assert.equal(order.deliveryLabel, "La necesito antes, para mañana sábado 13 (a consultar disponibilidad)");
  assert.equal(order.totalPen, "127.00");
});
