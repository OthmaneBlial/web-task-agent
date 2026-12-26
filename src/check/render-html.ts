/** One self-contained page: no scripts, no remote files, and every untrusted string escaped. */
import type { FactResult, Verdict } from "./matcher";
import { problemsFirst, plural, LIMITS } from "./render-text";
import type { CheckedClaim, CheckedSource, CheckResult } from "./run";

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Wrap each needle once, longest first, without ever letting markup from the text through. */
export function highlight(text: string, needles: { value: string; className: string; label?: string }[]): string {
  const ranges: { start: number; end: number; className: string; label?: string }[] = [];
  for (const { value, className, label } of [...needles].sort((left, right) => right.value.length - left.value.length)) {
    if (!value) continue;
    for (let from = text.indexOf(value); from >= 0; from = text.indexOf(value, from + 1)) {
      const end = from + value.length;
      const joined = /[\p{L}\p{N}]/u.test(value[0]!) && /[\p{L}\p{N}]/u.test(text[from - 1] ?? "") || /[\p{L}\p{N}]/u.test(value.at(-1)!) && /[\p{L}\p{N}]/u.test(text[end] ?? "");
      if (joined || ranges.some((range) => from < range.end && end > range.start)) continue;
      ranges.push({ start: from, end, className, ...(label ? { label } : {}) });
      break;
    }
  }
  let html = "";
  let position = 0;
  for (const range of ranges.sort((left, right) => left.start - right.start)) {
    html += escapeHtml(text.slice(position, range.start));
    html += `<mark class="${range.className}"${range.label ? ` title="${escapeHtml(range.label)}"` : ""}>${escapeHtml(text.slice(range.start, range.end))}</mark>`;
    position = range.end;
  }
  return html + escapeHtml(text.slice(position));
}

const SLUG: Record<Verdict, string> = { "NOT FOUND": "missing", PARTIAL: "partial", UNREADABLE: "unread", FOUND: "found" };
const LABEL: Record<Verdict, string> = { "NOT FOUND": "Not found", PARTIAL: "Partial", UNREADABLE: "Unreadable", FOUND: "Found" };

function claimHtml(claim: CheckedClaim): string {
  const facts = new Map<string, FactResult>();
  const rank = { missing: 0, elsewhere: 1, found: 2 };
  for (const fact of claim.sources.flatMap((source) => source.verdict === "UNREADABLE" ? [] : source.facts)) {
    const known = facts.get(fact.text);
    if (!known || rank[fact.status] > rank[known.status]) facts.set(fact.text, fact);
  }
  return highlight(claim.text, [...facts.values()].map((fact) => ({
    value: fact.text,
    className: fact.status === "found" ? "hit" : fact.status === "elsewhere" ? "loose" : "gone",
    label: fact.status === "found" ? "On the page" : fact.status === "elsewhere" ? "On the page, but attached to something else" : "Not on the page"
  })));
}

function sourceHtml(source: CheckedSource): string {
  const href = safeHref(source.url);
  const host = href ? new URL(href).hostname.replace(/^www\./, "") : source.url;
  const link = href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow">${escapeHtml(source.title || host)}</a>` : escapeHtml(source.title || host);
  const needles = source.facts.flatMap((fact) => [
    ...(fact.match ? [{ value: fact.match, className: "hit" }] : []),
    ...(fact.closest ? [{ value: fact.closest, className: "near" }] : [])
  ]);
  const body = source.reason ? `<p class="reason">Couldn’t read this page: ${escapeHtml(source.reason)}.</p>`
    : source.passage ? `<blockquote>${highlight(source.passage, needles)}</blockquote>`
      : `<p class="reason">Nothing on the page resembles this sentence.</p>`;
  const notes = source.notes.filter((note) => !note.startsWith("Closest wording")).map((note) => `<p class="note">${escapeHtml(note)}</p>`).join("");
  return `<div class="source"><p class="from">${link} <span>${escapeHtml(host)}${source.via && source.via !== "fetch" ? `, ${source.via}` : ""}</span></p>${body}${notes}</div>`;
}

