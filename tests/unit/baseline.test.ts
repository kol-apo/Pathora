import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { baselineMessages, compareWithBaseline, comparisonMarkdown } from '@/lib/ai/baseline';
import { SYSTEM_PROMPT } from '@/lib/ai/prompt';
import { generateMockMatch } from '@/lib/ai/providers/mock';
import type { DiscoveryProvider } from '@/lib/ai/provider';
import { describeAnswers } from '@/lib/discovery/questions';
import { DiscoveryAnswersSchema } from '@/lib/discovery/validation';

const answers = DiscoveryAnswersSchema.parse(JSON.parse(readFileSync('scripts/data/sample-answers.json', 'utf8')));
const env = {
  AI_PROVIDER: 'openai-compatible',
  AI_BASE_URL: 'https://model.invalid/v1',
  AI_MODEL: 'some-model',
  AI_API_KEY: 'not-a-real-key',
};
const live: DiscoveryProvider = {
  name: 'model.invalid',
  model: 'some-model',
  generate: async () => ({ result: generateMockMatch(answers), retryCount: 0 }),
};
const plain = async () => 'Become a software engineer.';

describe('comparing with a plain response', () => {
  test('the plain question has the same answers and none of Pathora’s prompt', () => {
    const messages = baselineMessages(answers);
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('user');
    expect(messages[0].content).toContain(describeAnswers(answers));
    expect(messages[0].content).not.toContain(SYSTEM_PROMPT.slice(0, 40));
    expect(messages[0].content).not.toMatch(/pathora|JSON|Entrepreneurship, Technology/i);
  });

  test('is comparable when the same live model wrote both', async () => {
    const c = await compareWithBaseline(answers, { env, provider: live, complete: plain });
    expect(c.comparable).toBe(true);
    const text = comparisonMarkdown(c);
    expect(text).toContain('Become a software engineer.');
    expect(text).toContain('Verified resources are not part of this comparison');
    expect(text).not.toContain('NOT COMPARABLE');
  });

  test('is not comparable when Pathora fell back to its offline matcher, and says so', async () => {
    const failing = { ...live, generate: async () => Promise.reject(new Error('rate limited')) };
    const c = await compareWithBaseline(answers, { env, provider: failing, complete: plain });
    expect(c.comparable).toBe(false);
    const text = comparisonMarkdown(c);
    expect(text).toContain('NOT COMPARABLE');
    expect(text).toContain('offline matcher, NOT the live model');
    expect(text).toContain('rate limited');
  });

  test('is not comparable when the plain request fails, is empty, or there is no model', async () => {
    const failed = await compareWithBaseline(answers, { env, provider: live, complete: async () => Promise.reject(new Error('down')) });
    const empty = await compareWithBaseline(answers, { env, provider: live, complete: async () => '  ' });
    const none = await compareWithBaseline(answers, { env: { AI_PROVIDER: 'mock' } });
    expect([failed.comparable, empty.comparable, none.comparable]).toEqual([false, false, false]);
    expect(comparisonMarkdown(failed)).toContain('**No response.** down');
    expect(comparisonMarkdown(none)).toContain('No live model is set up');
  });

  test('nothing saved contains the key', async () => {
    const c = await compareWithBaseline(answers, { env, provider: live, complete: plain });
    expect(JSON.stringify(c) + comparisonMarkdown(c)).not.toContain(env.AI_API_KEY);
  });
});
