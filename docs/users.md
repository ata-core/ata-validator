# Who uses ata

Projects whose code depends on ata, from GitHub's dependency graph, a framework that lists its
plugin, a form library that ships its resolver, and one company whose use is not public code,
with what each does with it:

- [Trendyol](https://github.com/Trendyol) validates configuration with ata in Puzzle, its
  internal config tooling. The package is internal, so it is not in the public dependency
  graph; this line rests on its maintainer.
- [Socket](https://github.com/SocketDev) uses ata, compiled ahead of time, in the shared build
  tooling of its repositories.
- [React Hook Form](https://github.com/react-hook-form/resolvers) ships an ata resolver in
  `@hookform/resolvers` (`@hookform/resolvers/ata-validator`), beside its other validators.
- [Fastify](https://fastify.dev/ecosystem/) lists the
  [`fastify-ata`](https://github.com/ata-core/fastify-ata) plugin in its ecosystem.
- [react-jsonschema-form](https://github.com/rjsf-team/react-jsonschema-form) ships an ata
  validator in its main repository, in a runtime and a precompiled form.
- [JollyPixel](https://github.com/JollyPixel/editor) parses and validates JSON on its back end
  with ata, compiled ahead of time.
- [better-drizzle](https://github.com/almeidazs/better-drizzle) ships an ata plugin for queries
  and rows.
- [svelte-jsonschema-form](https://github.com/x0k/svelte-jsonschema-form) publishes an ata
  validator package, runtime and precompiled.
