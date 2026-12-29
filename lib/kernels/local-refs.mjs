// The schema a `$ref` in one document names, for the defaults and
// removeAdditional passes where no engine is at hand to ask: the modules
// `ata build` (which carries these functions as text) and ata-validator/ir
// write, and the 2.0 web entry's pieces. A Validator that carries an
// interpreted engine asks that one instead (targetsOf in
// lib/interpreter-core.js), so no bundle holds two readings.
// tests/test_defaults_settle.mjs holds the two together.

function uriOf(ref, base) {
  try { return new URL(ref, base).href; } catch { return ref; }
}

// `targetsOf(document)(node)`: the schema the `$ref` of a node names, or null
// when it names nothing in the document. The index, made at the first
// reference, holds each schema object's base (the URI of the nearest schema
// above it with its own `$id`), and by URI each resource and each anchor. An
// `$id` that is only a fragment (`#foo`, a draft-07 anchor) starts no
// resource, and what stands under `default`, `const`, `enum` and `examples`
// is data, not schemas.
export function targetsOf(root) {
  const map = new Map([["ata://root", root]]);
  // `names`: the keys of `node` name schemas and are no keywords.
  const walk = (node, base, names) => {
    if (typeof node !== "object" || node === null || map.has(node)) return;
    if (typeof node.$id === "string" && node.$id[0] !== "#") map.set(base = uriOf(node.$id, base).split("#")[0], node);
    for (const a of [node.$dynamicAnchor, node.$anchor]) if (typeof a === "string") map.set(base + "#" + a, node);
    map.set(node, base);
    for (const k of Object.keys(node)) if (names || !/^(default|const|enum|examples)$/.test(k)) walk(node[k], base, !names && /^(\$defs|definitions|properties|patternProperties|dependentSchemas)$/.test(k));
  };
  return (node) => {
    walk(root, "ata://root");
    const ref = node.$ref, base = map.get(node) || map.get(root);
    let [uri, name = ""] = (ref[0] === "#" ? base + ref : uriOf(ref, base)).split("#");
    try { name = decodeURIComponent(name); } catch { return null; }
    let t = map.get(name && name[0] !== "/" ? uri + "#" + name : uri);
    if (name[0] === "/") for (let k of name.slice(1).split("/")) {
      k = k.replace(/~1/g, "/").replace(/~0/g, "~");
      // Normalization renames draft-07 `definitions` to `$defs` and leaves
      // the pointers as written, so either name reads as the other.
      if (t && !Object.hasOwn(t, k)) k = k === "definitions" ? "$defs" : k === "$defs" ? "definitions" : k;
      t = t && Object.hasOwn(t, k) ? t[k] : null;
    }
    return typeof t === "object" ? t : null;
  };
}
