# Bun, compiled ahead of time

Bun's ahead-of-time compiler (`bun build --compile --aot`, an open pull
request as of October 2026) runs code that a library hands to `new Function`
through an interpreter. Measured with its pull request build on one schema
and 1024 parsed documents, nanoseconds per document (`benchmark/proof/aot`):

| | JIT | ahead of time |
|---|---|---|
| a module from `ata build --target bun` | 25 | 24 |
| `new Validator(schema)`, generated code | 28 | 492 |
| `new Validator(schema)`, interpreted engine | 52 | 80 |

So, in order of preference:

1. Compile the schema at build time. `@ata-project/unplugin/bun` does it in
   `Bun.build`, including `Bun.build({ compile })`; `ata build` writes the
   module by hand. The module is plain JavaScript and compiles with the
   program: 24 ns, the same errors as the runtime.
2. Where the runtime `Validator` stays, let it take the interpreted engine.
   It does so by itself under `bun build --compile --aot` and `bun run --aot`,
   where Bun resolves the package's `"aot"` export condition to an entry that
   says so; also when the executable is built with
   `--disallow-code-generation-from-strings` (the program then counts as
   closed for the compiler, too), or when `ATA_ENGINE=interpreter` is set:
   78 ns against 487 for the generated code there.
3. Write the module for the compiler. `ata build schema.json --target bun`
   writes it with a closed object's keys read once and compared with the
   declared list in order (on a ten-item order with 1024 distinct documents,
   10% of them invalid, 105 to 107 ns under the compiler against 223 for the
   form V8 gets; on V8 the module keeps for...in up to eight names, on Bun's
   JIT the count of own names, each the cheaper form there), and answers a rejection with the one-pass
   error function (189 ns with the error list on that order, against 724
   with the older collector), the form every other build takes only with
   `--one-pass` since it is 20% larger gzipped. Beside the module it writes
   `schema.compiled.bun.ts`: the schema as a TypeScript type (kinds,
   properties and which are required, items and fixed tuples, literals,
   local definitions as named types), `validate` and `isValid` with that
   type on them, and `parse(text)`, which declares the type where it parses
   and has the module check the content. Every check is the module's, and
   the file is a type for the program, not a faster path: on that order,
   with the pull request build of 2026-10-25, `isValid` 118 ns through the
   file against 118 to 121 through the module, `parse` 564 to 574 against
   570 to 578 for a plain parse and the module, and reading the parsed
   object after a typed parse 593 to 595 against 587 to 591 after a plain
   one. The file is for executables built with
   `--aot`; a project points that compiler at it with an `"aot"` condition
   in its `package.json` `imports`, which nothing else reads:

   ```json
   { "imports": { "#schemas/*": { "aot": "./schemas/*.bun.ts", "default": "./schemas/*.js" } } }
   ```

   A schema no type can be written for (a remote `$ref`, `$dynamicRef`, a
   root the type says nothing about) gets a warning and the plain module
   alone.

The pull request carried its own typed validator until 2026-10-25, and
`--target bun` wrote the schema's rules as a type for it; it left the pull
request to return as a change of its own. `docs/API.md` has what ata keeps
for it. A schema's `pattern` is a `new RegExp` at run time in the runtime
`Validator`, which that compiler runs through its regular expression
interpreter; the module writes each pattern as a literal, which it compiles.
`--aot` makes TypeScript errors fatal; ata's declarations say `message?:
string` on an error, so read it as such. The numbers are from the pull
request build of 2026-10-24 on one machine and will be run again when the
compiler ships.