export function renderRows(claims: readonly CheckedClaim[]): string {
  return problemsFirst(claims).map((claim) => `<article class="${SLUG[claim.verdict]}" id="c-${escapeHtml(claim.id)}">
<h2 class="tag">${LABEL[claim.verdict]}<small>line ${claim.line}</small></h2>
<p class="says">${claimHtml(claim)}</p>
<div class="page">${claim.sources.map(sourceHtml).join("")}</div>
</article>`).join("\n");
}

/** The claim-beside-passage rows. The playground page loads the same rules. */
export const ROWS_CSS = `
.missing{--c:var(--red)}.partial{--c:#e59a00}.unread{--c:#6d8b99}.found{--c:#2f8f5b}
.heads,article{display:grid;grid-template-columns:112px minmax(0,1fr) minmax(0,1fr)}
.heads{color:var(--soft);font-size:14px;padding:0 0 8px}
.heads b{font-weight:600;padding:0 24px}
article{background:var(--paper);border-top:1px solid var(--rule)}
article:first-of-type{border-radius:4px 4px 0 0;border-top:0}
article:last-of-type{border-radius:0 0 4px 4px}
.tag{margin:0;padding:22px 0 22px 18px;border-left:6px solid var(--c);font-weight:600;font-size:15px;line-height:1.3}
.tag small{display:block;font-weight:400;color:var(--soft);margin-top:4px;font-size:13px}
.says{margin:0;padding:20px 24px;font-size:17px;overflow-wrap:anywhere}
.page{padding:20px 24px;border-left:1px solid var(--rule);min-width:0}
.source+.source{margin-top:18px;padding-top:18px;border-top:1px dashed var(--rule)}
.from{margin:0 0 6px;font-size:14px;overflow-wrap:anywhere}
.from span{color:var(--soft)}
blockquote{margin:0;font:17px/1.55 Charter,"Iowan Old Style","Palatino Linotype",Georgia,serif;overflow-wrap:anywhere}
.reason{margin:0;color:var(--soft)}
.note{margin:8px 0 0;font-size:14px;color:var(--amber)}
mark{background:none;color:inherit}
mark.gone{color:var(--red);text-decoration:underline wavy var(--red) 1.5px;text-underline-offset:.22em}
mark.loose{text-decoration:underline dotted #b87a00 2px;text-underline-offset:.22em}
mark.near{text-decoration:underline solid var(--red) 2px;text-underline-offset:.2em}
mark.hit{background:linear-gradient(transparent 8%,var(--pen) 8%,var(--pen) 92%,transparent 92%);color:inherit;padding:0 .12em;margin:0 -.12em}
@media(max-width:760px){.heads{display:none}article{grid-template-columns:minmax(0,1fr)}.tag{padding:14px 16px 0;display:flex;gap:10px;align-items:baseline}.tag small{margin:0}.says{border-left:6px solid var(--c);padding:8px 16px 16px}.page{border-left:6px solid var(--c);border-top:1px dashed var(--rule);padding:14px 16px 18px}}
`;

