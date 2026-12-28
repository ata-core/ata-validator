'use strict';
const { buildTier0Plan } = require("../lib/tier0");

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (e) { console.log(`  FAIL  ${name}: ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }

console.log("\ntier 0 plan emitter tests\n");

test("plan: constraint tuple shape for object", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { id: { type: "integer" }, name: { type: "string" } },
    required: ["id"],
  });
  assert(plan.knownKeys !== null);
  assert(plan.constraints.length === 2);
  assert(plan.requiredMask === 0b01, `expected 0b01, got ${plan.requiredMask.toString(2)}`);
  assert(plan.additionalAllowed === true, "additionalProperties default is true");
  assert(plan.constraints[0].key === "id");
  assert(plan.constraints[1].key === "name");
});

test("plan: additionalProperties false propagates", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { id: { type: "integer" } },
    additionalProperties: false,
  });
  assert(plan.additionalAllowed === false);
});

test("plan: no required -> requiredMask 0", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { a: { type: "string" }, b: { type: "string" } },
  });
  assert(plan.requiredMask === 0);
});

test("plan: all required", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { a: { type: "string" }, b: { type: "string" }, c: { type: "string" } },
    required: ["a", "b", "c"],
  });
  assert(plan.requiredMask === 0b111);
});

test("plan: enum builds Set", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { role: { type: "string", enum: ["admin", "user"] } },
  });
  const c = plan.constraints[0];
  assert(c.enumSet !== null);
  assert(c.enumSet.has("admin"));
  assert(c.enumSet.has("user"));
  assert(!c.enumSet.has("guest"));
});

test("plan: minimum/maximum numeric fields", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { age: { type: "integer", minimum: 0, maximum: 150 } },
  });
  const c = plan.constraints[0];
  assert(c.min === 0);
  assert(c.max === 150);
  // numFlags: F_MIN (1) | F_MAX (2) = 3; exclMin/exclMax/mult bits not set
  assert(c.numFlags === 3, `numFlags=${c.numFlags} expected 3`);
});

test("plan: const value", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { kind: { type: "string", const: "X" } },
  });
  const c = plan.constraints[0];
  assert(c.constVal !== undefined);
  assert(c.constVal === "X");
});

test("plan: top-level primitive has no names", () => {
  const plan = buildTier0Plan({ type: "string", minLength: 1 });
  assert(plan.knownKeys === null);
  assert(plan.constraints.length === 1);
  assert(plan.constraints[0].minLen === 1);
});

test("plan: knownKeys set populated", () => {
  const plan = buildTier0Plan({
    type: "object",
    properties: { a: { type: "string" }, b: { type: "integer" } },
  });
  assert(plan.knownKeys instanceof Map);
  assert(plan.knownKeys.has("a"));
  assert(plan.knownKeys.has("b"));
  assert(plan.knownKeys.size === 2);
});

const { tier0Verdict } = require("../lib/tier0");
const tier0Validate = (plan, data) => tier0Verdict(plan)(data);
const build = buildTier0Plan;

console.log("\ntier 0 validator tests\n");

test("validate: accepts valid object", () => {
  const plan = build({ type: "object", properties: { id: { type: "integer" }, name: { type: "string" } }, required: ["id"] });
  assert(tier0Validate(plan, { id: 1, name: "a" }) === true);
});

test("validate: rejects missing required", () => {
  const plan = build({ type: "object", properties: { id: { type: "integer" } }, required: ["id"] });
  assert(tier0Validate(plan, {}) === false);
});

test("validate: rejects wrong type", () => {
  const plan = build({ type: "object", properties: { id: { type: "integer" } }, required: ["id"] });
  assert(tier0Validate(plan, { id: "x" }) === false);
});

test("validate: rejects non-object", () => {
  const plan = build({ type: "object", properties: { id: { type: "integer" } } });
  assert(tier0Validate(plan, null) === false);
  assert(tier0Validate(plan, []) === false);
  assert(tier0Validate(plan, "x") === false);
  assert(tier0Validate(plan, 42) === false);
});

test("validate: enforces enum", () => {
  const plan = build({ type: "object", properties: { role: { type: "string", enum: ["a", "b"] } } });
  assert(tier0Validate(plan, { role: "a" }) === true);
  assert(tier0Validate(plan, { role: "c" }) === false);
});

test("validate: optional property absent is ok", () => {
  const plan = build({ type: "object", properties: { active: { type: "boolean" } } });
  assert(tier0Validate(plan, {}) === true);
});

test("validate: enforces min/max integer", () => {
  const plan = build({ type: "object", properties: { age: { type: "integer", minimum: 0, maximum: 150 } } });
  assert(tier0Validate(plan, { age: 0 }) === true);
  assert(tier0Validate(plan, { age: 150 }) === true);
  assert(tier0Validate(plan, { age: -1 }) === false);
  assert(tier0Validate(plan, { age: 151 }) === false);
  assert(tier0Validate(plan, { age: 30.5 }) === false);
});

test("validate: enforces min/max number", () => {
  const plan = build({ type: "object", properties: { score: { type: "number", minimum: 0, maximum: 100 } } });
  assert(tier0Validate(plan, { score: 0 }) === true);
  assert(tier0Validate(plan, { score: 99.5 }) === true);
  assert(tier0Validate(plan, { score: -0.1 }) === false);
});

test("validate: enforces string length", () => {
  const plan = build({ type: "object", properties: { s: { type: "string", minLength: 2, maxLength: 5 } } });
  assert(tier0Validate(plan, { s: "ab" }) === true);
  assert(tier0Validate(plan, { s: "abcde" }) === true);
  assert(tier0Validate(plan, { s: "a" }) === false);
  assert(tier0Validate(plan, { s: "abcdef" }) === false);
});

test("validate: additionalProperties false rejects extras", () => {
  const plan = build({ type: "object", properties: { id: { type: "integer" } }, additionalProperties: false });
  assert(tier0Validate(plan, { id: 1 }) === true);
  assert(tier0Validate(plan, { id: 1, extra: "x" }) === false);
});

test("validate: additionalProperties default true accepts extras", () => {
  const plan = build({ type: "object", properties: { id: { type: "integer" } } });
  assert(tier0Validate(plan, { id: 1, extra: "x" }) === true);
});

test("validate: top-level primitive string", () => {
  const plan = build({ type: "string", minLength: 1 });
  assert(tier0Validate(plan, "a") === true);
  assert(tier0Validate(plan, "") === false);
  assert(tier0Validate(plan, 1) === false);
  assert(tier0Validate(plan, null) === false);
});

test("validate: top-level primitive integer with range", () => {
  const plan = build({ type: "integer", minimum: 0, maximum: 10 });
  assert(tier0Validate(plan, 5) === true);
  assert(tier0Validate(plan, -1) === false);
  assert(tier0Validate(plan, 11) === false);
});

test("validate: const enforcement", () => {
  const plan = build({ type: "object", properties: { kind: { type: "string", const: "fixed" } } });
  assert(tier0Validate(plan, { kind: "fixed" }) === true);
  assert(tier0Validate(plan, { kind: "other" }) === false);
});

test("validate: exclusiveMinimum", () => {
  const plan = build({ type: "object", properties: { n: { type: "number", exclusiveMinimum: 0 } } });
  assert(tier0Validate(plan, { n: 0.1 }) === true);
  assert(tier0Validate(plan, { n: 0 }) === false);
  assert(tier0Validate(plan, { n: -1 }) === false);
});

test("validate: boolean type", () => {
  const plan = build({ type: "object", properties: { b: { type: "boolean" } } });
  assert(tier0Validate(plan, { b: true }) === true);
  assert(tier0Validate(plan, { b: false }) === true);
  assert(tier0Validate(plan, { b: 0 }) === false);
  assert(tier0Validate(plan, { b: "true" }) === false);
});

// A node of enum or const alone, no type, is tier 0 when every value is a
// primitive: the values decide, as the full engines decide it. One such field
// (`{ enum: ['TR', 'DE'] }`, `{ const: true }`) kept the whole object off tier 0.
test("untyped enum and const: tier 0, answered as the interpreted engine", () => {
  const { classify } = require("../lib/shape-classifier");
  const { Validator } = require("../index.js");
  const s = { type: "object", properties: { country: { enum: ["TR", "DE", 0, null, true] }, terms: { const: true }, n: { type: "integer" } }, required: ["terms"], additionalProperties: false };
  assert(classify(s).tier === 0, "untyped primitive enum and const should be tier 0");
  assert(classify({ enum: ["a", 1] }).tier === 0, "a root enum alone should be tier 0");
  assert(classify({ type: "object", properties: { a: { enum: [{ k: 1 }, "x"] } } }).tier !== 0, "an enum with an object value stays off tier 0");
  assert(classify({ type: "object", properties: { a: { enum: ["x"], minLength: 1 } } }).tier !== 0, "a type-bound keyword without a type stays off tier 0");
  assert(classify({ type: "object", properties: { a: { const: { k: 1 } } } }).tier !== 0, "an object const stays off tier 0");
  const fast = new Validator(s), slow = new Validator(s, { engine: "interpreter" });
  const docs = [{ terms: true, country: "TR" }, { terms: true, country: "FR" }, { terms: true, country: 0 }, { terms: true, country: -0 }, { terms: true, country: null }, { terms: true, country: true }, { terms: true, country: "0" }, { terms: true, country: NaN }, { terms: true, country: {} }, { terms: true, country: [] }, { terms: false }, { terms: 1 }, { terms: "true" }, {}, { terms: true, n: 1.5 }, { terms: true, x: 1 }, [], null, "x"];
  for (const d of docs) {
    assert(fast.isValidObject(d) === slow.validate(d).valid, `isValidObject on ${JSON.stringify(d)} disagrees with the interpreted engine`);
    assert(fast.isValidObject(d) === fast.validate(d).valid, `isValidObject and validate() disagree on ${JSON.stringify(d)}`);
  }
  const root = new Validator({ enum: ["a", 1, null, true] }), rootSlow = new Validator({ enum: ["a", 1, null, true] }, { engine: "interpreter" });
  for (const d of ["a", 1, null, true, false, "b", 2, {}, [], -0, NaN, undefined]) assert(root.isValidObject(d) === rootSlow.validate(d).valid, `root enum on ${String(d)}`);
});

// Whose a format value is. ata's own format functions are handed the value
// and the question is asked where it decides the answer; a caller's function
// is asked nothing about a value the object does not own.
test("format values put on Object.prototype: absent, as in the interpreted engine", () => {
  const { Validator } = require("..");
  const names = ["e", "u"];
  const optional = { type: "object", properties: { e: { type: "string", format: "email" }, u: { type: "string", format: "uuid" } } };
  const required = { ...optional, required: ["e"] };
  const seen = [];
  const formats = { mine: (s) => { seen.push(s); return s === "ok"; } };
  const callers = { type: "object", properties: { e: { type: "string", format: "mine" } } };
  const cases = [
    ["a failing inherited value is absent", optional, undefined, "not an email", {}, true],
    ["a passing inherited value is taken or absent, valid either way", optional, undefined, "a@b.co", {}, true],
    ["a required name is not satisfied by a passing inherited value", required, undefined, "a@b.co", {}, false],
    ["a required name is not satisfied by a failing inherited value", required, undefined, "not an email", {}, false],
    ["an own failing value is refused", optional, undefined, "a@b.co", { e: "not an email" }, false],
    ["an own passing value beside an inherited one", required, undefined, "not an email", { e: "a@b.co" }, true],
    ["a caller's format, failing inherited value", callers, formats, "no", {}, true],
    ["a caller's format, own failing value", callers, formats, "ok", { e: "no" }, false],
  ];
  for (const [label, schema, userFormats, inherited, doc, want] of cases) {
    const verdict = tier0Verdict(buildTier0Plan(schema, userFormats));
    const slow = new Validator(schema, { engine: "interpreter", formats: userFormats });
    seen.length = 0;
    Object.defineProperty(Object.prototype, "e", { value: inherited, configurable: true, writable: true, enumerable: false });
    let got, ref;
    try { got = verdict(doc); ref = slow.isValidObject(doc); } finally { delete Object.prototype.e; }
    assert(got === want, `${label}: got ${got}`);
    assert(ref === want, `${label}: the interpreted engine answers ${ref}`);
    if (userFormats) assert(!seen.includes(inherited) || Object.hasOwn(doc, "e") && doc.e === inherited, `${label}: the caller's function was handed an inherited value`);
  }
  assert(names.every((n) => !(n in Object.prototype)));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
