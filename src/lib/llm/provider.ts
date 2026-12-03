/**
 * Pluggable LLM layer. Every provider returns text that must contain a JSON array of claims;
 * whatever it says is then checked by verifyClaims against the evidence ledger, so a model can
 * only add prose around facts, never new facts.
 *
 *  - mock   : deterministic offline analyst (default; tests + demo need no keys, no network)
 *  - xai    : xAI Grok via its OpenAI-compatible chat completions API (XAI_API_KEY)
 *  - openai : any OpenAI-compatible endpoint, e.g. open-weight gpt-oss served locally by
 *             Ollama / vLLM / LM Studio (OPENAI_BASE_URL, OPENAI_MODEL, optional OPENAI_API_KEY)
 */
import { guardedFetch } from "../net/guard";
import type { Fact } from "../types";
import { mockComplete } from "./mock";

export type Role = "bull" | "bear" | "redteam" | "drafter";

export interface CompletionRequest {
  role: Role;
  system: string;
  user: string;
  /** structured context so the offline mock does not need to parse prose */
  context: { symbol: string; ledger: Fact[]; priorClaims?: unknown };
}

export interface LlmProvider {
  name: string;
  offline: boolean;
  complete(req: CompletionRequest): Promise<string>;
}

export const mockProvider: LlmProvider = {
  name: "mock (deterministic, offline)",
  offline: true,
  complete: async (req) => mockComplete(req),
};

export function openAICompatible(opts: { name: string; baseUrl: string; model: string; apiKey?: string; fetchImpl?: typeof fetch }): LlmProvider {
  const base = opts.baseUrl.replace(/\/$/, "");
  const host = new URL(base).hostname;
  return {
    name: `${opts.name}:${opts.model}`,
    offline: false,
    async complete(req) {
      const res = await guardedFetch(
        `${base}/chat/completions`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) },
          body: JSON.stringify({
            model: opts.model,
            temperature: 0.2,
            messages: [
              { role: "system", content: req.system },
              { role: "user", content: req.user },
            ],
          }),
          signal: AbortSignal.timeout(120_000),
        },
        { llmHosts: [host], fetchImpl: opts.fetchImpl },
      );
      if (!res.ok) throw new Error(`${opts.name} HTTP ${res.status}`);
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return body.choices?.[0]?.message?.content ?? "";
    },
  };
}

export interface ProviderChoice {
  provider: LlmProvider;
  note?: string;
}

export function selectProvider(env: Record<string, string | undefined> = process.env): ProviderChoice {
  const want = (env.LLM_PROVIDER ?? "mock").toLowerCase();
  if (want === "xai") {
    if (!env.XAI_API_KEY) return { provider: mockProvider, note: "LLM_PROVIDER=xai but XAI_API_KEY is not set; using offline mock" };
    return { provider: openAICompatible({ name: "xai", baseUrl: env.XAI_BASE_URL ?? "https://api.x.ai/v1", model: env.XAI_MODEL ?? "grok-4", apiKey: env.XAI_API_KEY }) };
  }
  if (want === "openai") {
    return {
      provider: openAICompatible({
        name: "openai-compatible",
        baseUrl: env.OPENAI_BASE_URL ?? "http://localhost:11434/v1",
        model: env.OPENAI_MODEL ?? "gpt-oss:20b",
        apiKey: env.OPENAI_API_KEY,
      }),
    };
  }
  return { provider: mockProvider };
}

/** Pull the first JSON array/object out of model text. Returns undefined if none parses. */
export function extractJson<T>(text: string): T | undefined {
  const tryParse = (s: string): T | undefined => {
    try {
      return JSON.parse(s) as T;
    } catch {
      return undefined;
    }
  };
  const whole = tryParse(text.trim());
  if (whole !== undefined) return whole;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    const v = tryParse(fenced[1]);
    if (v !== undefined) return v;
  }
  // outermost structure: whichever bracket opens first
  const a = text.indexOf("[");
  const o = text.indexOf("{");
  const order = a !== -1 && (o === -1 || a < o) ? (["[", "]"] as const) : (["{", "}"] as const);
  const start = text.indexOf(order[0]);
  const end = text.lastIndexOf(order[1]);
  if (start === -1 || end <= start) return undefined;
  return tryParse(text.slice(start, end + 1));
}
