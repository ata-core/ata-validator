'use strict';
// coerceTypes and removeAdditional: what each converts or deletes, and that
// every engine and every written module leaves the same document and gives the
// same answer. The pass used to stop at `properties` and `items`: a value
// behind a `$ref`, in an `allOf`, under a list of types or in an `anyOf` was
// checked as it came, `null` was never converted, coerceTypes: 'array' wrapped
// top-level properties only, and removeAdditional: 'all' and 'failing' were
// read as `true` without a word.
// The `web` path is the root import of a browser bundle with coerceTypes and
// removeAdditional registered from their public entries. That entry leaves
// both to the page, and alone it refuses each option by name.
const assert = require('assert');
const { Validator } = require('..');
const build = require('../build');
const compat = require('../compat');

const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, () => { throw new Error('a module must import nothing'); }); return m.exports; };
const obj = (properties, more) => ({ type: 'object', properties, ...more });
const v = (type, more) => obj({ v: { type, ...more } });

function paths(ir, FullValidator, web) {
  const run = (check, d) => { const r = check(d); return [r === true || r.valid === true, JSON.stringify(d)]; };
  return {
    'generated': (s, o) => { const x = new Validator(s, o); return (d) => run((y) => x.validate(y), d); },
    'generated verdict': (s, o) => { const x = new Validator(s, o); return (d) => run((y) => x.isValidObject(y), d); },
    'interpreter': (s, o) => { const x = new Validator(s, { ...o, engine: 'interpreter' }); return (d) => run((y) => x.validate(y), d); },
    'ir closures': (s, o) => { const x = ir.compileClosures(s, o); return (d) => run((y) => x.validate(y), d); },
    'web': (s, o) => { const x = new web(s, o); return (d) => run((y) => x.validate(y), d); },
    'module': (s, o) => { const src = build.toStandaloneModule(new Validator(s, o), { format: 'cjs' }); if (src === null) throw new Error('could not be compiled'); const x = load(src); return (d) => run((y) => x.validate(y), d); },
    'bundle': (s, o) => { const x = load(build.bundleStandalone([s], { format: 'cjs', ...o })); const f = (x.default || x)[0]; if (!f) throw new Error('could not be compiled'); return (d) => run((y) => (f.validate || f)(y), d); },
  };
}

