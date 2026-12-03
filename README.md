# Study app tooling

Agent tools and continuous checks for a study app. The initial browser test exercises a fixture on desktop and mobile Chromium. App flows, migrations, and Edge Functions can be added as the app is built.

## Setup

Requires Node.js 24 and Docker.

```sh
npm ci
npx --no playwright install chromium
```

Open this directory as a trusted Codex project to load `.codex/config.toml`, or approve the repo's MCP servers in Claude Code to load `.mcp.json`. Reload the agent session after configuring it. Set `PLAYWRIGHT_MCP_EXECUTABLE_PATH` for the MCP server or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` for the test runner when using an existing Chromium installation.

| MCP server | Use |
| --- | --- |
| Context7 | Resolve library IDs and read current library APIs. |
| Playwright | Inspect and interact with pages in an isolated Chromium session. |
| shadcn | Search registry components and usage examples. Add a `components.json` with `npx --no shadcn init` once the app framework is in place. |
| Supabase | Read migrations, Edge Functions, and security advisors on a development project. |
| Sequential Thinking | Work through state-machine and sync behavior. |

To use hosted Supabase, add your development project ref to the MCP URL as `&project_ref=YOUR_PROJECT_REF` in your personal configuration and authorize the client with OAuth. Codex CLI uses `codex mcp login supabase`. The supplied URL requests read-only mode. CI runs against a disposable local database and needs no hosted credentials.

The web design guidelines and Tiptap skills are checked in under `.agents/skills/`, with upstream revisions recorded in `skills-lock.json`.

## Checks

```sh
npm run docs:fsrs
npm run docs:library -- tiptap "How do TypeScript extensions define keyboard shortcuts?"
npm run test:browser
npm run db:start
npm run test:db
npm run supabase -- stop
```

The FSRS command fetches the [official reference bundle](https://open-spaced-repetition.github.io/ts-fsrs/llms-full.txt) into `.cache/docs/`. Use `docs:library` for live Context7 queries about ts-fsrs, Tiptap, pdf.js, Dexie, Yjs, or RBush. This command accepts an optional `CONTEXT7_API_KEY` environment variable for higher limits.

GitHub Actions fetches the FSRS reference and runs both browser profiles on every push and pull request. The database job starts a disposable database, reapplies local migrations, runs the SQL linter and security advisors, and runs pgTAP tests. `test:db` resets the local database. The initial pgTAP check enforces RLS on tables in the configured exposed schemas. Add policy behavior tests with each protected feature.
