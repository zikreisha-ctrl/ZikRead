# ZikRead

ZikRead is an offline-first study workspace. Phase 1 includes academic context and courses, weighted grades and final-exam targets, a CGPA simulator, a weekly timetable, assignments, and a Pomodoro timer.

```sh
npm ci
npm run dev
npm test
npm run test:browser
```

The workspace starts empty. Select **Load example semester** to try the features with sample data. Records are saved in IndexedDB on the current browser. Build and serve the production app with `npm run build` and `npm run preview` to test offline reloads after the first successful visit. The Pomodoro uses elapsed wall-clock time and records a finished session when the app is open or next opened.

The grade simulator holds graded assessments fixed. For multiple pending finals in a course, it applies the same what-if percentage to each. Auto-Solve minimizes the sum of required final percentages across the selected semester’s courses while meeting the cumulative target with credit-weighted grades. Unmarked coursework contributes zero to grade targets until a mark is entered, while the maximum possible course total includes the available unmarked coursework points.

## Documents and ink

Open **Notebooks** or **Exercise Questions** to import a PDF, DOCX, EPUB, Markdown, plain text, or multiple camera photos. Both use the same reader, with selectable text, pressure-sensitive ink, a whole-stroke eraser, a lasso, text boxes, and annotated PDF export. **Scan photos** offers batch crop and rotation. English OCR runs in a local browser worker. Document binaries and saved study-region images live in origin-private file storage, while annotations, settings, and study items live in IndexedDB. File storage requires a modern browser on HTTPS or localhost.

Exercise Questions also save progress and an answer scheme. Select text, click or draw a highlight, or lasso a region to send it to **SRS Cards** or **Memorize**. The local SRS queue starts successful reviews at one day and doubles the interval up to one year. An unsuccessful review comes back after ten minutes.

### Configure online import

The frontend reads `VITE_IMPORT_ONLINE_URL` (the full `/functions/v1/import-online` URL), `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` at build time. Set `IMPORT_ONLINE_ALLOWED_ORIGINS` to the comma-separated browser origins that may call the Edge Function. The function accepts the project anon key by default. When using a publishable key, set `IMPORT_ONLINE_PUBLIC_KEY` to that key. Sign in from **Settings** before importing a URL. Each account can import up to ten URLs per minute.

Deploy `supabase/functions/import-online` using the repository's Supabase configuration. The function checks each redirect and uses TLS pinned to a validated public address. It accepts HTTPS HTML and PDF responses up to 15 MB with an eight-second deadline. It returns cleaned HTML with links and external resources removed, or PDF bytes. Run `npm run test:edge` to check URL, DNS, size, and sanitization rules.

## Phase 4

Open a document and select **Teacher audio** to read the current page. The player follows the script sentence by sentence. Drag over the current sentence waveform to set a loop, or use **Set loop here** for a two-second region. **Teacher Script** lets you revise the narration. ZikRead hashes the page text with SHA-256 and checks IndexedDB and origin-private file storage before requesting narration. Offline playback uses the cached script and browser speech on devices with an installed voice. Pages without a cached script use the source text offline.

The teacher Edge Function streams one sentence at a time from the configured model. It uses only the page text for facts and passes the previous page's final sentence for continuity. The neural service warms a Piper ONNX voice before accepting requests. The Edge Function emits each sentence as a WAV audio chunk with its start and end offsets. If the neural service is unavailable, the player reads the script through browser speech.

### Cloud configuration

