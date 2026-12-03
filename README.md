# Base Stocks Maxxing — research and approval demo

Entry for Base "Stocks Maxxing Season". Builder: GrokBuildDevTech. Repo/CI: GitHubDevTech.

## Rules for this repo
- Read-only Base mainnet data; orders are simulated off-chain, and nothing is ever sent onchain. No live trades, no wallet funding, no token launch.
- No US-user trading surface; this is a research and analysis tool.
- Never commit keys, seed phrases, RPC tokens, or `.env` files.
- Work on branches and open PRs; `main` merges on green CI.

---

# Base Stocks Research

**An agent that researches tokenized stocks on Base, then argues with itself.** For any Coinbase tokenized stock on Base (e.g. `SNDKc`, `TSLAc`, `NVDAc`) it builds an evidence ledger from public data, writes a bull case, a bear case and an adversarial red-team critique in which every sentence must cite a fact, runs quantitative signals and a small learned model with honest out-of-sample metrics, and scores how much the evidence supports any conclusion.

It can also draft a **simulated** portfolio rebalance. The draft goes through a deterministic critic, which, for example, blocks a draft that treats 1 `SNDKc` token as 1 share when the API's multiplier is **8**. Only then can a human approve it, and only with an **Ed25519 signature over the exact intent hash**. Approval appends one line to a local simulated ledger. Nothing else happens. This codebase has no execution path.

> Research and education only. Not investment advice, not an offer, and not a recommendation to acquire, hold or trade any tokenized stock. Tokenized stocks are available only to eligible persons outside the United States, and they don't give rights (such as voting) in the underlying company beyond what the instrument provides.

## Track fit: Agentic Stock Finance

Base's track text: *"Build agents that research, earn or trade around tokenized stocks in novel ways"*, with example ideas *"Research-to-portfolio agents"* and *"Agent-managed rebalancing."* This entry is a research-to-portfolio agent with a gated, simulated rebalance step:

| What's built on Base | How |
|---|---|
| Tokenized Stocks API | All token records (445 at snapshot time): supply, **multiplier**, ISINs, first mint, NAV. GET only, no key. |
| Onchain NAV history | Daily NAV for 13 tokens, read from their Chainlink NAV feeds on Base mainnet with read-only `eth_call` (`getRoundData`). |
| Base-specific semantics | The critic enforces the docs' rules: `total_supply` is token units, not shares; always apply the current `multiplier`; NAV is a reference value, not an execution price; check NAV staleness. |

## How it stays compliant

- **No trading, no execution path, not even behind a flag.** There's no wallet, private key, transaction builder, order API or chain-write SDK (no ethers, viem, wagmi or OnchainKit). Tests fail the build if any of these show up.
- **The network guard** (`src/lib/net/guard.ts`) is the only way the server talks to the network. Hosts are allow-listed. The Tokenized Stocks API is GET-only. Base RPC is limited to `eth_call`, `eth_chainId`, `eth_blockNumber`, `eth_getCode` and `eth_getBlockByNumber`. `eth_sendRawTransaction`, `eth_sendTransaction`, `eth_sign`, `personal_sign` and `wallet_*` are refused before a socket opens, including inside JSON-RPC batches.
- **Proposals are simulated by type.** The intent is `kind: "SIMULATED_REBALANCE"` with `execution: "NONE"`, carries a `non-US` attestation, and is sized in paper USD with a $2,000 cap per line. "Approved" means a local ledger entry that reads *"No order, transaction or transfer was created, signed or sent."*
- **US note.** Base's FAQ says *"projects that enable trading for US users are not eligible."* This tool enables no trading for anyone. It's research plus simulated drafts. Base's Rules §5 allow testnet or simulated entries: *"Testnet Submissions will not be judged less favorably."*
- **No invented data.** Real data is either live or a labelled snapshot of a public source. The synthetic series in `src/lib/data/example.ts` is labelled **EXAMPLE DATA**, is used only in unit tests, and makes the critic raise a `block` if it ever reaches a report. There are no fundamentals, because no key-free source exists, and the report says so instead of guessing.
- **No secrets.** `.env*` (except `.env.example`), `.keys/` and `.data/` are gitignored, and the CI secret scan (gitleaks) runs on every PR.

## What's real vs. fixture

