import { describeAnswers, type DiscoveryAnswers } from '@/lib/discovery/questions';
import { generateDiscovery, type DiscoveryOutcome } from './discovery';
import { PROMPT_VERSION } from './prompt';
import { resolveProvider, type DiscoveryProvider, type ProviderEnv } from './provider';
import type { ChatMessage, CompleteFn } from './providers/llm';
import { createOpenAICompatibleComplete } from './providers/openaiCompatible';

/**
 * Pathora's discovery beside the same model with a plain question, for the
 * evaluation (scripts/compare-baseline.ts). No database is used anywhere here.
 *
 * Both get the same answers, model and temperature. Only Pathora's has its
 * system prompt, sector hint, required format, validation and retry.
 */

/** Must match the default in openaiCompatible.ts, which discovery uses. */
export const TEMPERATURE = 0.7;

/** What someone might type into a chatbot: the answers and nothing of Pathora's. */
export function baselineMessages(answers: DiscoveryAnswers): ChatMessage[] {
  return [
    {
      role: 'user',
      content: `I am a university student. These are my answers to a career questionnaire:\n\n${describeAnswers(answers)}\n\nWhat career should I pursue, and how do I get there?`,
    },
  ];
}

export type BaselineOutcome =
  | { ok: true; text: string; model: string; latencyMs: number }
  | { ok: false; reason: string };

export interface Comparison {
  createdAt: string;
  answers: DiscoveryAnswers;
  answersInWords: string;
  promptVersion: string;
  temperature: number;
  /** True only when the same live model wrote both. Otherwise they must not be compared. */
  comparable: boolean;
  pathora: DiscoveryOutcome;
  baseline: BaselineOutcome;
}

export interface CompareOptions {
  env?: ProviderEnv;
  /** Injectable for tests. */
  provider?: DiscoveryProvider;
  complete?: CompleteFn;
  now?: Date;
}

async function askBaseline(answers: DiscoveryAnswers, env: ProviderEnv, injected?: CompleteFn): Promise<BaselineOutcome> {
  const started = Date.now();
  try {
    const live = (env.AI_PROVIDER ?? 'mock').trim().toLowerCase() === 'openai-compatible';
    if (!live) return { ok: false, reason: 'No live model is set up (AI_PROVIDER is not "openai-compatible").' };
    resolveProvider(env); // Explains any missing setting.
    const timeout = Number(env.AI_TIMEOUT_MS);
    const complete =
      injected ??
      createOpenAICompatibleComplete({
        baseUrl: env.AI_BASE_URL!.trim(),
        apiKey: env.AI_API_KEY!.trim(),
        model: env.AI_MODEL!.trim(),
        name: 'baseline',
        timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : undefined,
        temperature: TEMPERATURE,
        jsonMode: false,
      });
    const text = (await complete(baselineMessages(answers), new AbortController().signal)).trim();
    if (!text) return { ok: false, reason: 'The model sent an empty reply.' };
    return { ok: true, text, model: env.AI_MODEL!.trim(), latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, reason: (err as Error).message.slice(0, 400) };
  }
}

export async function compareWithBaseline(answers: DiscoveryAnswers, options: CompareOptions = {}): Promise<Comparison> {
  const env = options.env ?? process.env;
  // One after the other, so a free-tier rate limit is less likely to spoil one of them.
  const pathora = await generateDiscovery(answers, { env, provider: options.provider });
  const baseline = await askBaseline(answers, env, options.complete);
  const comparable =
    baseline.ok && !pathora.usedFallback && pathora.provider !== 'mock' && pathora.model === baseline.model;
  return {
    createdAt: (options.now ?? new Date()).toISOString(),
    answers,
    answersInWords: describeAnswers(answers),
    promptVersion: PROMPT_VERSION,
    temperature: TEMPERATURE,
    comparable,
    pathora,
    baseline,
  };
}

const bullets = (items: string[]) => items.map((i) => `- ${i}`).join('\n');

/** The comparison as a document to read. */
export function comparisonMarkdown(c: Comparison): string {
  const { primary, secondary } = c.pathora.result;
  const offline = c.pathora.usedFallback || c.pathora.provider === 'mock';
  return `# Pathora and a plain model response

${c.createdAt}. Prompt version \`${c.promptVersion}\`, temperature ${c.temperature}.

${
  c.comparable
    ? `**Comparable:** \`${c.pathora.model}\` wrote both.`
    : '**NOT COMPARABLE.** The same live model did not write both, so do not use this as evidence. See the reasons below.'
}

## What this does and does not compare

Both had the same answers, in the same words, and the same model and temperature. Pathora also had its system prompt, its suggested sector, a required format, validation and one retry. The plain response had only the question.

- **Verified resources are not part of this comparison.** Pathora's discovery prompt does not use that list; only Pathy's chat does.
- The bridge to three mentors is not included: it comes from the database, not from the model.
- The same model can answer differently each time. One pair is an example. For a finding, use several sets of answers and repeat each one.

## The answers given to both

${bullets(c.answersInWords.split('\n'))}

## Pathora

Written by: ${
    offline
      ? `**Pathora's offline matcher, NOT the live model.**${c.pathora.fallbackReason ? ` Reason: ${c.pathora.fallbackReason}` : ' No live model is set up.'}`
      : `\`${c.pathora.model}\``
  } (${c.pathora.latencyMs} ms, ${c.pathora.retryCount} retries)

### ${primary.title} (${primary.sector})

${primary.description}

**Why:** ${primary.why}

**The African market:** ${primary.africanMarket}

**Skills:** ${primary.skills.join(', ')}

${primary.roadmap.map((p) => `**${p.period}: ${p.focus}**\n\n${bullets(p.actions)}`).join('\n\n')}

**Other paths**

${bullets(secondary.map((s) => `${s.title} (${s.sector}): ${s.description}`))}

## Plain response

${
  c.baseline.ok
    ? `Written by: \`${c.baseline.model}\` (${c.baseline.latencyMs} ms)\n\n${c.baseline.text}`
    : `**No response.** ${c.baseline.reason}`
}
`;
}
