'use strict'

// Bookkeeping about the schema node being emitted must not live on the compile
// context, because the context outlives the node.
//
// The generators coordinate within one node with a few flags: "this node's
// patternProperties already emitted the propertyNames check", "this node already
// emitted its key count early". Those flags were set on `ctx`, which is shared by
// the whole compile and never reset, so a node that set one made the NEXT node
// skip work it had to do:
//
//   properties: {
//     a: { patternProperties: {'^x': ...}, propertyNames: {pattern: '^x'} },
//     b: { propertyNames: {pattern: '^y'} },
//   }
//
//   validate({ b: { zzz: 1 } })   // true, and the interpreted engine says false
//
// `a` is compiled first and sets the flag; `b` then reads it and emits no
// propertyNames check at all. That is a silent accept, which is the failure mode
// this project treats as the worst one, and it was reachable on the verdict and
// combined generators.
//
// This is the same class as the deferred-additionalProperties bug fixed in
// 1.30.1: per-node state on a per-compile object. The flags are locals now, so
// the class is gone by construction rather than by a reset that a later edit
// could forget. These cases hold the behaviour.

const assert = require('node:assert')
const { Validator } = require('..')
const {
  compileToJSCodegen,
  compileToJSCodegenWithErrors,
  compileToJSCombined,
} = require('../lib/js-compiler.js')

const VALID_RESULT = { valid: true }

// Every generator that takes a shape must agree with the interpreted engine.
function bothEngines (schema, cases, label) {
  const cg = new Validator(schema)
  const interp = new Validator(schema, { engine: 'interpreter' })
  assert.strictEqual(cg.engine(), 'codegen', `${label}: must reach the code generator`)

  for (const [data, want, why] of cases) {
    assert.strictEqual(cg.validate(data).valid, want, `${label} codegen: ${why}: ${JSON.stringify(data)} should be ${want}`)
    assert.strictEqual(interp.validate(data).valid, want, `${label} interpreter: ${why}: ${JSON.stringify(data)} should be ${want}`)
  }

  const verdict = compileToJSCodegen(schema, null, null)
  const errors = compileToJSCodegenWithErrors(schema, null, null)
  const combined = compileToJSCombined(schema, VALID_RESULT, null, null)
  assert.ok(verdict, `${label}: the verdict generator must take this shape`)

  for (const [data, want, why] of cases) {
    assert.strictEqual(verdict(data), want, `${label} verdict generator: ${why}`)
    if (errors) assert.strictEqual(errors(data).valid, want, `${label} error generator: ${why}`)
    if (combined) {
      const r = combined(data)
      assert.strictEqual(r === VALID_RESULT ? true : r.valid, want, `${label} combined generator: ${why}`)
    }
  }
}

// --- propertyNames must not be skipped because a sibling handled its own ------
{
  const schema = {
    type: 'object',
    properties: {
      // compiled first, and it is the one that used to set the flag
      a: {
        type: 'object',
        patternProperties: { '^x': { type: 'number' } },
        propertyNames: { pattern: '^x' },
      },
      // compiled second, and its propertyNames check used to vanish
      b: { type: 'object', propertyNames: { pattern: '^y' } },
    },
  }

  bothEngines(schema, [
    [{ b: { yes: 1 } }, true, 'a key that matches'],
    [{ b: { zzz: 1 } }, false, 'a key that does not match'],
    [{ a: { x1: 1 } }, true, 'the sibling, clean'],
    [{ a: { q: 1 } }, false, 'the sibling, with a key that does not match'],
    [{ a: { x1: 1 }, b: { zzz: 1 } }, false, 'the sibling first, then the bad one'],
    [{}, true, 'neither present'],
  ], 'sibling propertyNames')
  console.log('ok: a sibling handling propertyNames does not disable the next one')
}

// --- and not because a child handled its own ---------------------------------
// The flag was also clobbered downward: a node's children are compiled between
// the point the flag is set and the point it is read.
{
  const schema = {
    type: 'object',
    propertyNames: { pattern: '^k' },
    properties: {
      kid: {
        type: 'object',
        patternProperties: { '^x': { type: 'number' } },
        propertyNames: { pattern: '^x' },
      },
    },
  }

  bothEngines(schema, [
    [{ kid: { x1: 1 } }, true, 'both levels match'],
    [{ kid: { q: 1 } }, false, 'the child key does not match'],
    [{ nope: 1 }, false, 'the parent key does not match'],
  ], 'nested propertyNames')
  console.log('ok: a child handling propertyNames does not disable its parent')
}

