/**
 * Save Pathora's discovery result beside a plain response from the same
 * model, for the same answers.
 *
 *   npm run compare-baseline                          the sample answers
 *   npm run compare-baseline -- path/to/answers.json  your own (made-up) answers
 *
 * Copy scripts/data/sample-answers.json for the format: each number is the
 * position of an option in lib/discovery/questions.ts, counting from 0.
 *
 * Saves a .json and a .md file to data/evaluations/, which git ignores. Uses
 * the AI_* settings in .env.local and makes two or three model requests. It
 * never uses a database. Use made-up answers only, never a participant's: on
 * Gemini's free tier Google may use, and people may read, what is sent.
 */
import './env';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compareWithBaseline, comparisonMarkdown } from '../lib/ai/baseline';
import { DiscoveryAnswersSchema } from '../lib/discovery/validation';

// Nothing here connects to a database. Without its address, nothing could.
delete process.env.MONGODB_URI;

async function main() {
  const file = process.argv[2] ?? path.join('scripts', 'data', 'sample-answers.json');
  const parsed = DiscoveryAnswersSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`${file} is not a valid set of answers. ${problems}`);
  }

  console.log(`Asking both, with the answers in ${file}. This can take a minute...`);
  const comparison = await compareWithBaseline(parsed.data);

  const folder = path.join('data', 'evaluations');
  await mkdir(folder, { recursive: true });
  const name = path.join(folder, `comparison-${comparison.createdAt.replace(/[:.]/g, '-')}`);
  await writeFile(`${name}.json`, `${JSON.stringify(comparison, null, 2)}\n`, { flag: 'wx' });
  await writeFile(`${name}.md`, comparisonMarkdown(comparison), { flag: 'wx' });
  console.log(`Saved ${name}.md and .json`);

  if (!comparison.comparable) {
    console.error('NOT COMPARABLE: the same live model did not write both. The saved file says why.');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
