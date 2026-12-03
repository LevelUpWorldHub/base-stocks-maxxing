/**
 * Research loop: gather -> evidence ledger -> bull -> bear -> red-team -> verify -> critic -> confidence.
 * Every sentence in the report is a claim that cites ledger facts; uncited or wrong claims are dropped
 * and listed separately. Output is research, not advice.
 */
import { createHash } from "node:crypto";
import type { Claim, Fact, PriceSeries, Provenance, RiskFlag, Token, VerifiedClaim } from "../types";
import { findToken, loadTokens, type TokenSet } from "../data/tokens";
import { snapshotNav } from "../data/nav";
import { summarize, type SignalSummary } from "../signals/indicators";
import { evaluate, type ModelReport } from "../signals/model";
import { backtest, type BacktestResult } from "../signals/backtest";
import { buildLedger } from "./ledger";
import { verifyClaims } from "./verify";
import { researchFlags } from "./critic";
import { extractJson, selectProvider, type LlmProvider, type Role } from "../llm/provider";

const RULES =
  'Reply ONLY with a JSON array of {"text": string, "cites": string[], "numeric"?: {"factId": string, "value": number}}. ' +
  "Cite only fact ids (F1, F2, ...) from the ledger. Never state a number that is not in the ledger. " +
  "No price targets, no trade advice, no claims about fundamentals or company rights.";

const SYSTEM: Record<Exclude<Role, "drafter">, string> = {
  bull: `You are the bull-case analyst for a tokenized stock on Base. Make the strongest case the evidence supports. ${RULES}`,
  bear: `You are the bear-case analyst for a tokenized stock on Base. Make the strongest case against, from the evidence. ${RULES}`,
  redteam: `You are the adversarial red-team critic. Attack both cases: find where they, or a naive reading of the data (units, multipliers, NAV semantics, sample size), would mislead. ${RULES}`,
};

export interface ResearchReport {
  symbol: string;
  name: string;
  generatedAt: string;
  provider: string;
  providerNote?: string;
  token: Token;
  tokenProvenance: Provenance;
  tokenFallbackReason?: string;
  series?: PriceSeries;
  signals?: SignalSummary;
  model?: ModelReport;
  modelSkipped?: string;
  backtest?: BacktestResult;
  ledger: Fact[];
  bull: VerifiedClaim[];
  bear: VerifiedClaim[];
  redteam: VerifiedClaim[];
  rejected: (VerifiedClaim & { from: string })[];
  flags: RiskFlag[];
  confidence: { score: number; components: { label: string; delta: number }[] };
  digest: string;
  disclaimer: string;
}

export const DISCLAIMER =
  "Research and education only. Not investment advice, not an offer or solicitation, and not a recommendation to acquire, hold or trade any tokenized stock. " +
  "Tokenized stocks are available only to eligible persons outside the United States and do not give rights (such as voting) in the underlying company beyond what the instrument provides. " +
  "This tool cannot place orders; any proposal is a simulated draft.";

async function ask(provider: LlmProvider, role: Exclude<Role, "drafter">, symbol: string, ledger: Fact[], prior?: unknown): Promise<Claim[]> {
  const user = JSON.stringify({ symbol, ledger, ...(prior ? { casesToAttack: prior } : {}) });
  const text = await provider.complete({ role, system: SYSTEM[role], user, context: { symbol, ledger, priorClaims: prior } });
  const parsed = extractJson<Claim[]>(text);
  return Array.isArray(parsed) ? parsed : [];
}

