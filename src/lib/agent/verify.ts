/**
 * Deterministic claim checker (from the DevPostDevTech starter slice, MIT).
 * A claim with no citation, an unknown citation, or a number that does not match the cited
 * fact is rejected and never reaches the report body.
 */
import type { Claim, Fact, VerifiedClaim } from "../types";

export function verifyClaims(claims: Claim[], ledger: Fact[]): VerifiedClaim[] {
  const ids = new Map(ledger.map((x) => [x.id, x]));
  return claims.map((claim) => {
    if (!claim || typeof claim.text !== "string" || !Array.isArray(claim.cites)) return { claim, ok: false, reason: "malformed claim" };
    if (!claim.cites.length) return { claim, ok: false, reason: "no citation" };
    for (const c of claim.cites) if (!ids.has(c)) return { claim, ok: false, reason: `unknown fact ${c}` };
    if (claim.numeric) {
      const f = ids.get(claim.numeric.factId);
      const tol = claim.numeric.tolerance ?? 1e-6;
      if (!f || typeof f.value !== "number") return { claim, ok: false, reason: "numeric claim cites non-numeric fact" };
      if (!claim.cites.includes(claim.numeric.factId)) return { claim, ok: false, reason: "numeric fact not in cites" };
      if (Math.abs(f.value - claim.numeric.value) > tol * Math.max(1, Math.abs(f.value)))
        return { claim, ok: false, reason: `number mismatch: claimed ${claim.numeric.value}, ledger ${f.value}` };
    }
    return { claim, ok: true };
  });
}
