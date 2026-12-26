/**
 * Reads a Markdown report and ties each cited sentence to the pages it cites.
 * Pure string work with no Node APIs, because the browser playground bundles this same file.
 */
import { splitSentences } from "./matcher";

export interface CitedClaim {
  /** Stays the same between runs while the sentence and its links stay the same. */
  id: string;
  line: number;
  text: string;
  urls: string[];
}

export interface ParsedReport {
  title: string;
  claims: CitedClaim[];
  /** Sentences that state a number or a quote but link to nothing. */
  uncited: { line: number; text: string }[];
}

interface Block {
  line: number;
  text: string;
  heading: number;
  quoted: boolean;
}

const OPEN = "\uE000";
const CLOSE = "\uE001";
const MARK = `${OPEN}\\d+${CLOSE}`;
const URL_BODY = "https?://[^\\s<>()\\[\\]\"'`|]+(?:\\([^\\s<>()]*\\)[^\\s<>()\\[\\]\"'`|]*)*";
const REFERENCE_HEADING = /^(?:\d+[.)]?\s*)?(?:references?|sources?|citations?|works cited|bibliography|footnotes?|endnotes?|links|further reading)(?:\s+(?:and|&)\s+\w+)?:?$/i;
const CITATION_LABEL = /^(?:\W*|\d+|[a-z]|sources?|links?|here|ref(?:erence)?s?|cite|citation|via|(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?)$/i;

function hash(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    first = Math.imul(first ^ value.charCodeAt(index), 0x01000193);
    second = Math.imul(second ^ value.charCodeAt(index), 0x85ebca6b);
  }
  return ((first >>> 0).toString(16).padStart(8, "0") + (second >>> 0).toString(16).padStart(8, "0")).slice(0, 12);
}

function cleanUrl(value: string): string {
  return value.replace(/[.,;:!?*_]+$/, "");
}

function urlsIn(text: string): string[] {
  return [...text.matchAll(new RegExp(URL_BODY, "g"))].map((match) => cleanUrl(match[0]));
}

function toBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let current: Block | null = null;
  let fence: string | null = null;
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/[\uE000\uE001]/g, "").replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, "")).split("\n");
  let start = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) start = end + 1;
  }
  const flush = () => { if (current) blocks.push(current); current = null; };
  for (let index = start; index < lines.length; index += 1) {
    const raw = lines[index]!;
    const fenceMark = /^\s*(```+|~~~+)/.exec(raw)?.[1];
    if (fence) {
      if (fenceMark && fenceMark.startsWith(fence)) fence = null;
      continue;
    }
    if (fenceMark) { flush(); fence = fenceMark; continue; }
    const quoted = /^\s*>/.test(raw);
    const line = raw.replace(/^(?:\s*>)+\s?/, "");
    if (!line.trim() || /^\s*(?:[-*_]\s*){3,}$/.test(line)) { flush(); continue; }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ line: index + 1, text: heading[2]!, heading: heading[1]!.length, quoted });
      continue;
    }
    if (/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/.test(line)) { flush(); continue; }
    const startsBlock = /^\s*(?:[-*+]|\d{1,3}[.)])\s+/.test(line) || /^\s*\|/.test(line) || /^\s*\[\^?[^\]]+\]:?\s/.test(line);
    if (startsBlock || (current && (current as Block).quoted !== quoted)) flush();
    if (current) (current as Block).text += ` ${line.trim()}`;
    else current = { line: index + 1, text: line.trim(), heading: 0, quoted };
  }
  flush();
  return blocks;
}

function stripFormatting(text: string): string {
  return text
    .replace(/<\/?[a-z][^<>]*>/gi, (tag) => /^<https?:/i.test(tag) ? tag : "")
    .replace(/\\([\\`*_{}[\]()#+.!|$~-])/g, "$1")
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(?<![\p{L}\p{N}*])\*(?=\S)([^*]*?\S)\*(?![\p{L}\p{N}*])/gu, "$1")
    .replace(/(?<![\p{L}\p{N}_])_(?=\S)([^_]*?\S)_(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/`([^`]*)`/g, "$1");
}

export function parseReport(markdown: string): ParsedReport {
  const blocks = toBlocks(markdown);
  const definitions = new Map<string, string[]>();
  const bodies: Block[] = [];
  let title = "";
  let referencesLevel = 0;
  let numberedReferences = false;

  for (const block of blocks) {
    if (block.heading > 0) {
      const text = stripFormatting(block.text).replace(new RegExp(`\\[([^\\]]*)\\]\\(${URL_BODY}\\)`, "g"), "$1").trim();
      if (!title && block.heading <= 2) title = text;
      if (REFERENCE_HEADING.test(text)) referencesLevel = block.heading;
      else if (referencesLevel > 0 && block.heading <= referencesLevel) referencesLevel = 0;
      continue;
    }
    const plain = block.text.replace(/\\([[\]])/g, "$1");
    const definition = /^\s*(?:[-*+]\s+)?\[(\^?[^\]]+)\]:?\s+(.*)$/.exec(plain);
    const urls = urlsIn(plain);
    if (definition && urls.length > 0 && !/^\s*\[[^\]]+\]\(/.test(plain) && (/^\s*\[[^\]]+\]:/.test(plain) || /^\d+$/.test(definition[1]!))) {
      definitions.set(definition[1]!.toLowerCase(), [...new Set(urls)]);
      continue;
    }
    const bold = stripFormatting(block.text).trim();
    if (REFERENCE_HEADING.test(bold)) { referencesLevel = 7; continue; }
    if (referencesLevel > 0) {
      const numbered = /^\s*(\d{1,3})[.)]\s/.exec(plain);
      if (numbered && urls.length > 0) {
        definitions.set(numbered[1]!, [...new Set(urls)]);
        numberedReferences = true;
      }
      continue;
    }
    bodies.push(block);
  }

  const claims: CitedClaim[] = [];
  const uncited: ParsedReport["uncited"] = [];
  const usedIds = new Set<string>();
  let previous: { line: number; text: string } | null = null;

  const addClaim = (line: number, text: string, urls: string[]) => {
    const existing = claims.find((claim) => claim.line === line && claim.text === text);
    if (existing) {
      existing.urls = [...new Set([...existing.urls, ...urls])];
      return;
    }
    const base = hash(`${text}\n${urls.join("\n")}`);
    let id = base;
    for (let copy = 2; usedIds.has(id); copy += 1) id = `${base}-${copy}`;
    usedIds.add(id);
    claims.push({ id, line, text, urls });
  };

  for (const block of bodies) {
    const links: { urls: string[]; label: string }[] = [];
    const mark = (urls: string[], label: string) => {
      links.push({ urls: urls.map(cleanUrl), label });
      return `${OPEN}${links.length - 1}${CLOSE}`;
    };
    const resolve = (id: string): string[] | undefined => definitions.get(id.trim().toLowerCase());
    // Parsing cost grows with the square of a pathological block, so very long blocks are cut.
    let text = block.text.slice(0, 20_000).replace(/\\([[\]()])/g, "$1");
    text = text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(new RegExp(`\\[((?:[^\\[\\]]|\\[[^\\[\\]]*\\])*)\\]\\(\\s*<?(${URL_BODY})>?(?:\\s+["'(][^)]*)?\\s*\\)`, "g"), (_whole, label: string, url: string) => mark([url], label))
      .replace(/\[([^\[\]]+)\]\((?!https?:)[^)\s]*\)/g, "$1")
      .replace(/\[\^([^\]]+)\]/g, (_whole, id: string) => { const urls = resolve(`^${id}`); return urls ? mark(urls, "") : ""; })
      .replace(/\[([^\[\]]+)\]\[([^\[\]]*)\]/g, (whole, label: string, id: string) => {
        const urls = resolve(id || label);
        if (urls && !/^\d+$/.test(label)) return mark(urls, label);
        return whole;
      })
      .replace(/\[([^\[\]]+)\](?!\()/g, (whole, id: string) => {
        const direct = resolve(id);
        if (direct) return mark(direct, /^\d+$/.test(id) ? "" : id);
        if (!/^\d+(?:\s*[-,;–]\s*\d+)+$/.test(id)) return whole;
        const ids = id.split(/\s*[,;]\s*/).flatMap((part) => {
          const [from, to] = part.split(/\s*[-–]\s*/).map(Number);
          return to && to > from! && to - from! < 20 ? Array.from({ length: to - from! + 1 }, (_, offset) => String(from! + offset)) : [part];
        });
        const urls = ids.flatMap((item) => resolve(item) ?? []);
        return urls.length > 0 ? mark(urls, "") : whole;
      })
      .replace(new RegExp(`<(${URL_BODY})>`, "g"), (_whole, url: string) => mark([url], ""))
      .replace(new RegExp(URL_BODY, "g"), (url) => mark([url], "") + url.slice(cleanUrl(url).length));
    if (numberedReferences) {
      // Exports from Google Docs flatten superscripts, leaving "a sentence.12" with a numbered source list.
      text = text.replace(/(?<=[\p{L}%)"”][.!?]["”]?)(\d{1,3})(?=\s|$)/gu, (whole, id: string) => {
        const urls = resolve(id);
        return urls ? mark(urls, "") : whole;
      });
    }
    text = stripFormatting(text).replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+/, "").replace(/^\s*\|\s*|\s*\|\s*$/g, "").replace(/\s*\|\s*/g, " - ");

    const words = text.replace(new RegExp(MARK, "g"), "").replace(/\b(?:sources?|via|see|ref(?:erence)?s?|and|read more)\b/gi, "").replace(/[^\p{L}\p{N}]+/gu, "");
    if (!words) {
      // "Source: [Reuters](...)" under a paragraph belongs to the sentence above it.
      const pointsBack = /\b(?:sources?|via|ref(?:erence)?s?)\b/i.test(text) || links.every((link) => CITATION_LABEL.test(link.label.trim()));
      if (previous && links.length > 0 && pointsBack) addClaim(previous.line, previous.text, [...new Set(links.flatMap((link) => link.urls))]);
      continue;
    }

    // A citation in brackets, or one that trails the full stop, is a pointer and not part of the sentence.
    const pointers = new Set<string>();
    const point = (group: string) => { for (const found of group.matchAll(new RegExp(MARK, "g"))) pointers.add(found[0]); return group; };
    text = text
      .replace(new RegExp(`[([]\\s*(?:(?:sources?|see|via|and|ref):?\\s*|[,;&+]\\s*|${MARK}\\s*)+[)\\]]`, "gi"), point)
      .replace(new RegExp(`([.!?]["')”’]*)((?:\\s*[([]?(?:\\s*(?:sources?:?|[,;])?\\s*${MARK})+\\s*[)\\]]?)+)(?=\\s*$|\\s+[^\\p{Ll}\\s]|\\s*\\n)`, "gu"), (_whole, stop: string, group: string) => `${point(group)}${stop}`);

    for (const sentence of splitSentences(text)) {
      const urls: string[] = [];
      const kept = sentence.text.replace(new RegExp(MARK, "g"), (found) => {
        const link = links[Number(found.slice(1, -1))]!;
        urls.push(...link.urls);
        const label = stripFormatting(link.label).trim();
        return pointers.has(found) || CITATION_LABEL.test(label) ? "" : label;
      });
      const clean = kept
        .replace(/[([]\s*(?:sources?|see|via|and|ref)?[\s:,;&+]*[)\]]/gi, "")
        .replace(/\s+([.,;:!?)])/g, "$1")
        .replace(/\s+/g, " ")
        .trim();
      const wordCount = (clean.match(/[\p{L}\p{N}]+/gu) ?? []).length;
      const checkable = /\d|["“][^"”]{8,}["”]/.test(clean);
      if (wordCount < 3 || (wordCount < 5 && !checkable)) {
        if (urls.length > 0 && previous && wordCount < 3) addClaim(previous.line, previous.text, [...new Set(urls)]);
        continue;
      }
      previous = { line: block.line, text: clean };
      if (urls.length > 0) addClaim(block.line, clean, [...new Set(urls)]);
      else if (checkable) uncited.push(previous);
    }
  }

  return { title: title || "Untitled report", claims, uncited: uncited.filter((item) => !claims.some((claim) => claim.line === item.line && claim.text === item.text)) };
}