export function confidence(flags: RiskFlag[], verified: number, total: number) {
  const components: { label: string; delta: number }[] = [{ label: "base", delta: 0.7 }];
  const has = (c: string) => flags.some((f) => f.code === c);
  if (has("EXAMPLE_DATA")) components.push({ label: "example data", delta: -0.4 });
  if (has("NO_PRICE_HISTORY")) components.push({ label: "no price history", delta: -0.25 });
  if (has("SHORT_HISTORY")) components.push({ label: "short history", delta: -0.15 });
  if (has("MODEL_NOT_SIGNIFICANT")) components.push({ label: "model not significant", delta: -0.1 });
  const otherWarns = flags.filter((f) => f.severity === "warn" && !["SHORT_HISTORY", "MODEL_NOT_SIGNIFICANT", "NO_PRICE_HISTORY"].includes(f.code)).length;
  if (otherWarns) components.push({ label: `${otherWarns} other warning(s)`, delta: -0.05 * otherWarns });
  const rejected = total - verified;
  if (rejected) components.push({ label: `${rejected} rejected claim(s)`, delta: -0.03 * rejected });
  const raw = components.reduce((a, c) => a + c.delta, 0);
  return { score: Math.round(Math.min(0.9, Math.max(0.05, raw)) * 100) / 100, components };
}

export interface ResearchOptions {
  provider?: LlmProvider;
  tokens?: TokenSet & { fallbackReason?: string };
  series?: PriceSeries;
  now?: Date;
}

export async function research(query: string, o: ResearchOptions = {}): Promise<ResearchReport> {
  const now = o.now ?? new Date();
  const choice = o.provider ? { provider: o.provider, note: undefined } : selectProvider();
  const set = o.tokens ?? (await loadTokens());
  const token = findToken(set, query);
  if (!token) throw new Error(`unknown tokenized stock: ${query}`);

  const series = o.series ?? snapshotNav(token.symbol);
  const signals = series ? summarize(series.points) : undefined;
  const ev = series ? evaluate(series.points) : undefined;
  const model = ev && !("insufficient" in ev) ? ev : undefined;
  const modelSkipped = ev && "insufficient" in ev ? `model skipped: ${ev.rows} rows < ${ev.needed}` : series ? undefined : "model skipped: no price history";
  const bt = model ? backtest(model) : undefined;

  const ledger = buildLedger({ token, tokenSource: set.provenance.kind, series, signals, model, now });
  const p = choice.provider;
  const bullV = verifyClaims(await ask(p, "bull", token.symbol, ledger), ledger);
  const bearV = verifyClaims(await ask(p, "bear", token.symbol, ledger), ledger);
  const prior = { bull: bullV.filter((v) => v.ok).map((v) => v.claim), bear: bearV.filter((v) => v.ok).map((v) => v.claim) };
  const redV = verifyClaims(await ask(p, "redteam", token.symbol, ledger, prior), ledger);

  const all = [...bullV, ...bearV, ...redV];
  const rejected = [
    ...bullV.filter((v) => !v.ok).map((v) => ({ ...v, from: "bull" })),
    ...bearV.filter((v) => !v.ok).map((v) => ({ ...v, from: "bear" })),
    ...redV.filter((v) => !v.ok).map((v) => ({ ...v, from: "redteam" })),
  ];
  const flags = researchFlags(ledger);
  const conf = confidence(flags, all.filter((v) => v.ok).length, all.length);
  const body = {
    symbol: token.symbol,
    ledger,
    bull: bullV.filter((v) => v.ok),
    bear: bearV.filter((v) => v.ok),
    redteam: redV.filter((v) => v.ok),
    flags,
  };
  const digest = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return {
    symbol: token.symbol,
    name: token.name,
    generatedAt: now.toISOString(),
    provider: p.name,
    providerNote: choice.note,
    token: { ...token, description: token.description?.slice(0, 280) },
    tokenProvenance: set.provenance,
    tokenFallbackReason: set.fallbackReason,
    series,
    signals,
    model,
    modelSkipped,
    backtest: bt,
    ledger,
    bull: body.bull,
    bear: body.bear,
    redteam: body.redteam,
    rejected,
    flags,
    confidence: conf,
    digest,
    disclaimer: DISCLAIMER,
  };
}
