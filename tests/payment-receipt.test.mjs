import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/payment-receipt.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const module = { exports: {} };
new Function("module", "exports", outputText)(module, module.exports);
const { parseReceipt, parseAmount, detectPaymentText, amountFromText, duplicateCodes } = module.exports;

const NOW = Date.parse("2026-12-05T12:00:00Z");

test("valida comprobantes leídos por la IA", () => {
  const ok = parseReceipt({ isPaymentReceipt: true, amount: "S/ 49.90", currency: "PEN", method: "Yape", operationCode: "12345678", payerName: "Ana P.", date: "2026-12-04T19:45:00-05:00", confidence: 0.92 }, NOW);
  assert.equal(ok.isPayment, true);
  assert.equal(ok.amount, 49.9);
  assert.equal(ok.method, "YAPE");
  assert.equal(ok.operationCode, "12345678");
  assert.equal(ok.receiptAt, "2026-12-05T00:45:00.000Z");
  // Baja confianza o "no es comprobante": no se guarda monto.
  assert.equal(parseReceipt({ isPaymentReceipt: true, amount: 30, confidence: 0.3 }, NOW).isPayment, false);
  assert.equal(parseReceipt({ isPaymentReceipt: false, amount: 30, confidence: 0.9 }, NOW).amount, null);
  // Montos imposibles y fechas futuras se descartan.
  assert.equal(parseReceipt({ isPaymentReceipt: true, amount: 250000, confidence: 0.9 }, NOW).amount, null);
  assert.equal(parseReceipt({ isPaymentReceipt: true, amount: 20, date: "2027-05-01", confidence: 0.9 }, NOW).receiptAt, null);
  assert.equal(parseReceipt({ isPaymentReceipt: true, method: "Transferencia BCP", amount: 20, confidence: 0.9 }, NOW).method, "TRANSFERENCIA");
  assert.equal(parseReceipt(null, NOW).isPayment, false);
});

test("interpreta montos con coma o punto", () => {
  assert.equal(parseAmount("49,90"), 49.9);
  assert.equal(parseAmount("1,250.50"), 1250.5);
  assert.equal(parseAmount("S/. 15"), 15);
  assert.equal(parseAmount(0), null);
  assert.equal(parseAmount("gratis"), null);
});

test("reconoce pagos hechos e intención de pago en el texto", () => {
  assert.equal(detectPaymentText("Pagado, a qué hora lo entregan.")?.kind, "DONE");
  assert.equal(detectPaymentText("El les yapeó")?.kind, "DONE");
  assert.equal(detectPaymentText("ya te yapeé 45 soles")?.kind, "DONE");
  assert.equal(detectPaymentText("ya te yapeé 45 soles")?.amount, 45);
  assert.equal(detectPaymentText("Ahí va la captura")?.kind, "DONE");
  assert.equal(detectPaymentText("listo el plin")?.method, "PLIN");
  const intent = detectPaymentText("Te yapeo 14.50 y el saldo cuando llegan ok?");
  assert.equal(intent?.kind, "INTENT");
  assert.equal(intent?.amount, 14.5);
  assert.equal(detectPaymentText("Le yapeo 49 verdad?")?.amount, 49);
  assert.equal(detectPaymentText("¿A qué número te paso el yape?")?.kind, "INTENT");
  assert.equal(detectPaymentText("Se puede pagar con yape")?.kind, "INTENT");
  assert.equal(detectPaymentText("ya te pago")?.kind, "INTENT");
  assert.equal(detectPaymentText("Yo no tengo yape ni plin etc"), null);
  assert.equal(detectPaymentText("Hola, cuánto cuesta el de chocolate?"), null);
  assert.equal(detectPaymentText(null), null);
});

test("extrae montos del texto y marca operaciones duplicadas", () => {
  assert.equal(amountFromText("son S/ 32.50 en total"), 32.5);
  assert.equal(amountFromText("te mando 60 soles"), 60);
  assert.equal(amountFromText("hola"), null);
  const dup = duplicateCodes([{ operationCode: "111" }, { operationCode: "222" }, { operationCode: "111" }, { operationCode: null }]);
  assert.deepEqual([...dup], ["111"]);
});