// --- the key-count shortcut is per node too ----------------------------------
// No witness was found for this one, which is why it is here: the flag is a local
// now, so a shape that would have reproduced it cannot.
{
  const schema = {
    type: 'object',
    properties: {
      a: { type: 'object', properties: { x: { type: 'number' } }, required: ['x'], additionalProperties: false },
      b: { type: 'object', properties: { y: { type: 'number' } }, required: ['y'], additionalProperties: false },
      c: { type: 'object', properties: { z: { type: 'number' } }, required: ['z'], additionalProperties: false },
    },
  }

  bothEngines(schema, [
    [{ a: { x: 1 }, b: { y: 1 }, c: { z: 1 } }, true, 'all clean'],
    [{ b: { y: 1, extra: 2 } }, false, 'an extra key on the second'],
    [{ c: { z: 1, extra: 2 } }, false, 'an extra key on the third'],
    [{ a: { x: 1 }, c: { z: 1, extra: 2 } }, false, 'a clean one first, then an extra key'],
    [{ b: {} }, false, 'a missing required key'],
    [{ b: { extra: 2 } }, false, 'an extra key standing in for the required one'],
  ], 'sibling key counts')
  console.log('ok: one node emitting its key count early does not disable the next')
}

// --- no per-node bookkeeping is left on the context --------------------------
// The mechanical guard: a compile must not leave node-scoped flags behind, since
// that is what made both of these reachable. Anything genuinely per-compile is
// listed as allowed.
{
  const ALLOWED = new Set([
    // Object.prototype could not be extended when the verdict compiled (opLacks).
    'opFrozen',
    // The verdict's last pass sizes a reference by its definition (refTargetSize).
    'refSized',
    // The verdict `ata build` writes checks cheap properties first (cheapFirst).
    'cheapFirst',
    // A program that stays in this process takes the constant helpers from one
    // compile per process (hoistOnce, LIVE_RT): whether it does, the names and
    // values bound so far, and the size of the text they stand for.
    'live', 'ln', 'lv', 'lc',
    // Closure name to caller format name, one map per program like closureVars (bindUserFormat).
    'formatNames',
    // Pattern text to the name of its table scanner, one per program like regExpMap (lib/pattern-scanners.js).
    'scanMap',
    // The error sites of one program and their keys in the reader's order (apOrd, assignOrdKeys).
    'ordSites',
    // A standalone module's one-pass program is written without counting copies (compileToJSCombined noCounting).
    'noCounting',
    // The prepared root of the error generator, the body of the `$ref: "#"` helper (genCodeENode).
    'rootE',
    // The prepared root of the verdict generator, which the evaluated-names walk
    // follows `$ref: "#"` to (collectEvaluated, evaluatedFor).
    'codegenRoot',
    // Bytes of code written inline into the function being generated, swapped per hoisted
    // function, and the count of property functions hoisted so far (emitPropFn, emitPropFnC,
    // emitPropFnE): per compile, read only to decide where the next large property goes.
    'fnBytes', 'propFns', 'fnBytesC', 'propFnsC', 'fnBytesE', 'propFnsE',
    'anchors', 'closureVals', 'closureVars', 'condDepth', 'cyclicDefs', 'defFns',
    'deferredChecks', 'helperCode', 'helpers', 'preamble', 'refStack', 'regExpMap',
    'rootDefs', 'rootSchema', 'schemaMap', 'shared', 'sourceMap', 'userFormats',
    'usesBranchCollapse', 'usesRecursion', 'usesSafeRe', 'varCounter', '_constPool',
    '_apLoopId',
    // A depth counter like refStack, not a flag: nestedGenCode raises it and
    // lowers it in a finally, so it is zero again whenever a node finishes.
    'nestedBoolean',
    // Value expression to its prototype-flag local; withPlain sets an entry
    // for one node and restores the previous one in a finally.
    'plainOf',
    // Value expression to the property its prototype test reads first; set
    // and restored by withPlain beside plainOf.
    'firstKeyOf',
    // The removeAdditional node set, fixed for the whole compile.
    'removeNodes',
    // The combined generator's subtree guards: how much verdict source they
    // have added (a budget for the compile) and how many enclose the node
    // being written (raised and lowered in a finally, like nestedBoolean).
    'guardChars', 'guardDepth', 'guardDefFns',
    // Raised while a shared definition's function is written, lowered in a finally.
    'inDefC',
    // Whether the program takes its helpers from lib/combined-runtime.js, fixed for the whole compile.
    'sharedRuntime',
    // The value whose prototype flag nested nodes may reuse; set and restored by inlineUnevalBlock.
    'plainReuse',
    // The custom keyword registry, fixed for the whole compile, and the set of
    // schema nodes whose keyword checks were written, read once at the end to
    // decline a schema where any node was missed.
    'keywords', 'kwEmitted',
    // Whether the combined generator builds errors enriched (fixed for the
    // compile), and whether it has bound makeRich as a closure value yet.
    'rich', 'richMk',
    // Set on the combined generator's context, for emitters it shares with
    // the error generator (emitBranchCollapse).
    'inCombined',
    // Annotation functions for runtime unevaluatedProperties, one per
    // subschema object for the whole compile (emitAnnot).
    'annFns',
    // Depth of the branch functions being written (emitBranchCollapse),
    // raised and restored around each like nestedBoolean.
    'inBranchFn',
    // Hoisted oneOf/anyOf branch functions by schema or reference. A hoisted
    // branch reads only module-level names, so it is valid for the whole
    // compile wherever the same branch recurs.
    'hoistedBranch', 'hoistedAny',
    // Character-class run checks by class and length bounds (classRunCheck):
    // a preamble function of its string argument, valid for the whole compile.
    'classRuns',
    // String enums of 64 or more as preamble Sets, by value list.
    'enumSets',
    // Names of hoisted not/if/then/else functions that take no plain-object
    // flag. Names are unique per compile, so the set holds for all of it.
    'flaglessChecks',
    // The item function counter (emitItemFn), unique names for the compile,
    // and the record node being written in its key-loop form, set and
    // restored around that one function like nestedBoolean.
    'itemFns', 'keyLoopNode',
    // The root forwarder's name (rootForwarder), one per compile, and the
    // depth of definition functions being written, raised and restored around
    // each like nestedBoolean.
    'rootFwd', 'inDefFn',
    // Definitions referenced from several places, counted once from the root:
    // the errors generator writes each of them as one helper.
    'sharedDefs',
    // Set once from the entry point's options: the runtime's combined function
    // writes errors without the ordinal.
    'noOrdinal',
    // Whether a local $ref means the same thing everywhere in this document,
    // decided once from the root.
    'refKeysSafe',
    // Source hoisted so far, against the budget; only grows.
    'preambleChars',
    // Prototype-flag names that were read. Names are unique per compile, so a
    // name in the set belongs to exactly one withPlain node.
    'plainUsed',
    // Branch counts a node's runtime unevaluatedProperties shares with its
    // anyOf and oneOf, by branch array: the names are declared once for the
    // whole combined function (hoisted) and read only after a runtime check
    // that the count was taken for the same object, so an entry is valid for
    // the whole compile. And whether any collapse went without such a count,
    // which decides the verdict-first check once for the function.
    'branchCounts', 'hoisted', 'unguardedCollapse',
    // Shared definitions the combined generator wrote as functions, by name,
    // for the whole compile (emitSharedDefC).
    'defFnsC',
    // The root the combined generator calls for `$ref: "#"`, and its
    // functions that go through the cycle guard, for the whole compile.
    'rootC', 'cycFnsC',
    // Item annotation functions for runtime unevaluatedItems, one per
    // subschema for the whole compile, and whether their helpers are written.
    'annFnsI', 'annItemHelpers',
    // Whether the verdict generator writes shared definitions as functions,
    // fixed per attempt, and the functions it wrote, for the whole compile.
    'shareDefs', 'sharedDefFns',
    // A shared definition's body, how many references name each definition,
    // and how many of them have been emitted, which picks the copy a
    // reference calls (sharedDefCopy): all for the whole compile.
    'sharedDefBody', 'sharedDefSiteCounts', 'sharedDefSites',
    // How much source the key loops added over the whole compile, held to
    // KEY_LOOP_BUDGET.
    'keyLoopChars',
    // How many loops over elements enclose the node being written, raised or
    // set aside for a branch and restored in a finally (genEach, genBranch).
    // It picks where an optional property asks who owns its name, never
    // whether its check is written.
    'looped',
    // How much text asking late added, in the function being written (restored
    // by genIsolated) and in the whole compile. Lengths alone.
    'lateText', 'lateAll',
  ])

  const src = require('node:fs').readFileSync(require.resolve('../lib/js-compiler.js'), 'utf8')
  const seen = new Set()
  for (const m of src.matchAll(/\bctx\.([A-Za-z_][A-Za-z0-9_]*)/g)) seen.add(m[1])

  const unexpected = [...seen].filter((name) => !ALLOWED.has(name)).sort()
  assert.deepStrictEqual(
    unexpected,
    [],
    'new compile-context state: is it per-compile, or per-node? per-node state belongs in a local. ' +
      `If it is genuinely per-compile, add it to the allow list here. Found: ${unexpected.join(', ')}`,
  )
  console.log(`ok: ${seen.size} compile-context fields, none of them per-node bookkeeping`)
}

console.log('\nall node-scoped-flag checks passed')