export const REPORT_CSS = `
:root{--paper:#fff;--desk:#e9edf1;--ink:#12161c;--soft:#56606d;--rule:#cfd6de;--pen:#ffe63b;--red:#c8102e;--amber:#8a5a00;--teal:#0b6477;--green:#14663a;--link:#1746c7}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--desk);color:var(--ink);font:16px/1.5 "Avenir Next",Avenir,"Segoe UI",system-ui,sans-serif}
a{color:var(--link);text-underline-offset:.15em}
main,header,footer{max-width:1180px;margin:0 auto;padding:0 28px}
header{padding-top:40px}
.brand{margin:0 0 28px;font-weight:600;font-size:15px}
.brand mark{background:linear-gradient(transparent 8%,var(--pen) 8%,var(--pen) 92%,transparent 92%);color:inherit;padding:0 .12em;margin:0 -.12em}
h1{margin:0;font-size:clamp(28px,4vw,44px);line-height:1.12;letter-spacing:-.02em;max-width:22ch;text-wrap:balance}
.sum{margin:14px 0 26px;color:var(--soft);max-width:68ch}
.bar{display:flex;gap:3px;height:14px;margin:0 0 14px}
.bar span{flex:var(--n) 1 0;min-width:6px;background:var(--c)}
.pick{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}
.pick label{display:inline-flex;gap:8px;align-items:center;min-height:40px;padding:0 14px;background:var(--paper);border:1px solid var(--rule);border-radius:4px;cursor:pointer;font-size:15px}
.pick label::before{content:"";width:10px;height:10px;background:var(--c,var(--ink))}
input[name=show]{position:absolute;opacity:0;width:1px;height:1px}
#all:checked~header [for=all],#f-missing:checked~header [for=f-missing],#f-partial:checked~header [for=f-partial],#f-unread:checked~header [for=f-unread],#f-found:checked~header [for=f-found]{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink);font-weight:600}
#all:focus-visible~header [for=all],#f-missing:focus-visible~header [for=f-missing],#f-partial:focus-visible~header [for=f-partial],#f-unread:focus-visible~header [for=f-unread],#f-found:focus-visible~header [for=f-found]{outline:3px solid var(--link);outline-offset:2px}
#f-missing:checked~main article:not(.missing),#f-partial:checked~main article:not(.partial),#f-unread:checked~main article:not(.unread),#f-found:checked~main article:not(.found){display:none}
details{margin:26px 0 0;background:var(--paper);border-radius:4px;padding:16px 24px}
summary{cursor:pointer;font-weight:600;min-height:28px}
footer{padding-top:26px;padding-bottom:56px;color:var(--soft);font-size:15px}
footer p{max-width:75ch}
@media(max-width:760px){main,header,footer{padding-left:16px;padding-right:16px}header{padding-top:24px}}
@media print{body{background:#fff}.pick{display:none}article{break-inside:avoid}mark{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;

export function renderHtml(result: CheckResult): string {
  const { summary } = result;
  const counts: [Verdict, number][] = [["NOT FOUND", summary.notFound], ["PARTIAL", summary.partial], ["UNREADABLE", summary.unreadable], ["FOUND", summary.found]];
  const present = counts.filter(([, count]) => count > 0);
  const title = result.report.title === "Untitled report" ? result.report.name : result.report.title;
  const describe = `${summary.found} of ${plural(summary.claims, "cited sentence")} matched the page ${summary.claims === 1 ? "it cites" : "they cite"}. ${summary.pagesRead} of ${plural(summary.pages, "page")} could be read.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}: report check</title>
<style>${REPORT_CSS}${ROWS_CSS}</style>
</head>
<body>
<input type="radio" name="show" id="all" checked aria-label="Show all">${present.map(([verdict]) => `<input type="radio" name="show" id="f-${SLUG[verdict]}" aria-label="Show ${LABEL[verdict].toLowerCase()}">`).join("")}
<header>
<p class="brand"><mark>Web Task Agent</mark> report check</p>
<h1>${escapeHtml(title)}</h1>
<p class="sum">${escapeHtml(describe)}</p>
<div class="bar" role="img" aria-label="${escapeHtml(counts.map(([verdict, count]) => `${count} ${LABEL[verdict].toLowerCase()}`).join(", "))}">${present.map(([verdict, count]) => `<span class="${SLUG[verdict]}" style="--n:${count}"></span>`).join("")}</div>
<div class="pick"><label for="all">All ${summary.claims}</label>${present.map(([verdict, count]) => `<label class="${SLUG[verdict]}" for="f-${SLUG[verdict]}">${LABEL[verdict]} ${count}</label>`).join("")}</div>
</header>
<main>
<div class="heads" aria-hidden="true"><b></b><b>The report says</b><b>The cited page says</b></div>
${renderRows(result.claims)}
${result.uncited.length > 0 ? `<details><summary>${plural(result.uncited.length, "sentence")} with a number or quote but no link</summary><ul>${result.uncited.slice(0, 200).map((item) => `<li>${escapeHtml(item.text)} <small>(line ${item.line})</small></li>`).join("")}</ul></details>` : ""}
</main>
<footer>
<p>${escapeHtml(LIMITS)} FOUND means the words are there, not that the claim is true.</p>
<p>Checked ${escapeHtml(result.checkedAt.slice(0, 16).replace("T", " "))} UTC with <a href="https://github.com/OthmaneBlial/web-task-agent">web-task-agent check</a>. No AI model was used.</p>
</footer>
</body>
</html>
`;
}
