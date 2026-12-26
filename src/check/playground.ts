/** Runs in the browser playground: pasted sentences against pasted page text, with nothing sent anywhere. */
import { matchClaim, normalizeText, preparePage, splitSentences } from "./matcher";
import { readPageText } from "./page-text";
import { renderRows } from "./render-html";
import type { CheckedClaim } from "./run";

const MAX_SENTENCES = 60;

export function checkPasted(report: string, pageText: string): { html: string; claims: CheckedClaim[] } {
  const plain = normalizeText(report)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/^[ ]*(?:#{1,6}|[-*+>]|\d{1,3}[.)])[ ]+/gm, "");
  const isHtml = /^\s*<(?:!doctype|html|head|body|div|p|article)\b/i.test(pageText);
  const page = preparePage(readPageText(pageText, isHtml ? "text/html" : "text/plain").text);
  const claims = splitSentences(plain)
    .filter((sentence) => (sentence.text.match(/[\p{L}\p{N}]+/gu) ?? []).length >= 3)
    .slice(0, MAX_SENTENCES)
    .map((sentence, index): CheckedClaim => {
      const { verdict, facts, passage, notes } = matchClaim(sentence.text, page);
      return {
        id: String(index + 1), line: plain.slice(0, sentence.start).split("\n").length, text: sentence.text, verdict,
        sources: [{ url: "", title: "Pasted page text", verdict, passage, facts, notes }]
      };
    });
  return { html: renderRows(claims), claims };
}
