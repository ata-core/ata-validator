'use strict'

// isValid() on a raw buffer must agree with validate() on the parsed value.
//
// They are different engines. validate() can fall back to the tree walker when
// the bytecode plan cannot decide a document; isValid() used to return the
// plan's answer directly, so a plan that stopped at a COMPOSITION opcode
// (allOf, anyOf, oneOf, $ref) reported every document invalid. Valid requests
// were rejected by any schema using those keywords, which is most of them.
//
// The bug was found by accident while calling the same engine through a
// different binding. Nothing in the suite compared the two paths, so nothing
// caught it. This file compares them over the whole official corpus.

const { Validator } = require('..')
const suite = require('./suite-loader')

const DIALECTS = ['draft2020-12', 'draft7', 'v1']

console.log('\nbuffer path parity: isValid(buffer) against validate(value)\n')

// isValid() needs the native accelerator. Where it is absent the API throws a
// clear error by design, and there is nothing to compare.
try {
  new Validator({ type: 'object' }).isValid(Buffer.from('{"a":1}'))
} catch (e) {
  console.log(`  skipped: ${e.message.split('\n')[0]}\n`)
  process.exit(0)
}

const PAD = ' '.repeat(9000)
let compared = 0
const disagreements = []

// Bytes that are not JSON, for every schema of the corpus: validate() never
// sees them, because JSON.parse throws, so the answer to hold the buffer path
// to is a refusal. A document behind a UTF-8 byte order mark was accepted by
// the native reader, which skips the mark (tests/test_buffer_bom.js). Counted
// apart from `compared`, which stays the count of documents validate() answers.
const BOM = Buffer.from([0xEF, 0xBB, 0xBF])
// A letter after a number of twenty digits or more: simdjson 4 read the digits
// as a big integer and stopped (tests/test_buffer_trailing_garbage.js). Under
// 32 bytes, where the tree reader answers.
// The last six are past 32 bytes, where the verdict-only reader answers: it
// read only what the schema asked about, and accepted these under a schema
// that did not ask about the broken place.
const LONG = 'x'.repeat(40)
const NOT_JSON = ['123456789123456789123x', '[123456789123456789123x]', '{"a":123456789123456789123x}', '18446744073709551616e',
  `{"pad":"${LONG}","b":12x}`, `{"pad":"${LONG}","b":tru}`, `{"pad":"${LONG}",}`, `["${LONG}",]`, `{"pad":"${LONG}"}}`, `["${LONG}" 1]`].map((t) => Buffer.from(t))
let malformed = 0
function refuses (validator, bytes, where) {
  let parsed = true
  try { JSON.parse(bytes.toString()) } catch { parsed = false }
  if (parsed) throw new Error('the test holds a document that is JSON to a refusal: ' + bytes.toString().slice(0, 60))
  const text = bytes.toString()
  for (const [name, got] of [['isValid(buffer)', () => validator.isValid(bytes)], ['validateJSON', () => validator.validateJSON(text).valid], ['isValidJSON', () => validator.isValidJSON(text)], ['validateJSON(bytes)', () => validator.validateJSON(bytes).valid]]) {
    let answer
    try { answer = got() } catch { continue }
    malformed++
    if (answer !== false) disagreements.push(`${where}\n      JSON.parse throws, ${name}=${answer}  bytes=${bytes.toString('hex').slice(0, 60)}`)
  }
}

for (const dialect of DIALECTS) {
  if (!suite.HAVE_SUITE) break

  // Each case brings its own external documents; the same URI can mean a
  // different document in another case.
  for (const { file, cases } of suite.files(dialect)) {
    for (const group of cases) {
      const schema = group.schema

      let validator
      try {
        validator = new Validator(schema, { schemas: suite.registry(group) })
      } catch {
        continue
      }

      for (const bytes of NOT_JSON) refuses(validator, bytes, `${dialect}/${file} :: ${group.description}`)

      for (const test of group.tests) {
        const text = JSON.stringify(test.data)
        if (text !== undefined) {
          refuses(validator, Buffer.concat([BOM, Buffer.from(text)]), `${dialect}/${file} :: ${group.description} :: ${test.description}`)
          refuses(validator, Buffer.concat([BOM, Buffer.from(PAD + text)]), `${dialect}/${file} :: ${group.description} :: ${test.description}`)
        }
        let viaValue
        let viaBuffer
        try {
          viaValue = validator.validate(JSON.parse(text)).valid
          viaBuffer = validator.isValid(Buffer.from(text))
        } catch {
          // An API that refuses the input on both paths is not a disagreement.
          continue
        }
        compared++
        if (viaValue !== viaBuffer) {
          disagreements.push(
            `${dialect}/${file} :: ${group.description} :: ${test.description}\n` +
              `      validate=${viaValue} isValid(buffer)=${viaBuffer}` +
              `  schema=${JSON.stringify(schema).slice(0, 110)}`,
          )
        }
        // The text entry points hand a document at or above the simdjson
        // threshold to the native engine. Leading whitespace changes nothing
        // about a JSON document, so padding puts every case on that path.
        // validateJSON used to ask the native walker first there without the
        // gate, and accepted what validate() rejects.
        const padded = PAD + text
        for (const [name, got] of [['validateJSON', () => validator.validateJSON(padded).valid], ['isValidJSON', () => validator.isValidJSON(padded)]]) {
          const answer = got()
          compared++
          if (answer !== viaValue) {
            disagreements.push(
              `${dialect}/${file} :: ${group.description} :: ${test.description}\n` +
                `      validate=${viaValue} ${name}(padded to ${padded.length} bytes)=${answer}` +
                `  schema=${JSON.stringify(schema).slice(0, 110)}`,
            )
          }
        }
      }
    }
  }
}

// The gap was 245 until lib/buffer-gate.js started routing the shapes the
// native walker gets wrong through validate(). It is held at zero: a new
// disagreement is a new entry in that gate, not a new number here.
const KNOWN_GAP = 0

console.log(`  compared ${compared} cases across ${DIALECTS.length} dialects`)
console.log(`  held ${malformed} answers for bytes that are not JSON to a refusal`)
console.log(`  ${disagreements.length} disagreements, known gap is ${KNOWN_GAP}\n`)

if (disagreements.length > KNOWN_GAP) {
  console.log(`  the gap grew by ${disagreements.length - KNOWN_GAP}. A sample:\n`)
  for (const d of disagreements.slice(0, Number(process.env.SHOW) || 15)) console.log(`  ${d}\n`)
  process.exit(1)
}

if (disagreements.length < KNOWN_GAP) {
  console.log(`  ${KNOWN_GAP - disagreements.length} fewer than recorded.`)
  console.log(`  Lower KNOWN_GAP to ${disagreements.length} so it cannot come back.\n`)
  process.exit(1)
}
