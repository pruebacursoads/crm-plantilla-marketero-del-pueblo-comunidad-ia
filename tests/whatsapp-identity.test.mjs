import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/whatsapp-identity.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const module = { exports: {} };
new Function("module", "exports", outputText)(module, module.exports);
const { hasIdentity, identityChange, inboundIdentity, isBsuid, recipientIdentity, ycloudRecipient } = module.exports;

test("acepta un mensaje entrante solo con BSUID (cliente con nombre de usuario, sin número)", () => {
  const identity = inboundIdentity({ id: "m1", fromUserId: "US.13491208655302741918", fromParentUserId: "US.ENT.11815799212886844830", customerProfile: { name: "Joe", username: "@JoeJoe" } });
  assert.deepEqual(identity, { phone: null, userId: "US.13491208655302741918", parentUserId: "US.ENT.11815799212886844830", username: "JoeJoe" });
  assert.equal(hasIdentity(identity), true);
});

test("un mensaje con teléfono sigue funcionando igual y guarda también el BSUID", () => {
  const identity = inboundIdentity({ from: "+51987654321", fromUserId: "PE.123456789" });
  assert.equal(identity.phone, "51987654321");
  assert.equal(identity.userId, "PE.123456789");
  assert.equal(inboundIdentity({ from: "+51987654321" }).userId, null);
});

test("sin teléfono ni BSUID no hay a quién responder", () => {
  assert.equal(hasIdentity(inboundIdentity({ id: "m2" })), false);
  assert.equal(hasIdentity(inboundIdentity(undefined)), false);
});

test("los mensajes salientes leen recipientUserId y su alias antiguo toUserId", () => {
  assert.equal(recipientIdentity({ recipientUserId: "US.1" }).userId, "US.1");
  assert.equal(recipientIdentity({ toUserId: "US.2" }).userId, "US.2");
  assert.equal(recipientIdentity({ to: "+51911111111" }).phone, "51911111111");
});

test("responde por teléfono con `to` y por BSUID con `recipient`, nunca los dos", () => {
  assert.deepEqual(ycloudRecipient("51987654321"), { to: "+51987654321" });
  assert.deepEqual(ycloudRecipient("+51987654321"), { to: "+51987654321" });
  assert.deepEqual(ycloudRecipient("US.13491208655302741918"), { recipient: "US.13491208655302741918" });
  assert.deepEqual(ycloudRecipient("US.ENT.11815799212886844830"), { recipient: "US.ENT.11815799212886844830" });
  assert.throws(() => ycloudRecipient(""));
});

test("distingue un BSUID de un teléfono", () => {
  assert.equal(isBsuid("US.13491208655302741918"), true);
  assert.equal(isBsuid("51987654321"), false);
  assert.equal(isBsuid("+51 987 654 321"), false);
});

test("lee los avisos de cambio de número y de BSUID", () => {
  assert.deepEqual(identityChange({ type: "system", system: { type: "user_changed_number", wa_id: "16315552222", user_id: "US.new", previous_user_id: "US.old" } }),
    { type: "user_changed_number", previousUserId: "US.old", userId: "US.new", parentUserId: null, phone: "16315552222" });
  assert.equal(identityChange({ type: "system", system: { type: "user_changed_user_id", user_id: "US.new", previous_user_id: "US.old" } }).phone, null);
  assert.equal(identityChange({ type: "text", text: { body: "hola" } }), null);
  assert.equal(identityChange({ type: "system", system: { type: "customer_identity_changed" } }), null);
});
