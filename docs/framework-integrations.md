# Framework integrations

Copy-paste recipes for the common frameworks. Most need 10-20 lines of glue. See [docs/integrations](integrations/) for the full set.

| Framework | Pattern | Recipe |
|---|---|---|
| Fastify | dedicated plugin; `fastify-ata/stream` validates an array body as it arrives, `fastify-ata/plans` serves plans to pages | [`fastify-ata`](https://github.com/ata-core/fastify-ata) |
| Vite, Webpack, Rollup, Rolldown, esbuild, Rspack, Bun (build-time compile) | dedicated plugin; the `zod` and `from` options compile zod, valibot and TypeBox modules at build time | [`@ata-project/unplugin`](https://github.com/ata-core/unplugin-ata) |
| Vite (build-time compile) | dedicated plugin | [`ata-vite`](https://github.com/ata-core/ata-vite), the Vite entry of the plugin above, with the same `zod` and `from` options |
| Zod (runtime) | zod schemas run on the ata engine with zod's answers | [`@ata-project/zod`](https://github.com/ata-core/ata-zod) |
| Valibot (runtime) | valibot schemas run on the ata engine with the same answers | [`@ata-project/valibot`](https://github.com/ata-core/ata-valibot) |
| MCP TypeScript SDK | tool schema validation where code generation is blocked | [`@ata-project/mcp`](https://github.com/ata-core/ata-mcp) |
| Next.js (build-time compile, Turbopack and webpack) | config wrapper of the plugin above | `withAta` from `@ata-project/unplugin/next` in `next.config.mjs` |
| Hono | async middleware | [docs/integrations/hono.md](integrations/hono.md) |
| Elysia | Standard Schema V1 in the `body` slot | [docs/integrations/elysia.md](integrations/elysia.md) |
| tRPC | Standard Schema V1 input | [docs/integrations/trpc.md](integrations/trpc.md) |
| TanStack Form | Standard Schema V1 validator | [docs/integrations/tanstack-form.md](integrations/tanstack-form.md) |
| Vercel AI SDK | `validate` for `jsonSchema()`, so tool input and structured output are checked | [docs/integrations/ai-sdk.md](integrations/ai-sdk.md) |
| OpenAI Agents SDK | Standard Schema as `parameters` or `outputType` | [docs/integrations/openai-agents.md](integrations/openai-agents.md) |
| Anthropic SDK | Standard Schema in the `betaStandardSchema*` helpers | [docs/integrations/anthropic-sdk.md](integrations/anthropic-sdk.md) |
| React Hook Form | resolver | [`@hookform/resolvers/ata-validator`](https://github.com/react-hook-form/resolvers/tree/master/ata-validator) |
| Express | sync middleware | [docs/integrations/express.md](integrations/express.md) |
| Koa | async ctx middleware | [docs/integrations/koa.md](integrations/koa.md) |
| NestJS | validation pipe | [docs/integrations/nestjs.md](integrations/nestjs.md) |
| SvelteKit | form action, API route | [docs/integrations/sveltekit.md](integrations/sveltekit.md) |
| Astro | API route, server action | [docs/integrations/astro.md](integrations/astro.md) |
