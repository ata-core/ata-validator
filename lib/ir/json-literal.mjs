// A schema value as the text of a JavaScript expression, for every module
// writer here. JSON is that text already, but for one name: `__proto__` in an
// object literal sets the prototype, so a value with a member of that name is
// written as JSON.parse of its text, which makes an ordinary member of it.
// (In JSON text a name follows `{` or `,` unescaped only where it is a member.)
export const jsonLiteral = (v) => {
  const t = JSON.stringify(v)
  return t === undefined ? 'void 0' : /[{,]"__proto__":/.test(t) ? `JSON.parse(${JSON.stringify(t)})` : t
}
