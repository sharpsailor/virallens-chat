import { Answer, SYSTEM } from './answer.js';
import { env } from './env.js';
import { log } from './log.js';

/** Carries only the HTTP status: provider error bodies can echo the prompt (= document text). */
export class LlmError extends Error {
  constructor(public status: number) {
    super(`LLM request failed [${status}]`);
    this.name = 'LlmError';
  }
}

const FORMAT = `Reply with ONLY a JSON object, no other text:
{"answerable": boolean, "answer": string, "citations": [{"source": "S1", "quote": string}]}`;

/** Parses the model's reply. Anything that isn't the expected shape is null (= no verifiable answer). */
export function parseAnswer(text: unknown): Answer | null {
  if (typeof text !== 'string') return null;
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1); // tolerates ``` fences and chatter
  try {
    return Answer.parse(JSON.parse(json));
  } catch {
    return null;
  }
}

const TIMEOUT_MS = 120_000; // free models are slow; still well inside the 300 s function limit
const FIRST_TIMEOUT_MS = 60_000; // with a fallback to turn to, don't keep the user waiting as long
const unreachable = (): never => {
  throw new LlmError(504); // network error, timeout or broken response
};

type Api = { key: string; url: string; model: string };

/** One call to an OpenAI-compatible chat API. The model gets no tools. Its output is untrusted and checked by verify(). */
async function complete({ key, url, model }: Api, userMessage: string, timeout: number): Promise<Answer | null> {
  if (!key) throw new LlmError(503);
  const res = await fetch(`${url}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(timeout), // covers reading the body too
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 4000,
      response_format: { type: 'json_object' },
      // OpenRouter routing: by default only providers that don't retain/train on prompts. Other APIs reject the field.
      ...(url.includes('openrouter.ai') && { provider: { data_collection: env.LLM_DATA_COLLECTION } }),
      messages: [
        { role: 'system', content: `${SYSTEM}\n\n${FORMAT}` },
        { role: 'user', content: userMessage },
      ],
    }),
  }).catch(unreachable);
  if (!res.ok) throw new LlmError(res.status);
  // the headers can arrive in time and the answer not: that must be the same failure, not a crash
  const body = (await res.json().catch(unreachable)) as { choices?: { message?: { content?: unknown } }[] };
  return parseAnswer(body.choices?.[0]?.message?.content);
}

/**
 * Asks the first model (OpenRouter by default; Groq, Ollama, vLLM also work via LLM_BASE_URL). Only if it
 * is out of quota or unavailable, and a fallback key is set, asks the fallback. A reply the checks reject is not retried.
 */
export async function ask(userMessage: string): Promise<Answer | null> {
  const first = { key: env.LLM_API_KEY, url: env.LLM_BASE_URL, model: env.LLM_MODEL };
  if (!env.LLM_FALLBACK_API_KEY) return complete(first, userMessage, TIMEOUT_MS);
  try {
    return await complete(first, userMessage, FIRST_TIMEOUT_MS);
  } catch (e) {
    // Only for "can't serve you now" (quota, credit, outage, timeout). Any other 4xx, e.g. no provider
    // meets the data policy, must not send the passages somewhere with looser terms.
    if (!(e instanceof LlmError) || !(e.status === 402 || e.status === 429 || e.status >= 500)) throw e;
    log('llm fallback', { status: e.status, model: env.LLM_FALLBACK_MODEL });
    return complete({ key: env.LLM_FALLBACK_API_KEY, url: env.LLM_FALLBACK_BASE_URL, model: env.LLM_FALLBACK_MODEL }, userMessage, TIMEOUT_MS);
  }
}
