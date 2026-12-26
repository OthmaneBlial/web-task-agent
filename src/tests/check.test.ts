import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { compareDecisionReceipts, type DecisionReceipt } from "../../packages/decision-receipt/dist";
import { matchClaim, preparePage } from "../check/matcher";
import { htmlToText, readPageText } from "../check/page-text";
import { renderHtml } from "../check/render-html";
import { renderClaim, renderMarkdown } from "../check/render-text";
import { parseReport } from "../check/report-parser";
import { checkReport, parseSavedPages, type CheckResult } from "../check/run";
import { checkToReceiptInput } from "../check/to-receipt";
import { importExternalDecisionResult, verifyReceiptDirectory } from "../lib/receipt";
import { SourceAcquisitionPolicy } from "../lib/source-acquisition-policy";
import { checkPasted } from "../check/playground";

const publicAddress = async () => [{ address: "93.184.216.34", family: 4 }];
const noRobots = async () => ({ ok: false, status: 404, body: null, text: async () => "" });

function policyServing(pages: Record<string, Response | string>, requested: string[] = []): SourceAcquisitionPolicy {
  return new SourceAcquisitionPolicy({
    minDomainDelayMs: 0,
    resolveHostname: async (hostname) => hostname === "intranet.example" ? [{ address: "10.0.0.5", family: 4 }] : publicAddress(),
    fetchRobots: noRobots,
    fetchPage: async (url) => {
      requested.push(url);
      const page = pages[url];
      if (page === undefined) return new Response("missing", { status: 404 });
      return typeof page === "string" ? new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } }) : page;
    }
  });
}

const check = (markdown: string, pages: Record<string, Response | string>, requested?: string[]): Promise<CheckResult> =>
  checkReport(markdown, { name: "report.md", policy: policyServing(pages, requested), now: () => new Date("2026-01-02T03:04:05Z") });

const article = (sentence: string) => `<html><head><title>Annual report</title></head><body><article><p>${sentence}</p><p>The museum is open every day except Monday and has a small cafe near the main entrance for visitors. It was founded by volunteers, who still run most of the guided tours at the weekend.</p></article></body></html>`;

test("report parser ties sentences to inline links, references, footnotes, numbered sources and bare URLs", () => {
  const { claims } = parseReport([
    "# Title",
    "",
    "Sales rose 12% ([Reuters](https://a.example/one)). A second sentence has [a reference][ref].",
    "",
    "Footnotes point to a source.[^1] Numbered source lists work as well [2].",
    "",
    "A plain link sits here: https://a.example/plain.",
    "",
    "```",
    "[not a claim](https://a.example/code)",
    "```",
    "",
    "[ref]: https://a.example/ref",
    "[^1]: Note, https://a.example/note",
    "",
    "## Sources",
    "",
    "2. Numbered. https://a.example/two"
  ].join("\n"));
  const linked = claims.map((claim) => [claim.line, claim.urls[0]]);
  assert.deepEqual(linked, [
    [3, "https://a.example/one"], [3, "https://a.example/ref"], [5, "https://a.example/note"], [5, "https://a.example/two"], [7, "https://a.example/plain"]
  ]);
  assert.equal(claims[0]!.text.includes("https://"), false);
  assert.equal(new Set(claims.map((claim) => claim.id)).size, claims.length);
});

test("labelled cases: no altered quote or number is FOUND and at most 5% of exact facts are NOT FOUND", () => {
  const corpus = JSON.parse(fs.readFileSync("evaluation/check/cases.json", "utf8")) as {
    pages: Record<string, string>; cases: { id: string; kind: string; page: string; claim: string }[];
  };
  assert.ok(corpus.cases.length >= 60);
  const results = corpus.cases.map((item) => ({ ...item, verdict: matchClaim(item.claim, preparePage(corpus.pages[item.page]!)).verdict }));
  assert.deepEqual(results.filter((item) => /^altered-(?:quote|number)$/.test(item.kind) && item.verdict === "FOUND"), []);
  const exact = results.filter((item) => item.kind.startsWith("exact"));
  assert.ok(exact.filter((item) => item.verdict === "NOT FOUND").length / exact.length <= 0.05);
});

test("a figure that belongs to something else on the page is not marked FOUND", () => {
  const page = preparePage("Farms used 61% of the water, households 23% and industry 16%. The tunnel is 50 km long and cost $4.65 billion.");
  assert.equal(matchClaim("Households used 61% of the water.", page).verdict, "PARTIAL");
  assert.equal(matchClaim("Households used 23% of the water.", page).verdict, "FOUND");
  assert.equal(matchClaim("The tunnel cost $4.65 million.", page).verdict, "NOT FOUND");
});

