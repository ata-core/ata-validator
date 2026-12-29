'use strict';
// `ata build --mode nodes`: every schema file of the globs in one ES module of
// the nodes form (lib/ir/nodes.mjs), with the kernel written in for the checks
// those schemas use. A server imports it without a bundler or a plugin:
//
//   ata build 'schemas/*.json' --mode nodes -o validators.mjs
//   import { Product } from './validators.mjs'
//   const r = Product.validate(body) // { valid, data, errors }, errors with instancePath and message
//   Product.isValid(body)            // true or false
//
// Each export is named by its file's name without the extension. A schema the
// nodes form does not take is written as `new Validator(schema)` of
// ata-validator with the same two methods, and the report names it with the
// reason. A repeated node is named once where that makes the file smaller
// gzipped (none, 2, 4, 8 or 12 uses), and the property names are one list
// where that makes it smaller (a large set).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { expandGlobs, parseSchemaFile } = require('./aot-build');

async function buildNodes(opts) {
  const { nodeChunk } = await import(pathToFileURL(path.join(__dirname, 'ir/nodes.mjs')).href);
  const { nodesKernel } = await import(pathToFileURL(path.join(__dirname, 'ir/nodes-kernel.mjs')).href);
  const files = (await expandGlobs(opts.globs)).sort();
  if (files.length === 0) throw new Error('no schema file matches');
  const names = []; const schemas = [];
  const seen = new Map();
  for (const f of files) {
    let name = path.basename(f).replace(/\.[^.]*$/, '');
    const n = seen.get(name) || 0; seen.set(name, n + 1);
    if (n) name += '_' + (n + 1);
    names.push(name); schemas.push(parseSchemaFile(f));
  }
  const write = (hoist, list) => {
    const r = nodeChunk(schemas, { useDefaults: opts.useDefaults === true, hoist, ...(list ? { names: true } : {}), ...(opts.fast === true ? { fast: true } : {}), ...(opts.patternTables !== undefined ? { patternTables: opts.patternTables } : {}) });
    const taken = schemas.length - r.refused.size;
    const head = ['// Written by ata build --mode nodes. Do not edit.'];
    if (r.formats.length) head.push(`import {${r.formats.join(',')}} from "ata-validator/kernels"`);
    if (r.refused.size) head.push('import {Validator} from "ata-validator"');
    const body = [];
    if (taken) {
      body.push(nodesKernel(r.flags).replace(/^export const /gm, 'const '));
      // The runner of the pattern tables, inside like the kernel.
      if (r.tables) body.push(require('./pattern-table-runner').runnerSource());
      body.push(...r.lines);
      // each node, with validate() from R, gets isValid()
      body.push(`for(const n of [${names.map((n, i) => r.refused.has(i) ? '' : 'S' + i).filter(Boolean).join(',')}])n.isValid=(d)=>n.validate(d).valid`);
    }
    if (r.refused.size) body.push('const v=(s)=>{const x=new Validator(s);return{validate:(d)=>x.validate(d),isValid:(d)=>x.isValidObject(d)}}');
    // Written as JSON text and parsed: as an object literal, a "__proto__"
    // key set the object's prototype, and the Validator never saw that
    // property's schema.
    const exp = names.map((n, i) => r.refused.has(i) ? `const S${i}=v(${JSON.stringify(schemas[i]).includes('"__proto__"') ? `JSON.parse(${JSON.stringify(JSON.stringify(schemas[i])).replace(/</g, '\\u003c')})` : JSON.stringify(schemas[i])})` : null).filter(Boolean);
    const text = head.concat(body, exp, `export {${names.map((n, i) => `S${i} as ${JSON.stringify(n)}`).join(',')}}`).join('\n') + '\n';
    return { text, r };
  };
  let best = null;
  for (const list of [false, true]) for (const hoist of [0, 2, 4, 8, 12]) {
    const w = write(hoist, list);
    const gz = zlib.gzipSync(w.text).length;
    if (best === null || gz < best.gz) best = { ...w, gz, hoist, list };
  }
  const output = path.resolve(opts.output || 'validators.mjs');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, best.text);
  return {
    output,
    bytes: Buffer.byteLength(best.text),
    gzip: best.gz,
    hoist: best.hoist,
    schemas: names.length,
    nodes: names.filter((_, i) => !best.r.refused.has(i)),
    refused: [...best.r.refused].map(([i, why]) => ({ name: names[i], input: files[i], reason: why })),
  };
}

module.exports = { buildNodes };
