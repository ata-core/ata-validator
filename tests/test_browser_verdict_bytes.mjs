// The bytes of a verdict-only check from `ata build --target browser`, bundled
// and minified by esbuild behind a one-line page entry: raw, gzip at level 9,
// Brotli at 11. Three forms, and two more with other names and another order,
// so the writer is not shaped to three schemas. A ceiling is the size measured
// when it was set, so it only moves by an edit here.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { gzipSync, brotliCompressSync, constants } from 'node:zlib'
import { browserBuild } from '../lib/browser-build.mjs'
const require = createRequire(import.meta.url)
const { buildSync } = require('esbuild')
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const s = (o) => ({ type: 'string', ...o })
const FORMS = {
  login: [{ type: 'object', properties: { email: s({ minLength: 1, format: 'email' }), password: s({ minLength: 8 }) }, required: ['email', 'password'] }, [1013, 434, 385]],
  signup: [{ type: 'object', properties: { name: s({ minLength: 2, maxLength: 60 }), email: s({ format: 'email' }), password: s({ minLength: 8, maxLength: 72 }), age: { type: 'integer', minimum: 13, maximum: 120 }, terms: { const: true }, newsletter: { type: 'boolean' } }, required: ['name', 'email', 'password', 'age', 'terms'] }, [1230, 531, 473]],
  order: [{ type: 'object', properties: {
    email: s({ format: 'email' }),
    items: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', properties: { sku: s({ pattern: '^[A-Z]{3}-[0-9]{4}$' }), qty: { type: 'integer', minimum: 1, maximum: 99 }, note: s({ maxLength: 200 }) }, required: ['sku', 'qty'] } },
    shipping: { type: 'object', properties: { fullName: s({ minLength: 1, maxLength: 80 }), line1: s({ minLength: 3, maxLength: 80 }), city: s({ minLength: 2, maxLength: 60 }), postalCode: s({ minLength: 3, maxLength: 10 }), country: { enum: ['TR', 'US', 'GB', 'DE', 'FR'] } }, required: ['fullName', 'line1', 'city', 'postalCode', 'country'] },
    method: { enum: ['standard', 'express'] },
    coupon: s({ pattern: '^[A-Z0-9]{6,12}$' }),
    gift: { type: 'boolean' },
    terms: { const: true }
  }, required: ['email', 'items', 'shipping', 'method', 'terms'] }, [2004, 813, 728]],
  contact: [{ type: 'object', properties: { subject: s({ minLength: 3, maxLength: 120 }), body: s({ minLength: 10, maxLength: 2000 }), replyTo: s({ format: 'email' }), urgent: { type: 'boolean' } }, required: ['subject', 'body', 'replyTo'] }, [1314, 573, 523]],
  invite: [{ type: 'object', properties: { teamId: { type: 'integer', minimum: 1 }, role: { enum: ['owner', 'member', 'guest'] }, address: s({ format: 'email', maxLength: 120 }), message: s({ maxLength: 280 }) }, required: ['address', 'role', 'teamId'] }, [1320, 597, 535]]
}
const dir = mkdtempSync(join(tmpdir(), 'ata-verdict-bytes-'))
const over = []; const out = []
try {
  for (const [name, [schema, ceiling]] of Object.entries(FORMS)) {
    writeFileSync(join(dir, name + '.mjs'), (await browserBuild(schema, { only: 'isValid' })).code)
    const b = buildSync({ stdin: { contents: `import * as T from './${name}.mjs'\nexport const check=d=>T.isValid(d)\n`, resolveDir: dir }, bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'esnext', write: false, logLevel: 'silent' }).outputFiles[0].contents
    const got = [b.length, gzipSync(b, { level: 9 }).length, brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length]
    out.push(`${name} ${got.join('/')}`)
    if (got.some((n, i) => n > ceiling[i])) over.push(`${name}: ${got.join('/')} over ${ceiling.join('/')}`)
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
assert.deepEqual(over, [], 'raw/gzip/brotli')
console.log(`ok: verdict modules for a browser, raw/gzip/brotli: ${out.join(', ')}`)
