import { publishedLeap } from '../../../published-leap.mjs'
// The older dialects: drafts 4, 6, 7 and 2019-09, `nullable`, boolean
// exclusive bounds and a name as an `$id`, rewritten into the 2020-12
// spelling one node at a time when the node is first read; and v1.
import { isArr, isStr, has, D7 } from '../engine.mjs'
const RECURSIVE = '__ata_recursive_anchor'
const view = (s, res) => {
  let n = s
  const d = res.d
  const w = () => n === s ? (n = { ...s }) : n
  const drop = (...ks) => { for (const k of ks) if (has(n, k)) delete w()[k] }
  if (d > 3) {
    if (d < 7) drop('if', 'then', 'else')
    if (d < 6) {
      drop('const', 'contains', 'propertyNames')
      if (isStr(s.id) && s.$id === undefined && !isStr(s.$ref)) w().$id = s.id
      drop('id')
    }
    // A node with `$ref` is that reference and nothing else.
    if (isStr(s.$ref)) n = { $ref: s.$ref, $defs: s.$defs, definitions: s.definitions, title: s.title }
    if (n.dependencies) {
      for (const [k, v] of Object.entries(n.dependencies)) { const t = isArr(v) ? 'dependentRequired' : 'dependentSchemas'; w()[t] = { ...n[t], [k]: v } }
      drop('dependencies')
    }
  }
  if (d == 3) {
    if (s.$recursiveAnchor === true && s === res.n) w().$dynamicAnchor = RECURSIVE
    if (isStr(s.$recursiveRef)) {
      if (s.$recursiveRef == '#' && res.n.$recursiveAnchor === true) w().$dynamicRef = '#' + RECURSIVE
      else if (s.$ref === undefined) w().$ref = s.$recursiveRef
    }
  }
  if (d > 2 && isArr(n.items)) {
    w().prefixItems = n.items
    if (n.additionalItems !== undefined) n.items = n.additionalItems
    else delete n.items
  }
  if (s.nullable === true && n.type !== undefined && !(isArr(n.type) && n.type.includes('null'))) w().type = [].concat(n.type, 'null')
  for (const m of ['minimum', 'maximum']) {
    const x = 'exclusiveM' + m.slice(1)
    if (typeof n[x] == 'boolean') {
      if (n[x] && typeof n[m] == 'number') { w()[x] = n[m]; delete n[m] } else delete w()[x]
    }
  }
  if (isStr(n.$id) && /^#[A-Za-z][\w.:-]*$/.test(n.$id)) {
    if (n.$anchor === undefined) w().$anchor = n.$id.slice(1)
    delete w().$id
  }
  return n
}
export const draft7 = {
  name: D7,
  e: {
    view,
    // v1 `time` takes no leap second.
    pre: (C) => {
      if (C.d0 != 2) return
      const t = C.checks.time, dt = C.checks['date-time']
      if (typeof t == 'function') C.checks = { ...C.checks, time: (v) => t(v) && v[6] != '6' }
      if (typeof dt == 'function') C.checks = { ...C.checks, 'date-time': (v) => dt(v) && publishedLeap(v) }
    },
  },
}