(async () => {
  const ir = await import('../lib/ir/index.mjs').catch(() => import('ata-validator/ir'));
  const { Validator: Web } = await import('../lib/core/table/whole.mjs');
  for (const [o, n] of [[{ coerceTypes: true }, 'coerceTypes'], [{ coerceTypes: 'array' }, 'coerceTypes'], [{ removeAdditional: true }, 'removeAdditional'], [{ removeAdditional: 'all' }, 'removeAdditional'], [{ removeAdditional: 'failing' }, 'removeAdditional']]) {
    const d = { v: '1', x: 1 };
    assert.throws(() => new Web(obj({ v: { type: 'number' } }, { additionalProperties: false }), o).validate(d), (e) => e.message === `ata2: option ${n} needs 'ata-validator/features/${n}'`, 'the root import alone, ' + JSON.stringify(o));
    assert.deepStrictEqual(d, { v: '1', x: 1 }, 'a refused option leaves the document as it came');
  }
  const { coerceTypes } = await import('ata-validator/features/coerceTypes');
  const { removeAdditional } = await import('ata-validator/features/removeAdditional');
  Web.use(coerceTypes, removeAdditional);
  const P = paths(ir, null, Web);
  let cases = 0;
  const same = (schema, opts, doc, want) => {
    const text = JSON.stringify(schema);
    const got = {};
    for (const [name, make] of Object.entries(P)) {
      got[name] = make(JSON.parse(text), { ...opts })(structuredClone(doc));
      if (want) assert.deepStrictEqual(got[name], [want[0], JSON.stringify(want[1])], `${name}: ${text} ${JSON.stringify(opts)} ${JSON.stringify(doc)}`);
      assert.deepStrictEqual(got[name], got.generated, `${name} differs from generated: ${text} ${JSON.stringify(opts)} ${JSON.stringify(doc)}`);
      cases++;
    }
    return got.generated;
  };
  const C = { coerceTypes: true }, A = { coerceTypes: 'array' };

  // The values one type takes.
  same(v('integer'), C, { v: '42' }, [true, { v: 42 }]);
  same(v('integer'), C, { v: '4.5' }, [false, { v: '4.5' }]);
  same(v('integer'), C, { v: '' }, [false, { v: '' }]);
  same(v('integer'), C, { v: null }, [true, { v: 0 }]);
  same(v('number'), C, { v: 'Infinity' }, [false, { v: 'Infinity' }]);
  same(v('boolean'), C, { v: 1 }, [true, { v: true }]);
  same(v('boolean'), C, { v: '0' }, [true, { v: false }]);
  same(v('boolean'), C, { v: 2 }, [false, { v: 2 }]);
  same(v('string'), C, { v: null }, [true, { v: '' }]);
  same(v('null'), C, { v: '' }, [true, { v: null }]);
  same(v(['integer', 'null']), C, { v: '5' }, [true, { v: 5 }]);
  same(v(['integer', 'null']), C, { v: null }, [true, { v: null }]);
  same(v('string', { nullable: true }), C, { v: null }, [true, { v: null }]);
  same(v('string'), C, { v: {} }, [false, { v: {} }]);
  // Where the pass goes.
  const D = { definitions: { x: v('integer') } };
  same(obj({ o: { $ref: '#/definitions/x' } }, D), C, { o: { v: '1' } }, [true, { o: { v: 1 } }]);
  same({ allOf: [v('integer'), { $ref: '#/definitions/x' }], ...D }, C, { v: '1' }, [true, { v: 1 }]);
  same(obj({ v: { allOf: [{ type: 'integer' }, { minimum: 2 }] } }), C, { v: '3' }, [true, { v: 3 }]);
  same(obj({ t: { type: 'array', prefixItems: [{ type: 'integer' }], items: { type: 'boolean' } } }), C, { t: ['1', 'true'] }, [true, { t: [1, true] }]);
  same(obj({ a: { type: 'string' } }, { additionalProperties: { type: 'integer' } }), C, { a: 1, b: '2' }, [true, { a: '1', b: 2 }]);
  same(obj({}, { patternProperties: { '^n': { type: 'integer' } }, additionalProperties: { type: 'boolean' } }), C, { n1: '2', x: 'true' }, [true, { n1: 2, x: true }]);
  same(obj({}, { dependentSchemas: { a: v('integer') } }), C, { a: 1, v: '2' }, [true, { a: 1, v: 2 }]);
  same(obj({}, { dependentSchemas: { a: v('integer') } }), C, { v: '2' }, [true, { v: '2' }]);
  // A recursive reference, which the generated pass hands to the closures.
  const tree = { ...obj({ n: { type: 'integer' }, kids: { type: 'array', items: { $ref: '#' } } }), required: ['n'] };
  same(tree, C, { n: '1', kids: [{ n: '2', kids: [{ n: '3' }] }] }, [true, { n: 1, kids: [{ n: 2, kids: [{ n: 3 }] }] }]);
  same({ ...tree, properties: { ...tree.properties, d: { default: 4 } } }, { ...C, useDefaults: true }, { n: '1' }, [true, { n: 1, d: 4 }]);
  // anyOf and oneOf: only where the value leaves one branch.
  for (const k of ['anyOf', 'oneOf']) {
    same(obj({ v: { [k]: [{ type: 'integer' }, { type: 'null' }] } }), C, { v: '5' }, [true, { v: 5 }]);
    same(obj({ v: { [k]: [{ type: 'string' }, { type: 'null' }] } }), C, { v: null }, [true, { v: null }]);
    same(obj({ v: { [k]: [{ $ref: '#/definitions/x' }, { type: 'null' }] } }, D), C, { v: { v: '5' } }, [true, { v: { v: 5 } }]);
    const shape = (kind, type) => obj({ kind: { const: kind }, v: { type } }, { required: ['kind'] });
    same({ [k]: [shape('a', 'integer'), shape('b', 'boolean')] }, C, { kind: 'b', v: 'true' }, [true, { kind: 'b', v: true }]);
    same({ [k]: [shape('a', 'integer'), shape('b', 'boolean')] }, C, { kind: 'c', v: 'true' }, [false, { kind: 'c', v: 'true' }]);
  }
  // Accepted as it stands by the first branch: a pass that ran both rejected it.
  same({ anyOf: [obj({ v: { type: 'string' } }), obj({ v: { type: 'integer' } }, { required: ['a'] })] }, C, { v: '42' }, [true, { v: '42' }]);
  // A tag a default fills later rules nothing out.
  same({ properties: { k: { default: 'a' } }, anyOf: [obj({ k: { const: 'a' }, v: { type: 'string' } }, { required: ['k'] }), obj({ k: { const: 'b' }, v: { type: 'integer' } }, { required: ['k'] })] }, { ...C, useDefaults: true }, { v: '5' }, [true, { v: '5', k: 'a' }]);
  // Not followed: which of them applies is known only from the check.
  same({ if: { required: ['a'] }, then: v('integer') }, C, { a: 1, v: '1' }, [false, { a: 1, v: '1' }]);
  same({ not: v('integer') }, C, { v: '1' }, [true, { v: '1' }]);
  // 'array'
  same(obj({ o: obj({ t: { type: 'array', items: { type: 'integer' } } }) }), A, { o: { t: '3' } }, [true, { o: { t: [3] } }]);
  same(v('integer'), A, { v: ['5'] }, [true, { v: 5 }]);
  same(v('integer'), A, { v: ['5', '6'] }, [false, { v: ['5', '6'] }]);
  same(v('integer'), C, { v: ['5'] }, [false, { v: ['5'] }]);
  same(v(['string', 'null']), A, { v: ['x'] }, [true, { v: 'x' }]);
  // Names on Object.prototype, and a key that would replace the prototype.
  same(obj({ constructor: { type: 'array' }, v: { type: 'integer' } }), A, { v: '1' }, [true, { v: 1 }]);
  same(JSON.parse('{"properties":{"__proto__":{"type":"integer"}},"additionalProperties":{"type":"integer"}}'), C, JSON.parse('{"__proto__":"1","a":"2"}'), [false, JSON.parse('{"__proto__":"1","a":2}')]);

  // removeAdditional: 'all'.
  const R = { removeAdditional: 'all' };
  same(v('integer'), R, { v: 1, x: 1 }, [true, { v: 1 }]);
  same(obj({ o: v('integer') }), R, { o: { v: 1, x: 1 }, y: 1 }, [true, { o: { v: 1 } }]);
  same(obj({ a: { type: 'integer' } }, { additionalProperties: { type: 'number' } }), R, { a: 1, b: 2 }, [true, { a: 1 }]);
  same({ type: 'object', required: ['a'] }, R, { a: 1 }, [true, { a: 1 }]);
  same(v('integer'), { removeAdditional: true }, { v: 1, x: 1 }, [true, { v: 1, x: 1 }]);

  // 'failing': the keys whose value additionalProperties rejects.
  const F = { removeAdditional: 'failing' };
  const num = obj({ a: { type: 'string' } }, { additionalProperties: { type: 'integer', minimum: 1 } });
  same(num, F, { a: 'x', b: 1, c: 0, d: 'x' }, [true, { a: 'x', b: 1 }]);
  same(num, F, { a: 1, b: 1 }, [false, { a: 1, b: 1 }]);
  same(v('integer', {}), F, { v: 1, x: 1 }, [true, { v: 1, x: 1 }]);
  same(obj({ v: {} }, { additionalProperties: false }), F, { v: 1, x: 1 }, [true, { v: 1 }]);
  same(obj({ l: { type: 'array', items: num } }), F, { l: [{ b: 0 }, { b: 2 }] }, [true, { l: [{}, { b: 2 }] }]);
  same({ ...num, patternProperties: { '^x-': {} } }, F, { 'x-a': 's', b: 's' }, [true, { 'x-a': 's' }]);
  // What coercion or a default makes valid stays, and what is inside a value
  // is removed before the value is asked about.
  same(num, { ...F, ...C }, { b: '5', c: 'x' }, [true, { b: 5 }]);
  same(obj({}, { additionalProperties: obj({ k: { type: 'integer', default: 1 } }, { required: ['k'] }) }), { ...F, useDefaults: true }, { a: {}, b: { k: 'x' } }, [true, { a: { k: 1 } }]);
  same(obj({}, { additionalProperties: obj({ k: {} }, { additionalProperties: false }) }), F, { a: { k: 1, z: 1 }, b: 1 }, [true, { a: { k: 1 } }]);
  // Behind references: a definition, a pointer into the root, the root.
  same({ $defs: { n: { type: 'integer' } }, type: 'object', additionalProperties: { $ref: '#/$defs/n' } }, F, { a: 1, b: 'x' }, [true, { a: 1 }]);
  same(obj({ a: { type: 'integer' } }, { additionalProperties: { $ref: '#/properties/a' } }), F, { b: 1, c: 'x' }, [true, { b: 1 }]);
  same({ type: 'object', properties: { v: { type: 'integer' } }, required: ['v'], additionalProperties: { $ref: '#' } }, F, { v: 1, o: { v: 2 }, p: { v: 'x' }, q: 3, r: { v: 1, s: { v: 'x' } } }, [true, { v: 1, o: { v: 2 }, r: { v: 1 } }]);
  same({ $schema: 'http://json-schema.org/draft-07/schema#', definitions: { t: { items: [{ type: 'integer' }], additionalItems: false } }, type: 'object', additionalProperties: { $ref: '#/definitions/t' } }, F, { a: [1], b: [1, 2], c: ['x'] }, [true, { a: [1] }]);
  {
    const other = { $id: 'https://e.test/o', $defs: { n: { type: 'integer' } }, type: 'object', additionalProperties: { $ref: '#/$defs/n' } };
    for (const engine of [undefined, 'interpreter']) {
      const x = new Validator({ type: 'object', properties: { o: { $ref: 'https://e.test/o' } }, additionalProperties: { $ref: 'https://e.test/o#/$defs/n' } }, { ...F, schemas: [other], ...(engine && { engine }) });
      const d = { o: { a: 1, b: 'x' }, c: 1, e: 'x' };
      assert.strictEqual(x.validate(d).valid, true); assert.deepStrictEqual(d, { o: { a: 1 }, c: 1 });
    }
    const x = new Validator({ type: 'object', additionalProperties: { type: 'string', format: 'even', odd: true } }, { ...F, formats: { even: (s) => s.length % 2 === 0 }, keywords: { odd: (value, data) => data !== 'no' } });
    const d = { a: 'ab', b: 'a', c: 'no' };
    x.validate(d); assert.deepStrictEqual(d, { a: 'ab' });
  }
  // One object in two places, and one registered document behind two names.
  {
    const open = { type: 'object', additionalProperties: { type: 'integer' } }, text = { type: 'object', additionalProperties: { type: 'string' } };
    const other = { $id: 'https://e.test/i', ...open }, ref = { $ref: 'https://e.test/i' };
    for (const [s, o] of [[{ p: open, q: open, r: text }, F], [{ p: ref, q: ref, r: text }, { ...F, schemas: [other] }]]) {
      const x = new Validator(obj(s), o), m = load(build.toStandaloneModule(x, { format: 'cjs' }));
      for (const check of [x, m]) {
        const d = { p: { a: 1, b: 'x' }, q: { a: 1, b: 'x' }, r: { a: 1, b: 'x' } };
        assert.strictEqual(check.validate(d).valid, true);
        assert.deepStrictEqual(d, { p: { a: 1 }, q: { a: 1 }, r: { b: 'x' } });
      }
    }
  }
  // A schema that names itself by its $id: a bundle does as the Validator does.
  {
    const self = { $id: 'https://e.test/n', type: 'object', properties: { v: { type: 'integer' }, next: { $ref: 'https://e.test/n' } }, additionalProperties: false };
    for (const o of [C, R, F, { ...C, ...R }, { removeAdditional: 'all' }]) for (const s of [self, { ...self, additionalProperties: { type: 'string' } }]) for (const write of ['bundleStandalone', 'bundleCompact']) {
      const a = { next: { v: '1', k: 3 } }, b = structuredClone(a);
      const valid = new Validator(s, o).validate(a).valid, x = load(build[write]([s], { format: 'cjs', ...o }));
      const f = (x.default || x)[0];
      assert.deepStrictEqual([(f.validate || f)(b).valid, b], [valid, a], `${write} ${JSON.stringify(o)}`);
    }
  }
  // removeAdditional in anyOf and oneOf: where the value leaves one branch (#170).
  {
    const X = { removeAdditional: true }, id = obj({ id: { type: 'integer' } }, { required: ['id'], additionalProperties: false });
    const text = { type: 'string' }, d = { v: { id: 1, extra: 'x' } }, gone = { v: { id: 1 } };
    for (const k of ['anyOf', 'oneOf']) {
      const at = (...l) => obj({ v: { [k]: l } });
      for (const o of [X, F, { ...X, ...A }]) {
        same(at(text, id), o, d, [true, gone]);
        same(at(id, text), o, { v: 'x' }, [true, { v: 'x' }]);
        same(obj({ v: { type: 'array', items: { [k]: [text, id] } } }), o, { v: ['a', { id: 1, extra: 'x' }] }, [true, { v: ['a', { id: 1 }] }]);
        same({ ...at({ $ref: '#/$defs/id' }, text), $defs: { id } }, o, d, [true, gone]);
        // Two branches take an object: which keys are additional is not known.
        same(at(id, obj({ name: text }, { required: ['name'], additionalProperties: false })), o, d, [false, d]);
        // A property with a fixed value tells them apart.
        const tagged = (t, more) => obj({ t: { const: t }, ...more }, { required: ['t'], additionalProperties: false });
        same(at(tagged('a', { n: text }), tagged('b', { m: text })), o, { v: { t: 'b', m: 'y', n: 'z' } }, [true, { v: { t: 'b', m: 'y' } }]);
        // An accepted value is not touched.
        same(at(id, obj({ id: {}, extra: text })), o, d, [k === 'anyOf' || k === 'oneOf', d]);
      }
    }
  }
  // The suite as the judge: a key goes exactly where a Validator of its own
  // rejects the value.
  let judged = 0;
  for (const dialect of ['draft2020-12', 'draft2019-09', 'draft7', 'draft4']) {
    for (const { cases: groups } of require('./suite-loader').files(dialect)) {
      for (const g of groups) {
        if (typeof g.schema !== 'object' || /"\$(?:id|anchor|dynamic\w+|recursive\w+|ref)"|"id"/.test(JSON.stringify(g.schema))) continue;
        const { $schema, ...sub } = g.schema;
        const alone = new Validator(g.schema), all = {}, kept = {};
        g.tests.forEach((t, i) => { all['k' + i] = t.data; if (alone.validate(t.data).valid) kept['k' + i] = t.data; });
        for (const engine of [undefined, 'interpreter']) {
          const d = structuredClone(all);
          assert.strictEqual(new Validator({ $schema, type: 'object', additionalProperties: sub }, { ...F, ...(engine && { engine }) }).validate(d).valid, true, JSON.stringify(g.schema));
          // A closed object inside a value loses its keys, and then holds.
          if (!/"additionalProperties"/.test(JSON.stringify(sub))) assert.deepStrictEqual(d, kept, JSON.stringify(g.schema));
          judged++;
        }
      }
    }
  }
  assert.ok(judged > 1000, `${judged} suite schemas under 'failing'`);
  { const d = { a: 'x', b: 0 }; assert.strictEqual(new compat({ removeAdditional: 'failing' }).compile(num)(d), true); assert.deepStrictEqual(d, { a: 'x' }); }
  { const d = { v: 1, x: 1 }; assert.strictEqual(new compat({ removeAdditional: 'all' }).compile(v('integer'))(d), true); assert.deepStrictEqual(d, { v: 1 }); }

  // Random schemas and documents: every path agrees, and no document accepted
  // without coerceTypes is changed or rejected with it.
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const pick = (l) => l[rnd(l.length)];
  const T = ['string', 'integer', 'number', 'boolean', 'null', 'array', 'object'];
  const schemaOf = (n) => {
    if (n <= 0 || rnd(3) === 0) return pick([() => ({ type: pick(T) }), () => ({ type: [pick(T), pick(T)].filter((t, i, l) => l.indexOf(t) === i) }), () => ({ $ref: '#/$defs/' + pick(['r', 's']) }), () => ({ const: pick(['a', 1, null]) }), () => ({ type: 'string', minLength: 1 }), () => true])();
    const sub = () => schemaOf(n - 1);
    const out = pick([
      () => ({ type: 'object', properties: { a: sub(), b: sub() }, ...(rnd(2) ? { required: ['a'] } : {}) }),
      () => ({ properties: { a: sub() }, additionalProperties: rnd(3) ? sub() : false }),
      () => ({ type: 'array', items: sub() }), () => ({ prefixItems: [sub()], items: sub() }),
      () => ({ allOf: [sub(), sub()] }), () => ({ anyOf: [sub(), sub()] }), () => ({ oneOf: [sub(), sub(), sub()] }),
      () => ({ anyOf: [{ properties: { a: { const: 'a' }, b: sub() } }, { properties: { a: { enum: [1, 'b'] }, b: sub() } }] }),
      () => ({ patternProperties: { '^a': sub() }, additionalProperties: sub() }), () => ({ dependentSchemas: { a: sub() } }),
    ])();
    return out;
  };
  const docOf = (n) => n <= 0 || rnd(2) === 0 ? pick(['1', '', 'x', 'a', 'b', 'true', 'false', '0', 0, 1, 2.5, true, false, null]) : rnd(3) === 0 ? Array.from({ length: rnd(3) }, () => docOf(n - 1)) : Object.fromEntries(['a', 'b', 'c'].filter(() => rnd(3) > 0).map((k) => [k, docOf(n - 1)]));
  let converted = 0, kept = 0;
  for (let i = 0; i < 1500; i++) {
    // One object under two names, sometimes: a written module holds its text twice.
    const one = schemaOf(2);
    const schema = { properties: { a: one, b: rnd(3) ? schemaOf(1) : one }, ...(rnd(2) && { additionalProperties: schemaOf(1) }), $defs: { r: { type: 'object', properties: { a: schemaOf(1), b: { $ref: '#/$defs/r' } } }, s: schemaOf(1) } };
    for (const opts of [C, A, F, { ...F, ...C }, R, { removeAdditional: true }]) {
      const made = {};
      for (const [name, make] of Object.entries(P)) {
        try { made[name] = make(structuredClone(schema), { ...opts }); } catch (e) { if (!/^ir: |cannot be compiled|could not be compiled|no validator could be generated|no hybrid|declin/.test(e.message)) throw e; }
      }
      const plain = new Validator(schema);
      for (let j = 0; j < 4; j++) {
        const doc = { a: docOf(3), b: docOf(2), ...(rnd(2) && { c: docOf(1) }) };
        const was = plain.validate(structuredClone(doc)).valid;
        const want = made.generated(structuredClone(doc));
        for (const [name, f] of Object.entries(made)) { assert.deepStrictEqual(f(structuredClone(doc)), want, `${name}: ${JSON.stringify(schema)} ${JSON.stringify(opts)} ${JSON.stringify(doc)}`); cases++; }
        if (was && opts !== R) { kept++; assert.deepStrictEqual(want, [true, JSON.stringify(doc)], `accepted without ${JSON.stringify(opts)}: ${JSON.stringify(schema)} ${JSON.stringify(doc)}`); } else if (want[0] && !was) converted++;
      }
    }
  }
  assert.ok(converted > 100 && kept > 100, `${converted} converted, ${kept} kept`);
  console.log(`ok: coerceTypes and removeAdditional reach the same places on every path (${cases} cases, ${converted} random documents accepted once changed, ${kept} accepted ones untouched)`);
})().catch((e) => { console.error(e); process.exit(1); });
