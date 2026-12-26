// Scores `web-task-agent check` on labelled cases. With --live it also fetches public pages,
// alters their own sentences one figure or word at a time, and counts what slips through.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = process.cwd();
const require = createRequire(path.join(root, "package.json"));
const { matchClaim, preparePage, splitSentences, normalizeText } = require("./dist/check/matcher.js");
const { checkReport } = require("./dist/check/run.js");
const { readPageText } = require("./dist/check/page-text.js");
const { SourceAcquisitionPolicy } = require("./dist/lib/source-acquisition-policy.js");

const directory = path.join(root, "evaluation", "check");
const read = (name) => JSON.parse(fs.readFileSync(path.join(directory, name), "utf8"));
const VERDICTS = ["FOUND", "PARTIAL", "NOT FOUND", "UNREADABLE"];
const tally = () => Object.fromEntries(VERDICTS.map((verdict) => [verdict, 0]));

async function scoreCases() {
  const corpus = read("cases.json");
  const pages = Object.fromEntries(Object.entries(corpus.pages).map(([name, text]) => [name, preparePage(text)]));
  const results = corpus.cases.map((item) => ({ ...item, verdict: matchClaim(item.claim, pages[item.page]).verdict }));
  for (const item of corpus.unreadable) {
    const policy = new SourceAcquisitionPolicy({
      resolveHostname: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchRobots: async () => ({ ok: false, status: 404, body: null, text: async () => "" }),
      fetchPage: async () => new Response(item.body, { status: item.status, headers: { "content-type": item.contentType } })
    });
    const checked = await checkReport("The museum sold 4,512 tickets ([source](https://example.com/page)).", { name: item.id, policy });
    results.push({ id: item.id, kind: "unreadable", claim: `HTTP ${item.status}, ${item.contentType}`, verdict: checked.claims[0].verdict });
  }
  const kinds = {};
  for (const { kind, verdict } of results) (kinds[kind] ??= tally())[verdict] += 1;
  return { results, kinds };
}

const NUMBER = /(?<![\d.,:/A-Za-z-])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d:/-])|(?<![\d.,:/A-Za-z-])\d+(?:\.\d+)?(?![\d:/A-Za-z-]|,\d|\.\d)/g;
const NEAR_MONTH = /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?$/;
const STARTS_MONTH = /^(?:st|nd|rd|th)?\s(?:of )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/;

function figures(sentence) {
  return [...sentence.matchAll(NUMBER)].filter((match) => {
    const before = sentence.slice(0, match.index);
    const after = sentence.slice(match.index + match[0].length);
    // Skip years, days of a month, [12] footnote markers and coordinates: changing them is a different test.
    return !/^(?:1[5-9]|20)\d\d$/.test(match[0]) && !(before.endsWith("[") && after.startsWith("]"))
      && !NEAR_MONTH.test(before.trimEnd()) && !STARTS_MONTH.test(after) && !/°[NESW\d]/.test(sentence);
  });
}

async function scoreLivePages() {
  const { pages: urls } = read("live-pages.json");
  const policy = new SourceAcquisitionPolicy();
  const kinds = Object.fromEntries(["quote copied", "quote with one word changed", "number copied", "number with one digit changed", "number swapped for another on the page"].map((kind) => [kind, tally()]));
  const slipped = [];
  const used = [];
  const record = (kind, verdict, url, claim) => {
    kinds[kind][verdict] += 1;
    if (verdict === "FOUND" && !kind.endsWith("copied")) slipped.push({ url, kind, claim: claim.slice(0, 240) });
  };
  const loaded = await Promise.all(urls.map(async (url) => {
    try {
      const opened = await policy.openPage(url, { timeoutMs: 20_000, accept: "text/html" });
      if (!opened.opened || opened.response.status !== 200) return { url, reason: opened.reason ?? `HTTP ${opened.response.status}` };
      return { url, text: normalizeText(readPageText(await opened.response.text(), "text/html").text) };
    } catch (error) {
      return { url, reason: error.message };
    }
  }));
  for (const { url, text, reason } of loaded) {
    if (!text) { console.log(`skipped ${url}: ${reason}`); continue; }
    used.push(url);
    const page = preparePage(text);
    const sentences = [...new Set(splitSentences(text).map((sentence) => sentence.text))]
      .filter((sentence) => sentence.length >= 40 && sentence.length <= 350 && sentence.split(" ").length >= 7 && !sentence.includes("\""));
    const all = [...new Set(sentences.flatMap((sentence) => figures(sentence).map((match) => match[0])))];
    sentences.forEach((sentence, index) => {
      const words = sentence.split(" ");
      const trim = (value) => value.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      if (words.length >= 10) {
        const quote = words.slice(1, 9);
        record("quote copied", matchClaim(`The page says "${trim(quote.join(" "))}".`, page).verdict, url, quote.join(" "));
        const replacement = ["other", "never", "seven", "small"][index % 4];
        if (quote[4].toLowerCase() !== replacement) {
          quote[4] = replacement;
          record("quote with one word changed", matchClaim(`The page says "${trim(quote.join(" "))}".`, page).verdict, url, quote.join(" "));
        }
      }
      const found = figures(sentence);
      if (found.length === 0) return;
      record("number copied", matchClaim(sentence, page).verdict, url, sentence);
      const target = found[index % found.length];
      const put = (value) => sentence.slice(0, target.index) + value + sentence.slice(target.index + target[0].length);
      const changed = target[0].replace(/\d(?!.*\d)/, (digit) => String((Number(digit) + 3) % 10)).replace(/^0(?=\d)/, "4");
      if (!sentence.includes(changed)) record("number with one digit changed", matchClaim(put(changed), page).verdict, url, put(changed));
      const others = all.filter((value) => !found.some((match) => match[0] === value));
      if (others.length > 0) {
        const swapped = put(others[(index * 7) % others.length]);
        record("number swapped for another on the page", matchClaim(swapped, page).verdict, url, swapped);
      }
    });
  }
  return { checkedOn: new Date().toISOString().slice(0, 10), pages: used, kinds, slipped };
}

