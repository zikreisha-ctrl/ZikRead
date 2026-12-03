# Study app development

- Fetch current documentation with Context7 before adding or changing APIs from ts-fsrs, Tiptap, pdf.js, Dexie, Yjs, or RBush. Check the installed package version against the examples. Read the official ts-fsrs reference with `npm run docs:fsrs` before changing scheduling behavior.
- Use the Tiptap skill for editor work and the web design guidelines skill for responsive UI and accessibility reviews. Use the shadcn MCP registry to select and inspect accessible components before installing them. Use Sequential Thinking for complex sync flows and state machines.
- Run `npm run test:browser` after each UI phase. Use Playwright MCP to inspect changed interactions on desktop and mobile. As the features land, add regression coverage for button and keyboard actions, canvas strokes, auto-scroll, and small-screen layout.
- Test migrations and RLS locally with `npm run db:start` and `npm run test:db`. Add pgTAP coverage for the intended roles, including row visibility and write permissions. Use the read-only Supabase MCP against the development project for hosted migration, Edge Function, and security-advisor inspection.
