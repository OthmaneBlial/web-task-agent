import fs from "node:fs";
import path from "node:path";

import { closePageSession, createPageSession, evaluateInBrowser, inspectCdpBackend, navigateTo } from "../lib/cdp";
import { cancelResponseBody } from "../lib/read-bounded-response-text";
import { SourceAcquisitionPolicy } from "../lib/source-acquisition-policy";
import { combineVerdicts, matchClaim, normalizeText, preparePage, type FactResult, type PreparedPage, type Verdict } from "./matcher";
import { readPageText } from "./page-text";
import { parseReport, type CitedClaim, type ParsedReport } from "./report-parser";

const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 15_000;
const PARALLEL_PAGES = 8;

export interface CheckedSource {
  url: string;
  title: string;
  verdict: Verdict;
  /** Set when the page could not be read, or not read far enough to judge. */
  reason?: string;
  via?: "fetch" | "browser" | "saved page";
  passage: string;
  facts: FactResult[];
  notes: string[];
}

export interface CheckedClaim {
  id: string;
  line: number;
  text: string;
  verdict: Verdict;
  sources: CheckedSource[];
}

export interface CheckSummary {
  claims: number;
  pages: number;
  pagesRead: number;
  found: number;
  partial: number;
  notFound: number;
  unreadable: number;
  uncited: number;
}

export interface CheckResult {
  format: "web-task-agent/check@1";
  report: { name: string; title: string };
  checkedAt: string;
  summary: CheckSummary;
  claims: CheckedClaim[];
  uncited: ParsedReport["uncited"];
}

export interface LoadedPage {
  url: string;
  title: string;
  via: CheckedSource["via"];
  page: PreparedPage | null;
  reason?: string;
  /** Why a missing fact proves nothing here, for example a paywall. */
  incomplete?: string;
}

export interface CheckOptions {
  name: string;
  /** Cited URL to local file, for pages the reader saved themselves. */
  savedPages?: ReadonlyMap<string, string>;
  /** Also read pages that need JavaScript, in the browser already running on the CDP port. */
  browser?: boolean;
  policy?: SourceAcquisitionPolicy;
  now?: () => Date;
  onClaim?: (claim: CheckedClaim) => void;
  onProgress?: (done: number, total: number) => void;
}

function pageKey(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.hash = "";
    for (const name of [...url.searchParams.keys()]) if (name.startsWith("utm_")) url.searchParams.delete(name);
    return url.toString();
  } catch {
    return rawUrl;
  }
}

function describeStatus(status: number): string {
  if (status === 404 || status === 410) return `dead link (HTTP ${status})`;
  if ([401, 402, 403, 429, 451].includes(status)) return `the site refused automated reading (HTTP ${status})`;
  return `the site answered with HTTP ${status}`;
}

function describeDenial(reason: string, signals: readonly string[]): string {
  if (signals.includes("robots_disallow")) return "robots.txt asks tools not to read this page";
  if (signals.some((signal) => signal.startsWith("robots_"))) return "robots.txt could not be read, so the page was left alone";
  if (signals.includes("hostname_resolution_failed") || signals.includes("hostname_resolution_empty")) return "the site's address does not resolve";
  if (signals.some((signal) => /private|local_hostname|unsupported_protocol|credentials/.test(signal))) return "not a public web address";
  if (signals.includes("domain_request_budget_exhausted")) return "too many links to one site; raise WEB_TASK_AGENT_DOMAIN_MAX_REQUESTS to read more";
  return reason;
}

function decodeBody(bytes: Buffer, contentType: string): string {
  const declared = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1]
    ?? /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(bytes.subarray(0, 4096).toString("latin1"))?.[1]
    ?? "utf-8";
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

async function readBody(body: ReadableStream<Uint8Array>): Promise<{ bytes: Buffer; truncated: boolean }> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return { bytes: Buffer.concat(chunks), truncated: false };
    chunks.push(value.subarray(0, MAX_PAGE_BYTES - size));
    size += value.byteLength;
    if (size >= MAX_PAGE_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { bytes: Buffer.concat(chunks), truncated: true };
    }
  }
}