const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (kinds, columns) => [
  row(["Kind", ...columns, "Total"]),
  row(["---", ...columns.map(() => "---:"), "---:"]),
  ...Object.entries(kinds).map(([kind, counts]) => row([kind, ...columns.map((verdict) => counts[verdict]), Object.values(counts).reduce((sum, count) => sum + count, 0)]))
];

const { results, kinds } = await scoreCases();
if (process.argv.includes("--live")) fs.writeFileSync(path.join(directory, "live-results.json"), `${JSON.stringify(await scoreLivePages(), null, 2)}\n`);
const live = fs.existsSync(path.join(directory, "live-results.json")) ? read("live-results.json") : null;

const exact = results.filter((item) => item.kind.startsWith("exact"));
const missed = exact.filter((item) => item.verdict === "NOT FOUND");
const slipped = results.filter((item) => /^altered-(?:quote|number)$/.test(item.kind) && item.verdict === "FOUND");
const surprises = results.filter((item) => item.kind === "unreadable" ? item.verdict !== "UNREADABLE"
  : item.kind.startsWith("exact") || item.kind === "paraphrase" ? item.verdict !== "FOUND" : item.verdict === "FOUND");
const cell = (value) => value.replace(/\|/g, "\\|");

const lines = [
  "# How well `check` matches", "",
  "Generated by `npm run evaluate:check`. Do not edit by hand.", "",
  "## Labelled cases", "",
  `${results.length} synthetic cases. The companies, people and figures in them are invented. Inputs: [cases.json](cases.json).`, "",
  ...table(kinds, VERDICTS), "",
  `- Altered quotes or numbers marked FOUND: **${slipped.length}** (limit 0).`,
  `- Exact quotes, numbers, dates or names marked NOT FOUND: **${missed.length} of ${exact.length}** (limit 5%).`,
  "- The matcher was changed several times while looking at these cases, so this table is a regression check, not a prediction.", "",
  "### Where it falls short", "",
  "A true paraphrase should ideally be FOUND. The matcher compares words, not meaning, so these are its misses:", "",
  ...(surprises.length > 0 ? [row(["Case", "Kind", "Verdict", "Claim"]), row(["---", "---", "---", "---"]), ...surprises.map((item) => row([item.id, item.kind, item.verdict, cell(item.claim)]))] : ["None."]), "",
  ...(live ? [
    "## Real pages", "",
    `Scored on ${live.checkedOn} with \`node scripts/evaluate-check.mjs --live\`. The script takes the pages' own sentences, then changes one word or one figure. These ${live.pages.length} pages were not looked at while the matcher was being built. Pages change, so a new run will give slightly different counts.`, "",
    ...table(live.kinds, VERDICTS.slice(0, 3)), "",
    "FOUND is right for the copied rows and wrong for the others. PARTIAL is right for an altered figure when the rest of the sentence is on the page.", "",
    `### Altered text marked FOUND: ${live.slipped.length}`, "",
    ...live.slipped.slice(0, 25).map((item) => `- ${item.kind}: ${cell(item.claim).replace(/[<>[\]*_`]/g, "\\$&")}`),
    ...(live.slipped.length > 25 ? [`- and ${live.slipped.length - 25} more in [live-results.json](live-results.json)`] : []), "",
    "### Pages", "", ...live.pages.map((url) => `- <${url}>`), ""
  ] : [])
];
fs.writeFileSync(path.join(directory, "RESULTS.md"), `${lines.join("\n").trimEnd()}\n`);

console.log(table(kinds, VERDICTS).join("\n"));
if (live) console.log(`\nReal pages, ${live.checkedOn}\n${table(live.kinds, VERDICTS.slice(0, 3)).join("\n")}`);
console.log(`\naltered marked FOUND: ${slipped.length}; exact marked NOT FOUND: ${missed.length}/${exact.length}`);
if (slipped.length > 0 || missed.length / exact.length > 0.05) process.exitCode = 1;
