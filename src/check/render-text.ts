import type { Verdict } from "./matcher";
import type { CheckedClaim, CheckResult, CheckSummary } from "./run";

const STYLE: Record<Verdict, { mark: string; color: string }> = {
  "NOT FOUND": { mark: "✗", color: "31" },
  PARTIAL: { mark: "~", color: "33" },
  UNREADABLE: { mark: "?", color: "36" },
  FOUND: { mark: "✓", color: "32" }
};

export const LIMITS = "NOT FOUND means the words are not on the cited page. It does not mean the claim is false.";

function wrap(text: string, width: number, indent: string): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  lines.push(line);
  return lines.join(`\n${indent}`);
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function renderClaim(claim: CheckedClaim, options: { color: boolean; width: number }): string {
  const paint = (code: string, text: string) => options.color ? `\u001B[${code}m${text}\u001B[0m` : text;
  const { mark, color } = STYLE[claim.verdict];
  const indent = "              ";
  const width = Math.max(40, options.width - indent.length);
  const row = (label: string, text: string) => `  ${paint("2", label.padEnd(12))}${wrap(text, width, indent)}`;
  const lines = [`${paint(`1;${color}`, `${mark} ${claim.verdict.padEnd(12)}`)}${wrap(claim.text, width, indent)} ${paint("2", `(line ${claim.line})`)}`];
  for (const source of claim.sources) {
    if (claim.verdict !== "FOUND" || claim.sources.length === 1) {
      const missing = source.facts.filter((fact) => fact.status === "missing").map((fact) => fact.kind === "quote" ? `"${fact.text}"` : fact.text);
      if (missing.length > 0 && source.verdict !== "UNREADABLE") lines.push(row("not on page", missing.join(", ")));
      if (claim.verdict !== "FOUND") for (const note of source.notes) lines.push(row("note", note));
      if (source.passage) lines.push(row("page says", source.passage));
    }
    lines.push(row(source.reason ? "not read" : "source", `${source.reason ? `${source.reason} - ` : ""}${source.url}`));
  }
  return `${lines.join("\n")}\n`;
}

export function summaryLine(summary: CheckSummary): string {
  return `${summary.found} found, ${summary.partial} partial, ${summary.notFound} not found, ${summary.unreadable} unreadable`;
}

export function renderSummary(result: CheckResult): string {
  const { summary } = result;
  if (summary.claims === 0) return "No cited sentences found. Links need to be Markdown links, footnotes, numbered references or plain URLs.\n";
  return [
    `${plural(summary.claims, "cited sentence")}, ${plural(summary.pages, "page")} (${summary.pagesRead} read): ${summaryLine(summary)}`,
    ...(summary.uncited > 0 ? [`${plural(summary.uncited, "more sentence")} with a number or quote ${summary.uncited === 1 ? "has" : "have"} no link to check.`] : []),
    LIMITS,
    ...(summary.unreadable > 0 ? ["To check an unreadable page, save it from your browser and pass --page <url>=<file>."] : [])
  ].join("\n") + "\n";
}

const SEVERITY: Verdict[] = ["NOT FOUND", "PARTIAL", "UNREADABLE", "FOUND"];

export function problemsFirst(claims: readonly CheckedClaim[]): CheckedClaim[] {
  return [...claims].sort((left, right) => SEVERITY.indexOf(left.verdict) - SEVERITY.indexOf(right.verdict) || left.line - right.line);
}

/** GitHub-flavoured Markdown for a pull request summary. Page text is untrusted, so it is escaped. */
export function renderMarkdown(result: CheckResult): string {
  const safe = (value: string) => value.replace(/\s+/g, " ").replace(/[\\`*_{}[\]()<>#+!|~@&]/g, (character) => `&#${character.charCodeAt(0)};`);
  const problems = problemsFirst(result.claims).filter((claim) => claim.verdict !== "FOUND").slice(0, 50);
  return [
    `### Report check: ${safe(result.report.name)}`,
    "",
    `**${summaryLine(result.summary)}** across ${plural(result.summary.claims, "cited sentence")}.`,
    "",
    ...(problems.length > 0 ? [
      "| Verdict | Line | Report says | Page says |",
      "| --- | ---: | --- | --- |",
      ...problems.map((claim) => {
        const source = claim.sources.find((item) => item.passage) ?? claim.sources[0]!;
        return `| ${claim.verdict} | ${claim.line} | ${safe(claim.text.slice(0, 300))} | ${safe((source.passage || source.reason || "No similar passage").slice(0, 300))} |`;
      }),
      ""
    ] : []),
    LIMITS,
    ""
  ].join("\n");
}
