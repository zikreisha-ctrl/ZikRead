import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const libraries = new Map([
  ['ts-fsrs', '/open-spaced-repetition/ts-fsrs'],
  ['tiptap', '/ueberdosis/tiptap-docs'],
  ['pdf.js', '/mozilla/pdf.js'],
  ['dexie', '/websites/dexie'],
  ['yjs', '/yjs/yjs'],
  ['rbush', '/mourner/rbush'],
]);

const [library, ...queryWords] = process.argv.slice(2);
const libraryId = libraries.get(library);
const query = queryWords.join(' ').trim();
if (!libraryId || !query) {
  console.error('Usage: npm run docs:library -- <ts-fsrs|tiptap|pdf.js|dexie|yjs|rbush> "<API question>"');
  process.exit(1);
}

const key = process.env.CONTEXT7_API_KEY;
const transport = new StreamableHTTPClientTransport(new URL('https://mcp.context7.com/mcp'), {
  requestInit: key ? { headers: { Authorization: `Bearer ${key}` } } : {},
});
const client = new Client({ name: 'study-app-tooling', version: '1.0.0' });

try {
  await client.connect(transport, { timeout: 30_000 });
  const result = await client.callTool(
    { name: 'query-docs', arguments: { libraryId, query } },
    undefined,
    { timeout: 30_000 },
  );
  const docs = result.content?.filter(item => item.type === 'text').map(item => item.text).join('\n');
  if (result.isError || !docs) throw new Error(docs || 'Context7 returned no documentation.');
  console.log(docs);
} finally {
  await client.close();
}
