import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/customer-analysis.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const module = { exports: {} };
new Function("module", "exports", outputText)(module, module.exports);
const { detectDistrict, detectAddress, detectIntents, productMatcher, buildProfiles, summarize } = module.exports;

const catalog = ["Torta de chocolate", "Torta de maracuyá", "Galleta de avena", "Brownie clásico", "Alfajor de maicena"];

test("detecta distritos con alias y sin confundir los compuestos", () => {
  assert.equal(detectDistrict("Hola, estoy en San Juan de Lurigancho"), "San Juan de Lurigancho");
  assert.equal(detectDistrict("llegan a chosica?"), "Lurigancho-Chosica");
  assert.equal(detectDistrict("vivo en surco"), "Santiago de Surco");
  assert.equal(detectDistrict("soy de SJL"), "San Juan de Lurigancho");
  assert.equal(detectDistrict("Jesús María por favor"), "Jesús María");
  assert.equal(detectDistrict("¿ves la foto? estoy en Lima"), null);
});

test("detecta direcciones e intenciones", () => {
  assert.match(detectAddress("Mi dirección es Av. Larco 1234, dpto 502"), /^Av\. Larco 1234/);
  assert.equal(detectAddress("hola, cuánto cuesta?"), null);
  const intents = detectIntents("¿Cuánto cuesta y aceptan Yape? Quiero 2");
  assert.ok(intents.includes("PRICE") && intents.includes("PAYMENT") && intents.includes("BUY"));
});

test("reconoce productos aunque estén mal escritos o en plural", () => {
  const match = productMatcher(catalog);
  assert.deepEqual(match("tienes el de chocolatte?"), ["Torta de chocolate"]);
  assert.deepEqual(match("quiero maracuya y unos alfajores"), ["Torta de maracuyá", "Alfajor de maicena"]);
  assert.deepEqual(match("hola buenas tardes"), []);
});

test("arma perfiles y resume por distrito y producto", () => {
  const customers = [
    { conversationId: "a", name: "Ana", phone: "51911", city: null, source: "META_AD", headline: "Promo", level: "WON", orders: [{ status: "PAID", total: 52, createdAt: "2026-12-01T15:00:00Z", items: [{ name: "Torta de chocolate", quantity: 2, subtotalPen: "52.00" }] }] },
    { conversationId: "b", name: "Beto", phone: "51922", city: "surco", source: "UNKNOWN", headline: null, level: "NEW", orders: [] },
    { conversationId: "c", name: "Caro", phone: "51933", city: null, source: "META_AD", headline: "Promo", level: "NEW", orders: [] },
  ];
  const inbound = [
    { conversationId: "a", body: "Hola, ¿tienes chocolate? Estoy en Barranco", createdAt: "2026-12-01T14:00:00Z" },
    { conversationId: "a", body: "Av. Pardo 500, dpto 3", createdAt: "2026-12-01T14:05:00Z" },
    { conversationId: "b", body: "precio del brownie?", createdAt: "2026-12-01T16:00:00Z" },
    { conversationId: "c", body: "llegan al Callao?", createdAt: "2026-12-01T17:00:00Z" },
  ];
  const profiles = buildProfiles(customers, inbound, catalog);
  assert.equal(profiles[0].district, "Barranco");
  assert.equal(profiles[0].districtFrom, "mensaje");
  assert.match(profiles[0].address, /^Av\. Pardo 500/);
  assert.equal(profiles[1].district, "Santiago de Surco");
  assert.equal(profiles[1].districtFrom, "ficha");
  const summary = summarize(profiles, inbound, catalog, ["Barranco", "Surco"]);
  assert.equal(summary.totals.buyers, 1);
  assert.equal(summary.totals.outsideCoverage, 1);
  const barranco = summary.districts.find((row) => row.name === "Barranco");
  assert.equal(barranco.revenue, 52);
  assert.equal(barranco.covered, true);
  assert.equal(summary.districts.find((row) => row.name === "Callao").covered, false);
  const torta = summary.products.find((row) => row.title === "Torta de chocolate");
  assert.equal(torta.chats, 1);
  assert.equal(torta.units, 2);
});