1. Apply the Phase 4 migration and deploy `teacher-audio` and `import-online`. Both functions validate a Supabase access token and use database-backed per-account quotas.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` before building the browser app. Set `ZIKREAD_ALLOWED_ORIGINS` on the Edge Function to the comma-separated frontend origins. The frontend also accepts the legacy anon key through `VITE_SUPABASE_ANON_KEY`. Add the app URL to the Supabase Auth redirect allowlist for email sign-in. `VITE_TEACHER_AUDIO_URL` can override the default function URL.
3. Set `TEACHER_LLM_API_KEY` on the Edge Function to enable model rewriting. It defaults to Gemini Flash through Google's OpenAI-compatible endpoint. `TEACHER_LLM_ENDPOINT` and `TEACHER_LLM_MODEL` select another compatible provider. The endpoint streams the speakable source text when no model key is configured.
4. Deploy the Piper container to a host the Edge Function can reach over HTTPS. Mount a Piper-compatible `.onnx` file and its matching `.onnx.json` configuration in `/voices`. Set `TEACHER_TTS_MODEL` to the model path and use a shared random secret of at least 32 characters for `TEACHER_TTS_SECRET` in both the service and the Edge Function. Set the function's `TEACHER_TTS_ENDPOINT` to the HTTPS `/synthesize` URL. Keep the model key and shared secret in server environments.

Build the service with `docker build -t zikread-teacher-tts services/teacher-tts`. The container listens on port 8765. It exposes `/health` for readiness checks and authenticates `/synthesize`. The voice files are supplied at deployment so the operator can choose a compatible voice and license.

### GitHub Pages

Set the repository's Pages source to GitHub Actions. The Pages workflow builds and deploys the PWA from `main`. Its Supabase URL and public anon key default to the ZikRead project and can be overridden with repository Actions variables named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Set the Supabase Auth site URL and allowed redirect to the full Pages app URL, including the repository path and trailing slash. The Edge Function origin allowlists use the Pages origin without the repository path.

### Sync

Use **Settings → Sync Status** to sign in and see the last successful sync, pending edits, and errors. A browser workspace binds to its first sync account. Edits remain in IndexedDB during a connection failure and sync retries when the browser reconnects.

Use **Workspace notes** in Settings or **Notes** in the reader to edit Tiptap documents. Yjs merges note edits and ink strokes, including erasures. Import the same source document on each device to open its synced notes and ink. Document binaries and the teacher audio cache live on the device. Review and Pomodoro history use append-only events keyed by UUID. Academic context, course details, and assessments merge field by field using hybrid logical clocks.

## Setup

Requires Node.js 24. The existing Supabase checks use Docker.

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

## Active recall

Open **SRS Cards** to create a course deck or subdeck and add Basic, Basic + Reversed, Cloze Deletion, or Image Occlusion cards. A parent deck includes its subdecks in the review queue. Daily limits apply to New and Review cards, and reset at local midnight. Set learning and relearning steps with values such as `1m 10m`. Leave a steps field empty to let FSRS determine the intervals. Ratings can be entered with **1–4** after revealing the answer. **Ctrl+Z** or **Cmd+Z** undoes the latest review in the selected deck.

The app stores FSRS-7 schedules and review events in IndexedDB. Undo restores the previous schedules and appends an undo event to `srs_review_logs`. Retention uses recall on scheduled Review cards, with **Hard**, **Good**, and **Easy** counted as successful recalls. Existing document captures keep their original due date. Their previous two-button ratings lack the history needed to initialize FSRS memory, so captured cards start in the New state.

### Deck files

Import and export work on the selected deck. The exchange contains card content. Schedules, settings, and review history stay on the device.

- JSON accepts an array of cards or an object with `version: 1` and a `cards` array.
- CSV uses the header `type,title,front,back,media,alt,masks`. A basic import needs only the `front` column. Quote fields containing commas, double quotes, or newlines.
- Supported types are `basic`, `reversed`, `cloze`, and `occlusion`. Cloze prompts use `{{c1::answer::hint}}`, with one card per cloze number. Masks are arrays of `{x, y, width, height}` in normalized image coordinates.
- Media ZIPs put `deck.json` or `deck.csv` at the root and images under `media/`. The `media` column or property references a file such as `media/diagram.png`. Choose ZIP when exporting a deck with images.

### Speech memorizer

Open **Memorize** to group passages by course and topic, study them, and start a blank-screen test. The default browser speech input uses the browser’s recognition service. **Offline Whisper** downloads and caches the English Whisper Tiny model on first use, then transcribes locally in a worker. **Type transcript** is available when microphone access or speech recognition is unavailable.

Verbatim scores use a word alignment with filler, number, punctuation, and minor transcription normalization. Concept Recall checks local keywords and alternate phrasings. For a specific rubric, enter one concept per line and use `|` between accepted phrasings. A full passage score can be logged to its course deck. Retries of missed sections keep the full passage score available.