async function readInBrowser(url: string, policy: SourceAcquisitionPolicy): Promise<{ title: string; text: string }> {
  const allowed = await policy.prepare(url);
  if (allowed.action === "deny") throw new Error(describeDenial(allowed.reason, allowed.signals));
  let blocked: string | null = null;
  const client = await createPageSession(undefined, {
    userAgent: policy.userAgent,
    requestTargetPolicy: (target) => policy.checkNetworkTarget(target),
    onMainFrameBlocked: (decision) => { blocked = decision.reason; }
  });
  try {
    await navigateTo(client, url, { timeoutMs: PAGE_TIMEOUT_MS, idleTimeMs: 500, maxInflightRequests: 2, ignoreIdleTimeout: true });
    if (blocked) throw new Error(blocked);
    return await evaluateInBrowser<{ title: string; text: string }>(
      client,
      `(limit) => ({ title: document.title.slice(0, 500), text: (document.body ? document.body.innerText : "").slice(0, limit) })`,
      [MAX_PAGE_BYTES]
    );
  } finally {
    await closePageSession(client);
  }
}

async function loadPage(url: string, options: CheckOptions, policy: SourceAcquisitionPolicy): Promise<LoadedPage> {
  const failed = (reason: string): LoadedPage => ({ url, title: "", via: undefined, page: null, reason });
  const savedPath = options.savedPages?.get(pageKey(url));
  if (savedPath) {
    if (fs.statSync(savedPath).size > MAX_PAGE_BYTES * 4) return failed("the saved page is larger than 20 MB");
    const isHtml = /\.x?html?$/i.test(savedPath);
    const saved = readPageText(decodeBody(fs.readFileSync(savedPath), ""), isHtml ? "text/html" : "");
    return { url, title: saved.title || path.basename(savedPath), via: "saved page", page: preparePage(saved.text) };
  }

  const opened = await policy.openPage(url, { timeoutMs: PAGE_TIMEOUT_MS, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5" });
  if (!opened.opened) return failed(describeDenial(opened.reason, opened.signals));
  const { response, finalUrl } = opened;
  const contentType = response.headers?.get("content-type") ?? "";
  if (!response.ok || !response.body) {
    await cancelResponseBody(response.body);
    return failed(response.ok ? "the site sent an empty page" : describeStatus(response.status));
  }
  if (contentType && !/text\/|html|xml|json|markdown/i.test(contentType)) {
    await cancelResponseBody(response.body);
    return failed(/pdf/i.test(contentType) ? "PDF files can't be read yet; save its text and pass --page" : `not a text page (${contentType.split(";")[0]})`);
  }
  const { bytes, truncated } = await readBody(response.body);
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return failed("PDF files can't be read yet; save its text and pass --page");

  const content = readPageText(decodeBody(bytes, contentType), contentType);
  if (content.problem === "blocked") return failed("the site showed a bot check instead of the page");
  if (content.problem === "needs-browser") {
    if (!options.browser) return failed("the page needs JavaScript; try --browser");
    const rendered = await readInBrowser(finalUrl, policy);
    const page = preparePage(rendered.text);
    if (page.tokens.length < 40) return failed("the page stayed empty in the browser too");
    return { url, title: rendered.title, via: "browser", page };
  }
  if (!content.text.trim()) return failed("the page has no text");
  const requested = new URL(url);
  const final = new URL(finalUrl);
  const incomplete = content.paywalled ? "the publisher marks this article as paid, so the rest may be behind the paywall"
    : truncated ? "only the first 5 MB of the page were read"
      : requested.pathname.length > 1 && final.pathname === "/" && !final.search ? "the link now leads to the site's home page"
        : undefined;
  return { url, title: content.title || final.hostname, via: "fetch", page: preparePage(content.text), ...(incomplete ? { incomplete } : {}) };
}

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string } | null)?.code ?? "";
  if (/abort|timed? ?out/i.test(`${(error as Error)?.name} ${message}`)) return `no answer within ${PAGE_TIMEOUT_MS / 1000} seconds`;
  if (/CERT|SSL|TLS|certificate/i.test(`${code} ${message}`)) return "the site's security certificate is not valid";
  if (/ECONN|EHOST|ENET|ENOTFOUND|socket|EPIPE/i.test(`${code} ${message}`)) return "the site could not be reached";
  return normalizeText(message).split("\n")[0]!.slice(0, 160);
}