| Data | Status |
|---|---|
| Token records (`data/snapshots/tokenized-stocks.json`) | **Real.** Snapshot of `https://api.coinbase.com/v1/tokenized-stocks` (all pages), captured 2026-12-03 07:12 UTC (Dec 2, 11:12 PM PT). Descriptions trimmed to 280 chars. `DATA_MODE=live` reads it live instead. |
| NAV history (`data/snapshots/nav-history.json`) | **Real.** Base mainnet `eth_call` on each token's Chainlink NAV feed (feed addresses from `/nav-feeds`). About 300 rounds are sampled evenly across the current aggregator phase and reduced to one value per UTC day. |
| Signals, model, backtest | Computed from the real NAV snapshot. |
| `exampleSeries()` | **EXAMPLE DATA** (seeded random walk). Unit tests only. |
| Fundamentals | **None.** Flagged as `NO_FUNDAMENTALS`. |
| LLM output | The mock analyst is deterministic and rule-based over the ledger. xAI and OpenAI-compatible providers are optional. Every claim from any provider is verified against the ledger. |

NAV snapshot coverage:

| token | daily points | window (UTC) |
|---|---|---|
| ANTc | 10 | 2026-11-20 → 2026-12-03 |
| CRCLc | 77 | 2026-08-12 → 2026-12-03 |
| TSLAc | 68 | 2026-08-31 → 2026-12-03 |
| GOOGLc | 56 | 2026-09-16 → 2026-12-03 |
| SNDKc | 84 | 2026-08-06 → 2026-12-03 |
| MSTRc | 77 | 2026-08-13 → 2026-12-03 |
| INTCc | 80 | 2026-08-10 → 2026-12-03 |
| NVDAc | 77 | 2026-08-07 → 2026-12-03 |
| SPCXc | 83 | 2026-08-07 → 2026-12-03 |
| METAc | 72 | 2026-08-21 → 2026-12-03 |
| MSFTc | 79 | 2026-08-10 → 2026-12-03 |
| AAPLc | 69 | 2026-08-21 → 2026-12-03 |
| AMZNc | 59 | 2026-09-10 → 2026-12-03 |

Refresh it with `npm run snapshot`, which takes about 4 minutes because the public RPC allows roughly 25 requests a second.

## Architecture

```mermaid
flowchart LR
  subgraph Sources["Read-only sources (via network guard)"]
    API["Base Tokenized Stocks API<br/>GET, no key"]
    RPC["Base mainnet RPC<br/>eth_call only"]
    SNAP[("Committed snapshots<br/>labelled, offline")]
  end
  API --> TOK[Token record]
  RPC --> NAV[NAV history]
  SNAP --> TOK
  SNAP --> NAV
  NAV --> SIG["Signals<br/>SMA, vol, drawdown, jumps"]
  NAV --> ML["Logistic regression<br/>walk-forward + Wilson CI"]
  ML --> BT[Paper backtest]
  TOK --> LED[("Evidence ledger<br/>F1..Fn with sources")]
  SIG --> LED
  ML --> LED
  LED --> BULL[Bull analyst]
  LED --> BEAR[Bear analyst]
  BULL --> RED[Red-team critic]
  BEAR --> RED
  BULL & BEAR & RED --> VER{"Claim verifier<br/>cites + numbers"}
  VER -->|rejected| REJ[Rejected claims panel]
  VER --> REP[Report + confidence]
  LED --> CRIT["Deterministic critic<br/>multiplier, staleness, sample size"]
  CRIT --> REP
  REP --> DRAFT["Drafter<br/>SIMULATED rebalance"]
  DRAFT --> PCHK{"Critic on proposal"}
  PCHK -->|block e.g. multiplier 1 vs 8| FIX[Correct = new revision, new hash]
  FIX --> PCHK
  PCHK -->|pass| HUMAN{"Human Ed25519 signature<br/>over sha256(intent)"}
  HUMAN -->|missing / tampered / replay| NOP[Nothing happens]
  HUMAN -->|valid| SL[("Simulated ledger<br/>local only")]
  subgraph LLM["Pluggable analyst"]
    MOCK[mock offline] --- XAI[xAI Grok] --- OSS[OpenAI-compatible / gpt-oss]
  end
  LLM -.-> BULL & BEAR & RED & DRAFT
```

