/**
 * Turns a fetched page into readable text without running any of it.
 * Pure string work with no Node APIs, because the browser playground bundles this same file.
 */

export interface PageText {
  title: string;
  text: string;
  /** Why the page can't be judged, when what came back isn't the article. */
  problem: "blocked" | "needs-browser" | null;
  /** The publisher marks the article as paid, so missing words may just be behind the paywall. */
  paywalled: boolean;
}

const SKIPPED = new Set(["script", "style", "noscript", "template", "svg", "iframe", "object", "select", "textarea", "math"]);
const INLINE = new Set([
  "a", "abbr", "acronym", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd", "label", "mark",
  "q", "s", "samp", "small", "span", "strike", "strong", "time", "tt", "u", "var", "wbr"
]);
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", shy: "", lsquo: "'", rsquo: "'", sbquo: "'",
  ldquo: "\"", rdquo: "\"", bdquo: "\"", laquo: "\"", raquo: "\"", ndash: "-", mdash: "-", minus: "-", hellip: "...", bull: "-", middot: "·",
  euro: "€", pound: "£", yen: "¥", cent: "¢", copy: "©", reg: "®", trade: "™", deg: "°", times: "×", divide: "÷", plusmn: "±", frac12: "1/2",
  frac14: "1/4", frac34: "3/4", sup2: "2", sup3: "3", micro: "µ", para: "¶", sect: "§"
};
const ACCENTS: Record<string, string> = { grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303", uml: "\u0308", ring: "\u030A", cedil: "\u0327" };

export function decodeEntities(value: string): string {
  return value.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-zA-Z][a-zA-Z\d]{1,24}));?/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) {
      if (Object.hasOwn(ENTITIES, name)) return ENTITIES[name]!;
      const accent = /^([a-zA-Z])(grave|acute|circ|tilde|uml|ring|cedil)$/.exec(name);
      return accent ? (accent[1]! + ACCENTS[accent[2]!]!).normalize("NFC") : whole;
    }
    const code = decimal ? Number(decimal) : Number.parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}

/** A single forward pass, so hostile markup can't make it slow. */
export function htmlToText(html: string): { title: string; text: string } {
  const out: string[] = [];
  let title = "";
  let position = 0;
  while (position < html.length) {
    const open = html.indexOf("<", position);
    if (open < 0) { out.push(html.slice(position).replace(/\s+/g, " ")); break; }
    if (open > position) out.push(html.slice(position, open).replace(/\s+/g, " "));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end < 0) break;
      position = end + 3;
      continue;
    }
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z\d:-]*)|^<[!?]/.exec(html.slice(open, open + 64));
    if (!tag) { out.push("<"); position = open + 1; continue; }
    let end = open + tag[0].length;
    let quote = "";
    for (; end < html.length; end += 1) {
      const character = html[end]!;
      if (quote) { if (character === quote) quote = ""; }
      else if ((character === "\"" || character === "'") && html[end - 1] === "=") quote = character;
      else if (character === ">") break;
    }
    position = end + 1;
    const name = tag[2]?.toLowerCase();
    if (!name) continue;
    if (!tag[1] && (SKIPPED.has(name) || name === "title") && html[end - 1] !== "/") {
      const closing = new RegExp(`</${name}\\s*>`, "gi");
      closing.lastIndex = position;
      const close = closing.exec(html);
      const contentEnd = close ? close.index : html.length;
      if (name === "title" && !title) title = decodeEntities(html.slice(position, contentEnd)).replace(/\s+/g, " ").trim();
      position = close ? close.index + close[0].length : html.length;
      out.push(name === "title" ? "\n" : " ");
      continue;
    }
    if (name === "td" || name === "th" || name === "sup" || name === "sub" || name === "img") out.push(" ");
    else if (!INLINE.has(name)) out.push("\n");
  }
  const text = decodeEntities(out.join("")).replace(/[^\S\n]+/g, " ").replace(/ ?\n[\s]*/g, "\n").trim();
  return { title, text };
}

const CHALLENGE = /just a moment|checking your browser|verify(?:ing)? (?:that )?you are (?:a )?human|are you a robot|unusual traffic|access denied|access to this page has been denied|enable javascript and cookies|complete the security check|captcha|request blocked/i;

export function readPageText(body: string, contentType: string): PageText {
  if (/html|xml/i.test(contentType) || (!contentType && /^\s*<(?:!doctype|html|head|body)/i.test(body))) {
    const { title, text } = htmlToText(body);
    const words = (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
    const problem = words < 400 && CHALLENGE.test(`${title}\n${text}`) ? "blocked" : words < 40 && /<script/i.test(body) ? "needs-browser" : null;
    return { title, text: title && !text.startsWith(title) ? `${title}\n${text}` : text, problem, paywalled: /"isAccessibleForFree"\s*:\s*"?false/i.test(body) };
  }
  // Plain text wraps lines inside a paragraph, so only blank lines and list items separate blocks.
  const text = body.replace(/\r\n?/g, "\n").replace(/(\S)[^\S\n]*\n(?![^\S\n]*(?:\n|[-*+#|>]|\d+[.)]))[^\S\n]*/g, "$1 ").replace(/\n{2,}/g, "\n").trim();
  return { title: "", text, problem: null, paywalled: false };
}
