import { createHash } from "node:crypto";

import type { ExternalDecisionResult } from "../lib/receipt";
import { evaluateSourceUrlPolicy } from "../lib/source-policy";
import type { CheckedClaim, CheckResult } from "./run";
import { LIMITS, plural, summaryLine } from "./render-text";

function sourceId(url: string): string {
  return `page-${createHash("sha256").update(url).digest("hex").slice(0, 12)}`;
}

function explain(claim: CheckedClaim): string {
  if (claim.verdict === "FOUND") return "FOUND: the cited page contains these facts. That does not prove the claim is true.";
  const missing = [...new Set(claim.sources.flatMap((source) => source.facts.filter((fact) => fact.status !== "found").map((fact) => fact.text)))];
  const reasons = [...new Set(claim.sources.flatMap((source) => source.reason ?? []))];
  return `${claim.verdict}: ${[
    ...(missing.length > 0 && claim.verdict !== "UNREADABLE" ? [`not matched: ${missing.join("; ")}`] : []),
    ...(reasons.length > 0 ? [`not read: ${reasons.join("; ")}`] : [])
  ].join(". ") || "only part of the wording matched"}.`;
}

/** Ids depend only on the sentence and its links, so `receipt compare` lines two runs up. */
export function checkToReceiptInput(result: CheckResult): ExternalDecisionResult {
  const isPublic = (url: string) => evaluateSourceUrlPolicy(url).action === "allow";
  const claims = result.claims
    .map((claim) => ({ ...claim, sources: claim.sources.filter((source) => isPublic(source.url)) }))
    .filter((claim) => claim.sources.length > 0);
  if (claims.length === 0) throw new Error("the report has no sentence that cites a public web page, so there is nothing to put in a receipt");

  const passages = new Map<string, { title: string; excerpts: Set<string> }>();
  for (const source of claims.flatMap((claim) => claim.sources)) {
    const entry = passages.get(source.url) ?? { title: "", excerpts: new Set<string>() };
    entry.title ||= source.title;
    if (source.passage) entry.excerpts.add(source.passage);
    passages.set(source.url, entry);
  }
  const skipped = result.claims.length - claims.length;
  return {
    title: `Report check: ${result.report.title}`,
    summary: `${plural(result.summary.claims, "cited sentence")}: ${summaryLine(result.summary)}.`,
    generatedAt: result.checkedAt,
    policyVersion: "source-policy-v1",
    sources: [...passages].map(([url, { title, excerpts }]) => ({
      id: sourceId(url),
      title: title || new URL(url).hostname,
      url,
      role: "page cited by the report",
      collectedAt: excerpts.size > 0 ? result.checkedAt.slice(0, 10) : null,
      excerpt: [...excerpts].join("\n\n") || null
    })),
    claims: claims.map((claim) => ({
      id: `claim-${claim.id}`,
      text: claim.text,
      status: claim.verdict === "FOUND" ? "supported" : "insufficient",
      limitation: explain(claim),
      evidence: claim.sources.map((source, index) => ({
        id: `evidence-${claim.id}-${index + 1}`,
        sourceId: sourceId(source.url),
        excerpt: source.passage || [...passages.get(source.url)!.excerpts][0] || `No passage was captured: ${source.reason ?? "nothing on the page resembled the sentence"}.`,
        relation: source.verdict === "FOUND" ? "supports" : "context"
      }))
    })),
    limitations: [
      LIMITS,
      "Words were compared by code, without an AI model. Paraphrases can be missed and a fact can match for the wrong reason.",
      ...(skipped > 0 ? [`${plural(skipped, "sentence")} citing only non-public addresses left out.`] : [])
    ],
    nextValidation: "Read the pages behind every sentence that is not marked supported."
  };
}
