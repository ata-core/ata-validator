// One browser entry, with its imports bundled. Compare the exact bytes we
// write, including helpers, after tree shaking and gzip.
import { gzipSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { specialize } from './ir/emit.mjs'
import { nodeModule } from './ir/nodes.mjs'
import { nodesKernel } from './ir/nodes-kernel.mjs'

const fields = ['instancePath', 'message']
const require = createRequire(import.meta.url)

export async function browserBuild (schema, { only, patternTables, patternFallback }) {
  if (only !== undefined && only !== 'validate' && only !== 'isValid') throw Error('--only must be validate or isValid')
  let esbuild
  try { esbuild = require('esbuild') } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err
    throw Error('--target browser needs esbuild at build time (npm install -D esbuild)')
  }
  const common = { patternTables, patternFallback, richErrors: false }
  const opts = { ...common, fields, only, strictRefs: true }
  const sizes = []
  let best
  async function measure (name, source, project, kernel) {
    // Sorting and branch selection may need more fields internally. Project
    // only the final ordered errors, including the nodes kernel's sort key.
    const imports = []
    if (only !== 'validate') imports.push('export {isValid} from "entry"')
    if (only !== 'isValid') imports.push(project
      ? 'import {validate as run} from "entry";export function validate(d){const r=run(d);if(!r.valid)r.errors=r.errors.map(({instancePath,message})=>({instancePath,message}));return r}'
      : 'export {validate} from "entry"')
    const result = await esbuild.build({
      stdin: { contents: imports.join('\n') }, write: false, minify: true, bundle: true,
      platform: 'browser', format: 'esm', logLevel: 'silent',
      plugins: [{ name: 'ata', setup (b) {
        b.onResolve({ filter: /^(entry|kernel)$/ }, ({ path }) => ({ path, namespace: 'ata' }))
        b.onLoad({ filter: /.*/, namespace: 'ata' }, ({ path }) => ({ contents: path === 'entry' ? source : kernel }))
        b.onResolve({ filter: /^ata-validator\/kernels$/ }, () => ({ path: fileURLToPath(new URL('./kernels/index.mjs', import.meta.url)) }))
      } }]
    })
    const code = result.outputFiles[0].contents
    const gzip = gzipSync(code, { level: 9 }).length
    sizes.push(name + '=' + gzip)
    if (!best || gzip < best.gzip) best = { name, gzip, code }
  }
  for (const prefer of ['speed', 'size']) {
    let src
    try { src = specialize(schema, { ...opts, prefer }) } catch (e) {
      if (!e.message.startsWith('ir: fields cannot leave out')) throw e
      opts.fields = null
      src = specialize(schema, { ...opts, prefer })
    }
    await measure(prefer, src, !opts.fields)
  }
  const nodes = nodeModule(schema, { ...common, kernel: 'kernel' })
  if (!nodes.refused) await measure('nodes', nodes.source, true, nodesKernel(nodes.flags))
  return { ...best, sizes }
}
