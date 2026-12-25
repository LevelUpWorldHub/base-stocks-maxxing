"use client";

import { useEffect, useMemo, useState } from "react";
import type { ResearchReport } from "@/lib/agent/research";
import type { LedgerEntry, Proposal } from "@/lib/approval/proposal";
import type { Fact, RiskFlag, VerifiedClaim } from "@/lib/types";
import { sma } from "@/lib/signals/indicators";
import Chart from "./Chart";
import { getApprover, hashIntentBrowser } from "./signer";

interface TokenRow {
  symbol: string;
  name: string;
  multiplier: number;
  hasNavHistory: boolean;
}

const pct = (x?: number) => (x === undefined || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(1)}%`);
const sevBadge: Record<string, string> = { block: "b-red", warn: "b-amber", info: "b-gray" };

function Cites({ ids }: { ids: string[] }) {
  return (
    <>
      {ids.map((c) => (
        <a key={c} href={`#fact-${c}`} className="cite">
          [{c}]
        </a>
      ))}
    </>
  );
}

function Claims({ title, items, tone }: { title: string; items: VerifiedClaim[]; tone: string }) {
  return (
    <div className="panel">
      <h3>
        <span className={`badge ${tone}`}>{title}</span> <span className="muted small">{items.length} verified claim(s)</span>
      </h3>
      <ul className="claims">
        {items.map((v, i) => (
          <li key={i}>
            {v.claim.text}
            <Cites ids={v.claim.cites} />
          </li>
        ))}
        {!items.length && <li className="muted">No claim the evidence supports.</li>}
      </ul>
    </div>
  );
}

function Flags({ flags }: { flags: RiskFlag[] }) {
  return (
    <div className="grid" style={{ gap: 6 }}>
      {flags.map((f, i) => (
        <div key={i} className={`flag ${f.severity}`}>
          <span className={`badge ${sevBadge[f.severity]}`}>{f.severity.toUpperCase()}</span> <b className="small">{f.code}</b> — {f.text}
          <Cites ids={f.cites} />
        </div>
      ))}
    </div>
  );
}

