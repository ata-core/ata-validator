// Loads a nodes module (lib/ir/nodes.mjs) without writing files: its
// kernel import is handed the kernel given (the package's file with every
// check on, or nodesKernel(flags) evaluated), its ata-validator/kernels
// import the kernels. For tests only.
import * as K from '../lib/kernels/index.mjs'
import * as ALL from '../lib/kernels/nodes.mjs'
import { nodesKernel } from '../lib/ir/nodes-kernel.mjs'

export const kernelOf = (text) => new Function(text.replace(/^export const /gm, 'const ') + '\nreturn {V,O,C,U,L,R,W,nEmail,nUri,nUrl,nUuid,nDate,nDateTime}')()
export const kernelFor = (flags) => kernelOf(nodesKernel(flags))
export const EVERY = ALL
export function loadNodes (src, N) {
  const body = src
    .replace(/^import \{([^}]*)\} from "ata-validator\/kernels"$/m, 'const {$1}=K')
    .replace(/^import \{([^}]*)\} from "[^"]*"$/m, 'const {$1}=N')
    .replace(/^export const /m, 'const ')
  return new Function('N', 'K', body + '\nreturn {validate:typeof validate==="undefined"?null:validate,isValid}')(N, K)
}
// A chunk of several schemas (nodeChunk), its S<i> variables returned.
export function loadChunk (r, n, N) {
  const head = [`const {${r.uses.join(',')}}=N`]
  if (r.formats.length) head.push(`const {${r.formats.join(',')}}=K`)
  const names = []; for (let i = 0; i < n; i++) if (!r.refused.has(i)) names.push('S' + i)
  return new Function('N', 'K', [...head, ...r.lines, `return {${names.join(',')}}`].join('\n'))(N, K)
}