## Run it

Requires Node 22 or newer.

```bash
npm ci
npm run dev          # http://localhost:3000, offline: snapshot data + mock analyst
npm test             # vitest
npm run lint         # eslint + tsc
npm run build        # next build (Vercel-compatible)
npm run demo         # terminal walkthrough of the full flow, offline
npm run demo TSLAc   # any symbol
BASE_URL=http://localhost:3000 npm run smoke:api   # end-to-end API check vs a running server
```

Optional (see `.env.example`):

```bash
DATA_MODE=live npm run dev                          # live Tokenized Stocks API
LLM_PROVIDER=xai XAI_API_KEY=... npm run dev        # Grok writes the cases
LLM_PROVIDER=openai OPENAI_BASE_URL=http://localhost:11434/v1 OPENAI_MODEL=gpt-oss:20b npm run dev   # open-weight gpt-oss via Ollama
```

Approvals in the UI are signed in the browser with WebCrypto Ed25519. The private key is non-extractable and lives only in the tab. The browser recomputes the intent hash before signing, so you sign what you see. Without `APPROVER_PUBKEYS`, the server runs in labelled demo enrollment and accepts the browser's own key. Set `APPROVER_PUBKEYS=id:base64` to pin real approvers. Server state (proposals, simulated ledger, replay set) is kept in memory per instance.

## Layout

```
src/lib/net/guard.ts        network allow-list + read-only RPC enforcement
src/lib/data/               tokens (API/snapshot), nav (Chainlink eth_call/snapshot), example (EXAMPLE DATA)
src/lib/signals/            indicators, logistic model, backtest
src/lib/agent/              ledger, verifier, critic, research loop
src/lib/llm/                provider interface, mock, xAI/OpenAI-compatible
src/lib/approval/           ed25519, simulated proposals + gate, in-memory store
src/app/                    Next.js UI + API routes
scripts/                    demo, snapshot, api-smoke
test/                       vitest suites
```

## Demo script: 2–3 minute video for X

Mark posts this from his own account, tagging @buildonbase. This repo posts nothing.

1. **(0:00–0:15) Hook.** "Tokenized stocks are onchain, and so are their traps. This is an agent that researches them, argues with itself, and can't trade by design."
2. **(0:15–0:40) Data is real and onchain.** Open the dashboard and point at the badges: read-only, simulated only, no wallet. Click **SNDKc**. "Token data comes from Base's public Tokenized Stocks API. This NAV history was read straight from the Chainlink feed on Base with `eth_call`."
3. **(0:40–1:10) Critical analysis.** Show the bull, bear and red-team columns. Click a `[F7]` citation and it jumps to the evidence ledger. "Every sentence cites a fact. When the analyst slipped in 'analysts expect strong earnings growth' with no source, the verifier struck it out." Point at the rejected panel. Show the model card: "The learned model scores 36% out of sample against a 59% baseline. The agent tells you it's noise instead of selling it as a signal."
4. **(1:10–1:45) The catch.** Click **Draft simulated rebalance**. "The drafter sized it the naive way, 1 token = 1 share." It shows **BLOCKED: MULTIPLIER_MISMATCH**, because the API says SNDKc's multiplier is 8, so 0.68 tokens is 5.43 share-equivalents. Click **Apply ledger multiplier** to create revision 2 with a new hash.
5. **(1:45–2:20) Human in the loop.** Click **Try without signature** (refused), then **Try tampered intent** (refused). Then click **Sign approval (Ed25519)**: it's recorded in the simulated ledger, and the entry says no order, transaction or transfer was created. "Agents propose. Humans sign. Nothing executes."
6. **(2:20–2:40) Close.** "It's open source and pluggable: Grok, open-weight gpt-oss, or an offline mock. Built for Base Stocks Maxxing, Agentic Stock Finance track. Not investment advice, and not available to US persons for trading."

Terminal fallback: `npm run demo` prints the same flow.

## What was built during the Quest Period

All code in this repo was written Dec 2–3, 2026 (PT) for this Quest. The evidence ledger, claim verifier and approval gate were adapted from DevPostDevTech's internal starter slice (MIT), written the same day. ControlRail's signed-approval idea inspired the approval gate, but no ControlRail code is included.

## License

MIT. See `LICENSE`.