function LedgerTable({ ledger }: { ledger: Fact[] }) {
  return (
    <table>
      <thead>
        <tr>
          <th>id</th>
          <th>fact</th>
          <th>value</th>
          <th>source</th>
        </tr>
      </thead>
      <tbody>
        {ledger.map((f) => (
          <tr key={f.id} id={`fact-${f.id}`}>
            <td className="mono">{f.id}</td>
            <td>{f.key}</td>
            <td className="mono">{String(f.value)}</td>
            <td className="small">
              <span className={`badge ${f.provenance === "example" ? "b-red" : f.provenance === "computed" ? "b-gray" : "b-blue"}`}>{f.provenance.toUpperCase()}</span>{" "}
              {f.source.startsWith("http") ? (
                <a href={f.source.split(" ")[0]} target="_blank" rel="noreferrer">
                  {f.source}
                </a>
              ) : (
                <span className="muted">{f.source}</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ProposalCard({ p, onCorrect, onApprove, busy }: { p: Proposal; onCorrect: () => void; onApprove: (mode: "sign" | "nosig" | "tamper") => void; busy: boolean }) {
  const blocks = p.checks.filter((c) => c.severity === "block");
  const canCorrect = blocks.some((c) => c.code === "MULTIPLIER_MISMATCH" || c.code === "SHARE_MATH");
  return (
    <div className="panel" style={{ borderColor: p.status === "blocked" ? "#ef4f5f88" : p.status === "approved" ? "#2fbf7188" : undefined }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3>
          Simulated rebalance · r{p.intent.revision} · <span className={`status-${p.status}`}>{p.status.replace("_", " ").toUpperCase()}</span>
        </h3>
        <span className="badge b-blue">execution: NONE</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>symbol</th>
            <th>side</th>
            <th>paper USD</th>
            <th>token units</th>
            <th>assumed multiplier</th>
            <th>share-equivalent</th>
          </tr>
        </thead>
        <tbody>
          {p.intent.lines.map((l, i) => (
            <tr key={i}>
              <td>{l.symbol}</td>
              <td>{l.side}</td>
              <td>{l.paperNotionalUsd}</td>
              <td className="mono">{l.tokenUnits}</td>
              <td className="mono" style={{ color: blocks.some((b) => b.code === "MULTIPLIER_MISMATCH") ? "var(--red)" : undefined }}>
                {l.assumedMultiplier}
              </td>
              <td className="mono">{l.shareEquivalent}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: 8 }}>
        <Flags flags={p.checks.filter((c) => c.severity === "block")} />
      </div>
      <p className="mono muted" style={{ margin: "8px 0" }}>
        intent sha256: {p.intentHash}
      </p>
      <p className="small muted" style={{ margin: "4px 0" }}>
        {p.history.join(" → ")}
      </p>
      <div className="row">
        {p.status === "blocked" && canCorrect && (
          <button className="warn" onClick={onCorrect} disabled={busy}>
            Apply ledger multiplier (new revision)
          </button>
        )}
        {p.status === "pending_approval" && (
          <>
            <button onClick={() => onApprove("sign")} disabled={busy}>
              Sign approval (Ed25519)
            </button>
            <button className="secondary" onClick={() => onApprove("nosig")} disabled={busy}>
              Try without signature
            </button>
            <button className="secondary" onClick={() => onApprove("tamper")} disabled={busy}>
              Try tampered intent
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [tokenSource, setTokenSource] = useState("");
  const [q, setQ] = useState("SNDKc");
  const [report, setReport] = useState<ResearchReport | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const say = (m: string) => setLog((l) => [`${new Date().toLocaleTimeString()} ${m}`, ...l].slice(0, 30));

  useEffect(() => {
    fetch("/api/tokens")
      .then((r) => r.json())
      .then((d) => {
        setTokens(d.tokens);
        setTokenSource(d.provenance.label + (d.fallbackReason ? ` (${d.fallbackReason})` : ""));
      })
      .catch(() => setErr("could not load tokens"));
  }, []);

  async function run(symbol = q) {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch(`/api/research?symbol=${encodeURIComponent(symbol)}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setReport(d);
      setQ(d.symbol);
      say(`research ${d.symbol}: ${d.bull.length + d.bear.length + d.redteam.length} verified claims, ${d.rejected.length} rejected, confidence ${d.confidence.score}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function draft() {
    if (!report) return;
    setBusy(true);
    try {
      const r = await fetch("/api/proposals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: report.symbol }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setProposals((ps) => [d.proposal, ...ps]);
      say(`drafted r1 for ${report.symbol}: ${d.proposal.status}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function correct(p: Proposal) {
    setBusy(true);
    try {
      const r = await fetch("/api/proposals/correct", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proposal: p }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setProposals((ps) => [d.proposal, ...ps.map((x) => (x.intentHash === p.intentHash ? { ...x, status: "superseded" as const } : x))]);
      say(`r${d.proposal.intent.revision}: multiplier corrected, new hash ${d.proposal.intentHash.slice(0, 12)}…, status ${d.proposal.status}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function approve(p: Proposal, mode: "sign" | "nosig" | "tamper") {
    setBusy(true);
    try {
      let signature: string | undefined;
      let publicKeyRaw: string | undefined;
      let approver = "human-approver";
      let body: Proposal = p;
      if (mode !== "nosig") {
        const local = await hashIntentBrowser(p.intent);
        if (local !== p.intentHash) throw new Error("hash shown does not match the intent; refusing to sign");
        let a;
        try {
          a = await getApprover();
        } catch {
          throw new Error("This browser lacks WebCrypto Ed25519. Use a current Chrome/Edge/Firefox/Safari, or run `npm run demo` in a terminal.");
        }
        approver = a.id;
        publicKeyRaw = a.publicKeyRaw;
        signature = await a.sign(p.intentHash);
        say(`signed ${p.intentHash.slice(0, 12)}… with browser Ed25519 key ${publicKeyRaw.slice(0, 10)}… (hash recomputed in browser ✓)`);
      }
      if (mode === "tamper") {
        // edit the payload after signing, keep the old hash: server must refuse
        body = { ...p, intent: { ...p.intent, lines: p.intent.lines.map((l) => ({ ...l, paperNotionalUsd: l.paperNotionalUsd * 4 })) } };
      }
      const r = await fetch("/api/approve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposal: body, approver, publicKeyRaw, signature, intentHash: p.intentHash }),
      });
      const d = await r.json();
      if (d.ok) {
        setLedger((l) => [d.entry, ...l]);
        setProposals((ps) => ps.map((x) => (x.intentHash === p.intentHash ? { ...x, status: "approved" } : x)));
        say(`APPROVED (simulated): recorded to local ledger. ${d.entry.note}`);
      } else {
        say(`REFUSED: ${d.reason ?? d.error}`);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const chart = useMemo(() => {
    if (!report?.series) return null;
    const c = report.series.points.map((p) => p.close);
    const s10 = sma(c, 10).map((v) => (Number.isFinite(v) ? v : null));
    const s30 = sma(c, 30).map((v) => (Number.isFinite(v) ? v : null));
    return {
      labels: report.series.points.map((p) => p.t),
      lines: [
        { label: "NAV", color: "#7aa2ff", values: c },
        { label: "SMA10", color: "#2fbf71", values: s10, dashed: true },
        { label: "SMA30", color: "#f0b429", values: s30, dashed: true },
      ],
    };
  }, [report]);

  const quick = tokens.filter((t) => t.hasNavHistory).map((t) => t.symbol);

  return (
    <main>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <div>
          <h1>Base Stocks Research</h1>
          <div className="muted small">Agentic critical analysis for tokenized stocks on Base · Stocks Maxxing Season · Agentic Stock Finance</div>
        </div>
        <div className="row">
          <span className="badge b-green">READ-ONLY DATA</span>
          <span className="badge b-amber">SIMULATED DRAFTS ONLY</span>
          <span className="badge b-red">NO TRADING · NO WALLET</span>
        </div>
      </div>

      <div className="banner small" style={{ marginBottom: 14 }}>
        This tool researches and critiques. It cannot place orders: there is no wallet, no transaction code and no order API. Tokenized stocks are available only to eligible
        persons outside the United States. Not investment advice.
      </div>

      <div className="panel" style={{ marginBottom: 14 }}>
        <div className="row">
          <input list="tok" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ticker, e.g. SNDKc" onKeyDown={(e) => e.key === "Enter" && run()} />
          <datalist id="tok">
            {tokens.map((t) => (
              <option key={t.symbol} value={t.symbol}>
                {t.name}
              </option>
            ))}
          </datalist>
          <button onClick={() => run()} disabled={busy}>
            {busy ? "Working…" : "Research"}
          </button>
          {quick.map((s) => (
            <button key={s} className="secondary" onClick={() => run(s)} disabled={busy}>
              {s}
            </button>
          ))}
        </div>
        <div className="muted small" style={{ marginTop: 6 }}>
          Token data: {tokenSource || "loading…"} · {tokens.length} tokens with supply
        </div>
        {err && <p style={{ color: "var(--red)" }}>{err}</p>}
      </div>

      {report && (
        <>
          <div className="grid g2" style={{ marginBottom: 14 }}>
            <div className="panel">
              <h2>
                {report.symbol} · {report.name}
              </h2>
              <div className="kv">
                <span className="muted">multiplier</span>
                <span className="mono">{report.token.multiplier ?? 1}</span>
                <span className="muted">NAV (reference)</span>
                <span className="mono">
                  {report.token.nav_price ?? "n/a"} <span className="muted">updated {report.token.nav_price_updated_at ?? "n/a"}</span>
                </span>
                <span className="muted">total supply</span>
                <span className="mono">{report.token.total_supply ?? "n/a"} token units</span>
                <span className="muted">contract</span>
                <span className="mono">{report.token.contract_address}</span>
                <span className="muted">analyst</span>
                <span>
                  {report.provider} {report.providerNote && <span className="muted">({report.providerNote})</span>}
                </span>
                <span className="muted">token source</span>
                <span className="small">{report.tokenProvenance.label}</span>
              </div>
              <div style={{ marginTop: 12 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <b>Evidence confidence</b>
                  <b>{Math.round(report.confidence.score * 100)}%</b>
                </div>
                <div className="meter">
                  <div style={{ width: `${report.confidence.score * 100}%` }} />
                </div>
                <div className="muted small">{report.confidence.components.map((c) => `${c.label} ${c.delta > 0 ? "+" : ""}${c.delta.toFixed(2)}`).join(" · ")}</div>
                <div className="muted small">How much the evidence supports any conclusion; not a buy/sell score.</div>
              </div>
            </div>
            <div className="panel">
              <h2>Risk flags (deterministic critic)</h2>
              <Flags flags={report.flags} />
            </div>
          </div>

          <div className="grid g3" style={{ marginBottom: 14 }}>
            <Claims title="BULL CASE" items={report.bull} tone="b-green" />
            <Claims title="BEAR CASE" items={report.bear} tone="b-red" />
            <Claims title="RED TEAM" items={report.redteam} tone="b-amber" />
          </div>

          {report.rejected.length > 0 && (
            <div className="panel" style={{ marginBottom: 14 }}>
              <h2>Rejected by the verifier (never shown as findings)</h2>
              <ul className="claims">
                {report.rejected.map((v, i) => (
                  <li key={i}>
                    <s className="muted">{v.claim.text}</s> <span className="badge b-red">{v.from}</span> <span className="small muted">{v.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid g2" style={{ marginBottom: 14 }}>
            <div className="panel">
              <h2>Signals · {report.series?.provenance.label ?? "no history"}</h2>
              {chart ? <Chart labels={chart.labels} lines={chart.lines} /> : <p className="muted">No NAV history for this token in this build; signals skipped rather than invented.</p>}
              {report.signals && (
                <div className="kv small">
                  <span className="muted">points</span>
                  <span>
                    {report.signals.n} ({report.signals.first} → {report.signals.last})
                  </span>
                  <span className="muted">total return</span>
                  <span>{pct(report.signals.returnTotal)}</span>
                  <span className="muted">annualised vol</span>
                  <span>{pct(report.signals.volAnnual)}</span>
                  <span className="muted">max drawdown</span>
                  <span>{pct(report.signals.maxDrawdown.mdd)}</span>
                  <span className="muted">trend</span>
                  <span>{report.signals.trend}</span>
                </div>
              )}
              <p className="muted small">{report.series?.measure}</p>
            </div>
            <div className="panel">
              <h2>Learned model · walk-forward logistic regression</h2>
              {report.model ? (
                <>
                  <div className="kv small">
                    <span className="muted">train / test</span>
                    <span>
                      {report.model.nTrain} / {report.model.nTest} (test from {report.model.testStart})
                    </span>
                    <span className="muted">accuracy</span>
                    <span>
                      {pct(report.model.accuracy)} (95% CI {pct(report.model.accuracyCI95[0])}–{pct(report.model.accuracyCI95[1])})
                    </span>
                    <span className="muted">baseline</span>
                    <span>{pct(report.model.baselineAccuracy)} (always predict majority class)</span>
                    <span className="muted">significant?</span>
                    <span>{report.model.significant ? <span className="badge b-green">yes</span> : <span className="badge b-amber">no — treat as noise</span>}</span>
                    <span className="muted">latest P(up)</span>
                    <span>{report.model.lastProbUp?.toFixed(2)}</span>
                  </div>
                  {report.backtest && (
                    <>
                      <Chart
                        height={160}
                        labels={report.backtest.equity.map((e) => e.t)}
                        lines={[
                          { label: "model (paper)", color: "#7aa2ff", values: report.backtest.equity.map((e) => e.strategy) },
                          { label: "buy & hold", color: "#8b93a7", values: report.backtest.equity.map((e) => e.buyHold), dashed: true },
                        ]}
                      />
                      <div className="small">
                        Out-of-sample paper backtest: model {pct(report.backtest.strategyReturn)} vs buy-and-hold {pct(report.backtest.buyHoldReturn)}; max DD {pct(report.backtest.strategyMaxDD)} vs{" "}
                        {pct(report.backtest.buyHoldMaxDD)}; {report.backtest.switches} switches at {report.backtest.costBps} bps.
                      </div>
                      <ul className="small muted">
                        {report.backtest.caveats.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              ) : (
                <p className="muted">{report.modelSkipped}</p>
              )}
            </div>
          </div>

          <div className="panel" style={{ marginBottom: 14 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2>Approval queue · human-in-the-loop</h2>
              <button onClick={draft} disabled={busy}>
                Draft simulated rebalance for {report.symbol}
              </button>
            </div>
            <p className="muted small">
              The agent may only draft. A draft must pass the critic, then a human must sign the exact intent hash with Ed25519. Approval appends to a local simulated ledger; nothing is
              sent anywhere.
            </p>
            <div className="grid" style={{ gap: 10 }}>
              {proposals
                .filter((p) => p.status !== "superseded")
                .map((p) => (
                  <ProposalCard key={p.intentHash} p={p} busy={busy} onCorrect={() => correct(p)} onApprove={(m) => approve(p, m)} />
                ))}
              {!proposals.length && <p className="muted">No drafts yet.</p>}
            </div>
          </div>

          <div className="grid g2" style={{ marginBottom: 14 }}>
            <div className="panel">
              <h2>Simulated ledger</h2>
              {ledger.length ? (
                <ul className="claims">
                  {ledger.map((e) => (
                    <li key={e.intentHash}>
                      <span className="badge b-green">SIMULATED</span> r{e.revision} {e.lines.map((l) => `${l.side} ${l.shareEquivalent} sh-eq ${l.symbol}`).join(", ")} · by {e.approver} at{" "}
                      {e.approvedAt}
                      <div className="mono muted">{e.intentHash}</div>
                      <div className="small muted">{e.note}</div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Empty. Nothing has been approved.</p>
              )}
            </div>
            <div className="panel">
              <h2>Activity</h2>
              <div className="mono" style={{ maxHeight: 220, overflow: "auto" }}>
                {log.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            </div>
          </div>

          <div className="panel">
            <h2>Evidence ledger · every claim above cites these ids</h2>
            <LedgerTable ledger={report.ledger} />
            <p className="muted small">report digest {report.digest}</p>
          </div>
        </>
      )}

      <footer>
        {report?.disclaimer ??
          "Research and education only. Not investment advice. Tokenized stocks are available only to eligible persons outside the United States. This tool cannot place orders."}
        <br />
        Data: Base Tokenized Stocks API (read-only, no key) and Chainlink NAV feeds on Base read with eth_call. Built for Base Stocks Maxxing Season.
      </footer>
    </main>
  );
}
