// What a kernel file does when it loads. A page imports a function or two of
// these files, and a bundler that keeps the file whole and leaves the rest to
// its minifier (Turbopack) ships each statement it cannot tell is free of
// effects: `new WeakMap()`, `Symbol('missing')` and a property read stood on
// their own on every page. Each top-level value is therefore a literal, a
// function, or a call marked pure. esbuild and Rollup drop these unmarked, so
// a bundle does not show it and the source is read instead.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import assert from 'node:assert'
const acorn = createRequire(import.meta.url)('acorn')

const literal = (n) => n === null || n.type === 'Literal' || n.type === 'Identifier' || n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression' ||
  (n.type === 'TemplateLiteral' && n.expressions.every(literal)) || (n.type === 'UnaryExpression' && literal(n.argument)) ||
  (n.type === 'ArrayExpression' && n.elements.every(literal)) || (n.type === 'ObjectExpression' && n.properties.every((p) => p.type === 'Property' && !p.computed && literal(p.value)))
export function statementsLeft (text) {
  const pure = new Set()
  const ast = acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'module', onComment: (block, value, start, end) => { if (/^\s*[@#]__PURE__\s*$/.test(value)) pure.add(end) } })
  // The end of a pure mark is where the call starts, blanks aside.
  const marked = (n) => { let i = n.start; while (/[\s(]/.test(text[i - 1])) i--; return (n.type === 'NewExpression' || n.type === 'CallExpression') && pure.has(i) }
  const left = []
  for (const st of ast.body) {
    const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st
    if (/^(?:Import|Export|Function)/.test(d.type)) continue
    if (d.type === 'VariableDeclaration') { for (const v of d.declarations) if (!literal(v.init) && !marked(v.init)) left.push(text.slice(v.start, v.end)) } else left.push(text.slice(d.start, d.end))
  }
  return left
}
assert.deepStrictEqual(statementsLeft('const a = new Map()\nconst b = Object.x\nconst c = /* @__PURE__ */ new Map()\nlet d\nf()'), ['a = new Map()', 'b = Object.x', 'f()'])
for (const f of ['rt.mjs', 'rank.mjs', 'preprocess.mjs']) {
  assert.deepStrictEqual(statementsLeft(readFileSync(new URL('../lib/kernels/' + f, import.meta.url), 'utf8')), [], `lib/kernels/${f} runs something a bundler cannot drop`)
}
console.log('ok: loading a kernel file leaves nothing a bundler has to keep')
