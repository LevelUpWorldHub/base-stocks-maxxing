export type SourceKind = "live" | "snapshot" | "example";

/** Every dataset carries provenance so the UI and report never pass off example data as real. */
export interface Provenance {
  kind: SourceKind;
  /** human label shown in UI, e.g. "LIVE: api.coinbase.com" or "EXAMPLE DATA (synthetic)" */
  label: string;
  url?: string;
  capturedAt?: string;
}

/** Record from the public Base Tokenized Stocks API (read-only reference data). */
export interface Token {
  contract_address: string;
  symbol: string;
  name: string;
  decimals: number;
  total_supply?: number;
  multiplier?: number;
  isin?: string;
  adgm_isin?: string;
  first_mint_date?: string;
  nav_price?: number | string;
  nav_price_updated_at?: string;
  description?: string;
  icon_url?: string;
}

export interface PricePoint {
  /** ISO date (UTC day) */
  t: string;
  close: number;
}

export interface PriceSeries {
  symbol: string;
  points: PricePoint[];
  provenance: Provenance;
  /** what the price is: onchain Chainlink NAV/reference value (not an execution price) */
  measure: string;
}

/** A citable fact in the evidence ledger. */
export interface Fact {
  id: string; // F1, F2 ...
  key: string;
  value: string | number;
  source: string; // URL or "computed:<fn>"
  provenance: SourceKind | "computed";
}

export interface Claim {
  text: string;
  cites: string[];
  /** optional numeric assertion re-checked against the cited fact */
  numeric?: { factId: string; value: number; tolerance?: number };
}

export interface VerifiedClaim {
  claim: Claim;
  ok: boolean;
  reason?: string;
}

export type Severity = "info" | "warn" | "block";

export interface RiskFlag {
  code: string;
  severity: Severity;
  text: string;
  cites: string[];
}
