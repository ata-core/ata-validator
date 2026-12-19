// What the engine is handed for a schema that references an official
// meta-schema: the documents by address, and the step that adds them where
// the schema's text names one. They are resources, which the resources piece
// reads: the metaschemas piece carries it, and a caller of
// ata-validator/v2/web hands it with `meta`. Without it the step adds nothing,
// and the reference is refused for the resources piece.
const META = /"\$(?:ref|dynamicRef|recursiveRef)":"https?:\/\/json-schema\.org\/draft(?:-0[3467]\/schema|\/20(?:19-09|20-12)\/(?:schema|meta\/[\w-]+))["#]/
export const metaE = (map) => ({ meta: map, pre: (C) => { if (C.doc && META.test(JSON.stringify(C.root) || '')) for (const [k, s] of map) { C.registered.add(s); C.doc(s, k) } } })
