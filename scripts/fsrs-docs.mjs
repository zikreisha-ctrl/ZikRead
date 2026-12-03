import { mkdir, writeFile } from 'node:fs/promises';

const url = 'https://open-spaced-repetition.github.io/ts-fsrs/llms-full.txt';
const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(`FSRS docs returned HTTP ${response.status}`);

const docs = await response.text();
if (!docs.includes('ts-fsrs') || docs.length < 1000) {
  throw new Error('The FSRS response did not contain the expected reference bundle.');
}

await mkdir('.cache/docs', { recursive: true });
await writeFile('.cache/docs/ts-fsrs.txt', docs);
console.log('Fetched the current FSRS reference to .cache/docs/ts-fsrs.txt');
