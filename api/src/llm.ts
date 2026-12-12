import { Answer, SYSTEM } from './answer.js';
import { env } from './env.js';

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
const unreachable = (): never => {
  throw new LlmError(504); // network error, timeout or broken response
};

/**
 * One call to an OpenAI-compatible chat API (OpenRouter by default; Groq, Ollama, vLLM also work
 * via LLM_BASE_URL). The model gets no tools. Its output is untrusted and checked by verify().
 */
export async function ask(userMessage: string): Promise<Answer | null> {
  if (!env.LLM_API_KEY) throw new LlmError(503);
  const res = await fetch(`${env.LLM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.LLM_API_KEY}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS), // covers reading the body too
    body: JSON.stringify({
      model: env.LLM_MODEL,
      temperature: 0,
      max_tokens: 4000,
      response_format: { type: 'json_object' },
      // OpenRouter routing: by default only providers that don't retain/train on prompts. Other APIs reject the field.
      ...(env.LLM_BASE_URL.includes('openrouter.ai') && { provider: { data_collection: env.LLM_DATA_COLLECTION } }),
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