export function judgeClaim(claim: CitedClaim, pages: ReadonlyMap<string, LoadedPage>): CheckedClaim {
  const matched: ReturnType<typeof matchClaim>[] = [];
  const sources = claim.urls.map((url): CheckedSource => {
    const loaded = pages.get(url);
    if (!loaded?.page) return { url, title: loaded?.title ?? "", verdict: "UNREADABLE", reason: loaded?.reason ?? "not read", passage: "", facts: [], notes: [] };
    const result = matchClaim(claim.text, loaded.page);
    if (loaded.incomplete && result.verdict === "NOT FOUND") {
      return { url, title: loaded.title, verdict: "UNREADABLE", reason: loaded.incomplete, via: loaded.via, passage: "", facts: result.facts, notes: [] };
    }
    matched.push(result);
    return {
      url, title: normalizeText(loaded.title).slice(0, 200), verdict: result.verdict, via: loaded.via, passage: result.passage, facts: result.facts,
      notes: loaded.incomplete ? [...result.notes, `Note: ${loaded.incomplete}.`] : result.notes
    };
  });
  return {
    id: claim.id, line: claim.line, text: normalizeText(claim.text), sources,
    verdict: combineVerdicts(matched, sources.filter((source) => source.verdict === "UNREADABLE").length)
  };
}

export async function checkReport(markdown: string, options: CheckOptions): Promise<CheckResult> {
  const report = parseReport(markdown);
  const policy = options.policy ?? new SourceAcquisitionPolicy({
    // A report often cites one site many times, so allow more requests per site but keep them spaced out.
    ...(process.env.WEB_TASK_AGENT_DOMAIN_MIN_DELAY_MS ? {} : { minDomainDelayMs: 400 }),
    ...(process.env.WEB_TASK_AGENT_DOMAIN_MAX_REQUESTS ? {} : { maxRequestsPerDomain: 60 })
  });
  if (options.browser) {
    const backend = await inspectCdpBackend();
    if (!backend.reachable) {
      throw new Error("--browser needs a browser with remote debugging on port 9222. Start one with `npm run lightpanda:start`, or start Chrome with --remote-debugging-port=9222.");
    }
  }

  const urls = [...new Set(report.claims.flatMap((claim) => claim.urls))];
  const shared = new Map<string, Promise<LoadedPage>>();
  const pages = new Map<string, LoadedPage>();
  const claims: CheckedClaim[] = [];
  const flush = () => {
    // Verdicts appear in report order, each as soon as its pages are in.
    while (claims.length < report.claims.length && report.claims[claims.length]!.urls.every((url) => pages.has(url))) {
      const judged = judgeClaim(report.claims[claims.length]!, pages);
      claims.push(judged);
      options.onClaim?.(judged);
    }
  };

  const queue = [...urls];
  const load = (url: string) => {
    const key = pageKey(url);
    let pending = shared.get(key);
    if (!pending) {
      pending = loadPage(url, options, policy).catch((error): LoadedPage => ({ url, title: "", via: undefined, page: null, reason: friendlyError(error) }));
      shared.set(key, pending);
    }
    return pending;
  };
  options.onProgress?.(0, urls.length);
  await Promise.all(Array.from({ length: options.browser ? 2 : PARALLEL_PAGES }, async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      pages.set(url, await load(url));
      options.onProgress?.(pages.size, urls.length);
      flush();
    }
  }));
  flush();

  const count = (verdict: Verdict) => claims.filter((claim) => claim.verdict === verdict).length;
  return {
    format: "web-task-agent/check@1",
    report: { name: options.name, title: normalizeText(report.title) },
    checkedAt: (options.now?.() ?? new Date()).toISOString(),
    summary: {
      claims: claims.length,
      pages: urls.length,
      pagesRead: [...pages.values()].filter((page) => page.page).length,
      found: count("FOUND"),
      partial: count("PARTIAL"),
      notFound: count("NOT FOUND"),
      unreadable: count("UNREADABLE"),
      uncited: report.uncited.length
    },
    claims,
    uncited: report.uncited
  };
}

/** Read `--page <url>=<file>` pairs. URLs may contain "=", so the split is at the last one. */
export function parseSavedPages(values: readonly string[]): Map<string, string> {
  const saved = new Map<string, string>();
  for (const value of values) {
    const split = value.lastIndexOf("=");
    const url = value.slice(0, split);
    const file = path.resolve(value.slice(split + 1));
    if (split < 1 || !/^https?:\/\//.test(url)) throw new Error(`--page expects <url>=<file>, got: ${value}`);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`saved page does not exist: ${file}`);
    saved.set(pageKey(url), file);
  }
  return saved;
}