test("page text drops scripts and styles, decodes entities and recognises a bot check", () => {
  const { title, text } = htmlToText("<title>A &amp; B</title><style>p{}</style><script>alert('40%')</script><p>Caf&eacute; sales &#8364;5<br>next</p>");
  assert.equal(title, "A & B");
  assert.equal(text, "Café sales €5\nnext");
  assert.equal(readPageText("<title>Just a moment...</title><p>Verify you are human</p>", "text/html").problem, "blocked");
  assert.equal(readPageText("<div id=root></div><script src=a.js></script>", "text/html").problem, "needs-browser");
});

test("a cited page that redirects to a private address is never requested", async () => {
  for (const target of ["http://169.254.169.254/latest/meta-data/", "http://127.0.0.1:9222/json", "http://[::1]/", "https://intranet.example/wiki", "file:///etc/passwd"]) {
    const requested: string[] = [];
    const result = await check("Sales rose 12% ([source](https://news.example/a)).", {
      "https://news.example/a": new Response(null, { status: 302, headers: { location: target } })
    }, requested);
    assert.deepEqual(requested, ["https://news.example/a"], target);
    assert.equal(result.claims[0]!.verdict, "UNREADABLE");
    assert.equal(result.summary.notFound, 0);
  }
});

test("a cited private address is never requested and a public redirect is followed", async () => {
  const requested: string[] = [];
  const result = await check("The panel shows 40% ([a](http://192.168.1.1/admin)). Visitors rose 12% ([b](https://news.example/old)).", {
    "https://news.example/old": new Response(null, { status: 301, headers: { location: "/new" } }),
    "https://news.example/new": article("Visitors rose 12% compared with the year before.")
  }, requested);
  assert.deepEqual(requested, ["https://news.example/old", "https://news.example/new"]);
  assert.deepEqual(result.claims.map((claim) => claim.verdict), ["UNREADABLE", "FOUND"]);
});

test("robots.txt is respected on the cited page", async () => {
  const requested: string[] = [];
  const policy = new SourceAcquisitionPolicy({
    minDomainDelayMs: 0, resolveHostname: publicAddress,
    fetchRobots: async () => new Response("User-agent: *\nDisallow: /private"),
    fetchPage: async (url) => { requested.push(url); return new Response("x"); }
  });
  const result = await checkReport("Sales rose 12% ([s](https://news.example/private/a)).", { name: "r", policy });
  assert.deepEqual(requested, []);
  assert.match(result.claims[0]!.sources[0]!.reason!, /robots\.txt/);
});

test("pages that can't be read or were cut short are UNREADABLE, never NOT FOUND", async () => {
  const corpus = JSON.parse(fs.readFileSync("evaluation/check/cases.json", "utf8")) as { unreadable: { id: string; status: number; contentType: string; body: string }[] };
  for (const item of corpus.unreadable) {
    const result = await check("The museum sold 4,512 tickets ([source](https://news.example/a)).", {
      "https://news.example/a": new Response(item.body, { status: item.status, headers: { "content-type": item.contentType } })
    });
    assert.equal(result.claims[0]!.verdict, "UNREADABLE", item.id);
    assert.ok(result.claims[0]!.sources[0]!.reason, item.id);
  }
});

test("HTML report escapes everything that came from the report or a page", async () => {
  const attack = "<img src=x onerror=alert(1)><script>alert(2)</script>\" onmouseover=\"alert(3)";
  const result = await check(`# ${attack}\n\nVisitors rose 12% &lt;script&gt;alert(4)&lt;/script&gt; ${attack} ([x](https://news.example/a?q="><script>alert(5)</script>)).\n\nRevenue was 45% ${attack}.`, {});
  result.claims[0]!.sources.push({
    url: "javascript:alert(6)", title: attack, verdict: "PARTIAL", passage: `Visitors rose 12% ${attack}`, notes: [attack], via: "fetch",
    facts: [{ kind: "number", text: "12%", status: "found", match: "12%" }, { kind: "quote", text: attack, status: "missing", closest: attack }]
  });
  const html = renderHtml(result);
  assert.equal(/<(?:script|img)\b/i.test(html), false);
  assert.equal(/<[^>]*\son\w+\s*=/i.test(html.replace(/&quot;/g, "")), false);
  assert.equal(/href="javascript:/i.test(html), false);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /<mark class="hit"[^>]*>12%<\/mark>/);
});

test("page text can't inject terminal escapes or Markdown", async () => {
  const result = await check("Visitors rose 12% ([s](https://news.example/a)). Staff grew 80% ([s](https://news.example/a)).", {
    "https://news.example/a": article("Visitors rose 12% \u001B]0;owned\u0007 \u001B[2J | @someone [click](https://evil.example) &#27;[31m compared with the year before.")
  });
  const text = result.claims.map((claim) => renderClaim(claim, { color: false, width: 100 })).join("");
  assert.equal(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/.test(text), false);
  const markdown = renderMarkdown(result);
  assert.equal(markdown.includes("[click]("), false);
  assert.equal(markdown.includes("@someone"), false);
});

test("receipt export shows which sentences lost support between two checks", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-receipt-"));
  const report = "# Visitors\n\nVisitors rose 12% last year ([s](https://news.example/a)). The museum has 340 paintings ([s](https://news.example/b)).";
  const b = article("The museum has 340 paintings in its collection.");
  const receipts = [];
  for (const [name, sentence] of [["before", "Visitors rose 12% last year."], ["after", "Visitors rose 9% last year."]] as const) {
    const outputDir = path.join(root, name);
    importExternalDecisionResult({ result: checkToReceiptInput(await check(report, { "https://news.example/a": article(sentence), "https://news.example/b": b })), outputDir });
    assert.deepEqual(verifyReceiptDirectory(outputDir).errors, []);
    receipts.push(JSON.parse(fs.readFileSync(path.join(outputDir, "receipt.json"), "utf8")) as DecisionReceipt);
  }
  assert.deepEqual(receipts.map((receipt) => receipt.claims.map((claim) => claim.status)), [["supported", "supported"], ["insufficient", "supported"]]);
  const changed = JSON.stringify(compareDecisionReceipts(receipts[0]!, receipts[1]!));
  assert.ok(changed.includes(receipts[0]!.claims[0]!.id));
  assert.equal(changed.includes(receipts[0]!.claims[1]!.id), false);
  fs.rmSync(root, { recursive: true });
});

test("--page needs a web address and an existing file", () => {
  assert.throws(() => parseSavedPages(["report.html"]), /expects <url>=<file>/);
  assert.throws(() => parseSavedPages(["https://a.example/?q=1=/no/such/file"]), /does not exist/);
});

test("check command: saved pages, exit codes, clean JSON and no silent overwrite", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-cli-"));
  const report = path.join(root, "report.md");
  const page = path.join(root, "page.html");
  fs.writeFileSync(report, "Visitors rose 12% ([s](https://news.example/a)). Staff grew 80% ([s](https://news.example/a)).");
  fs.writeFileSync(page, article("Visitors rose 12% compared with the year before."));
  const run = (...args: string[]) => spawnSync(process.execPath, [path.resolve("dist/entrypoint.js"), "check", report, "--page", `https://news.example/a=${page}`, ...args], { cwd: root, encoding: "utf8" });

  const plain = run();
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /1 found, 0 partial, 1 not found, 0 unreadable/);
  assert.equal(run("--fail-on", "not-found").status, 2);

  const json = run("--json", "--html", "out.html");
  assert.equal((JSON.parse(json.stdout) as CheckResult).summary.found, 1);
  assert.ok(fs.existsSync(path.join(root, "out.html")));
  const again = run("--html", "out.html");
  assert.equal(again.status, 1);
  assert.match(again.stderr, /refusing to overwrite/);
  assert.equal(run("--html", "out.html", "--force").status, 0);
  assert.deepEqual(fs.readdirSync(root).sort(), ["out.html", "page.html", "report.md"], "nothing else is left behind");

  fs.writeFileSync(report, "Visitors rose 12% ([s](http://127.0.0.1/a)).");
  assert.equal(run("--fail-on", "partial").status, 0, "an unreadable page is not a failure");
  fs.rmSync(root, { recursive: true });
});

test("the playground escapes pasted markup and finds an altered number", () => {
  const { html, claims } = checkPasted(
    "The <img src=x onerror=alert(1)> probe weighs 512 kilograms in total.",
    "The <script>alert(1)</script> probe weighs 498 kilograms in total."
  );
  assert.equal(claims.length, 1);
  assert.notEqual(claims[0].verdict, "FOUND");
  assert.doesNotMatch(html, /<img|<script/i);
});
