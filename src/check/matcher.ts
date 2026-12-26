/**
 * Decides whether a page contains the quotes, numbers, dates and names a claim credits to it.
 * Pure string work with no Node APIs, because the browser playground bundles this same file.
 */

export type PageVerdict = "FOUND" | "PARTIAL" | "NOT FOUND";
export type Verdict = PageVerdict | "UNREADABLE";
export type FactKind = "quote" | "number" | "date" | "name";
/** "elsewhere": the value is on the page, but attached to something else. */
export type FactStatus = "found" | "elsewhere" | "missing";

export interface FactResult {
  kind: FactKind;
  text: string;
  status: FactStatus;
  /** Exact page wording that satisfied the fact, used for highlighting. */
  match?: string;
  /** For a missing quote, the nearest wording on the page. */
  closest?: string;
}

export interface MatchResult {
  verdict: PageVerdict;
  facts: FactResult[];
  passage: string;
  notes: string[];
}

interface NumberToken {
  key: string;
  text: string;
  start: number;
  end: number;
  year: number | null;
  value: number | null;
  /** Size of one unit in the last written decimal place, so "1.6 million" is 100,000. */
  step: number;
}

interface DateToken {
  text: string;
  start: number;
  end: number;
  year: number | null;
  month: number | null;
  day: number | null;
}

interface PageSentence {
  text: string;
  start: number;
  words: Set<string>;
  numbers: NumberToken[];
  dates: DateToken[];
}

export interface PreparedPage {
  text: string;
  sentences: PageSentence[];
  tokens: { value: string; start: number; end: number }[];
  /** " word word word " with one space between tokens, for exact phrase search. */
  joined: string;
  /** Offset in `joined` where each token starts. */
  joinedStarts: number[];
}

const STOP_WORDS = new Set((
  "a about above after again all also although am an and any are as at be because been before being below between both but by can could did do does " +
  "doing down during each either for from further had has have having he her here hers him his how however i if in into is it its itself just let like may me might more most much must my no nor not now of off on once only or other " +
  "our ours out over own per said same say says she should since so some such than that the their theirs them then there these they this those though through thus to too under until up upon us very via was we were what when where which while who whom whose why will with within without would yet you your yours " +
  "according report reported reports source sources around roughly approximately nearly almost least"
).split(" "));

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_PATTERN = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)";

const SMALL_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
};
const TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const NUMBER_WORDS = `(?:(?:${TENS})-(?:one|two|three|four|five|six|seven|eight|nine)|${Object.keys(SMALL_NUMBERS).sort((a, b) => b.length - a.length).join("|")})`;
const MULTIPLIERS: Record<string, number> = {
  hundred: 1e2, thousand: 1e3, k: 1e3, million: 1e6, mn: 1e6, m: 1e6, billion: 1e9, bn: 1e9, b: 1e9, trillion: 1e12, tn: 1e12, t: 1e12
};

const NUMBER_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}.,:/]|\\p{L}-)" +
  "(?<currency>(?:US|A|C|CA|AU|NZ|HK|S)?\\$|€|£|¥|₹|(?:USD|EUR|GBP|JPY|INR|CHF)\\s)?\\s?" +
  `(?<value>\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:[:/]\\d+)+|\\d+(?:\\.\\d+){2,}|\\d+(?:\\.\\d+)?|${NUMBER_WORDS}(?![\\p{L}-]))` +
  "(?:\\s?±\\s?\\d+(?:\\.\\d+)?)?" +
  "(?:\\s?(?<multiplier>hundred|thousand|million|billion|trillion|mn|bn|tn|[KkMmBbT](?![\\p{L}\\p{N}]))(?![\\p{L}]))?" +
  "(?:[\\s-]?(?<unit>%|percentage[\\s-]points?|percent(?!age)|per\\s?cent|pp(?!\\p{L})|(?:US\\s)?dollars?|euros?|pounds\\ssterling|yen|USD|EUR|GBP))?",
  "giu"
);

const CURRENCY_NAMES: Array<[RegExp, string]> = [
  [/\$|dollar|usd/i, "$"], [/€|euro|eur/i, "€"], [/£|pound|gbp/i, "£"], [/¥|yen|jpy/i, "¥"], [/₹|inr/i, "₹"], [/chf/i, "chf"]
];

const RISE = /\b(?:ris(?:e|es|en|ing)|rose|increas(?:e|ed|es|ing)|gr(?:ew|ow|ows|own|owing|owth)|climb(?:s|ed|ing)?|gain(?:s|ed|ing)?|jump(?:s|ed|ing)?|surg(?:e|ed|es|ing)|higher|up|more|longer|faster|greater|larger|bigger|over budget)\b/i;
const FALL = /\b(?:fall(?:s|en|ing)?|fell|declin(?:e|ed|es|ing)|decreas(?:e|ed|es|ing)|drop(?:s|ped|ping)?|shr(?:ink|inks|ank|unk|inking)|slump(?:s|ed|ing)?|reduc(?:e|ed|es|ing|tion)|lower|down|less|fewer|shorter|slower|smaller|under budget)\b/i;
const AT_LEAST = /\b(?:more than|over|above|at least|exceed(?:s|ed|ing)?|greater than|no less than)\s*$/i;
const AT_MOST = /\b(?:less than|fewer than|under|below|at most|no more than|up to)\s*$/i;
const COMPARISON = /\b(?:more|less|fewer|greater|lower|higher) than (?=[\d$€£¥₹]|about|around)|\bup to\b/gi;
const PAST_VALUE = /\b(?:was|were|had|previous(?:ly)?|former(?:ly)?|original(?:ly)?|initial(?:ly)?|used to|earlier|before|old|from|once)\b/i;
const NEGATION = /\b(?:not|never|cannot|without|neither|nor|no|no longer|fail(?:s|ed)? to|den(?:y|ies|ied))\b|n't\b/i;

/** One spelling for typographic variants, and no control characters that could reach a terminal. */
export function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u00AB\u00BB]/g, "\"")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, "");
}

function stem(word: string): string {
  let value = word.toLowerCase().replace(/'s$|'/g, "");
  if (value.length > 5 && value.endsWith("ies")) return `${value.slice(0, -3)}y`;
  for (const suffix of ["ing", "ed", "es", "s"]) {
    if (value.length > suffix.length + 3 && value.endsWith(suffix) && !value.endsWith("ss")) {
      value = value.slice(0, -suffix.length);
      break;
    }
  }
  return value.length > 4 && value.endsWith("e") ? value.slice(0, -1) : value;
}

function contentWords(text: string): string[] {
  return (text.match(/\p{L}[\p{L}\p{N}']*/gu) ?? [])
    .filter((word) => !STOP_WORDS.has(word.toLowerCase()) && !(word.toLowerCase() in SMALL_NUMBERS))
    .map(stem)
    .filter((word) => word.length > 1);
}

const ABBREVIATION = /(?:^|[\s("'])(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|approx|Fig|Figs|No|Nos|Vol|al|Inc|Corp|Ltd|Co|Gov|Sen|Rep|Gen|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec|(?:\p{Lu}\.)*\p{Lu})\.$/u;

export function splitSentences(text: string): { text: string; start: number }[] {
  const sentences: { text: string; start: number }[] = [];
  const push = (from: number, to: number) => {
    const raw = text.slice(from, to);
    const trimmed = raw.trim();
    if (trimmed) sentences.push({ text: trimmed, start: from + raw.indexOf(trimmed) });
  };
  let from = 0;
  for (const boundary of text.matchAll(/\n+|[.!?]+["')\]]*(?=\s+["'(\[]*[\p{Lu}\p{N}\uE000])/gu)) {
    const end = boundary.index + boundary[0].length;
    if (!boundary[0].startsWith("\n") && ABBREVIATION.test(text.slice(Math.max(from, end - 16), end))) continue;
    push(from, end);
    from = end;
  }
  push(from, text.length);
  return sentences;
}

function extractDates(text: string): DateToken[] {
  const dates: DateToken[] = [];
  const add = (match: RegExpMatchArray, year: string | undefined, month: string | number | undefined, day: string | undefined) => {
    const start = match.index!;
    if (dates.some((item) => start < item.end && start + match[0].length > item.start)) return;
    const monthNumber = typeof month === "number" ? month : month ? MONTHS.findIndex((name) => name.startsWith(month.slice(0, 3).toLowerCase())) + 1 : null;
    dates.push({ text: match[0].trim(), start, end: start + match[0].length, year: year ? Number(year) : null, month: monthNumber || null, day: day ? Number(day) : null });
  };
  for (const match of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) add(match, match[1], Number(match[2]), match[3]);
  for (const match of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_PATTERN})\\b\\.?(?:,?\\s+(\\d{4})\\b)?`, "g"))) add(match, match[3], match[2], match[1]);
  for (const match of text.matchAll(new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s?%)(?:,?\\s+(\\d{4})\\b)?`, "g"))) add(match, match[3], match[1], match[2]);
  for (const match of text.matchAll(new RegExp(`\\b(${MONTH_PATTERN})\\.?,?\\s+(\\d{4})\\b`, "g"))) add(match, match[2], match[1], undefined);
  return dates.sort((left, right) => left.start - right.start);
}

function parseNumbers(text: string, dates: DateToken[]): NumberToken[] {
  const tokens: Array<NumberToken & { kind: string; multiplier: number; bare: boolean }> = [];
  for (const match of text.matchAll(NUMBER_PATTERN)) {
    const groups = match.groups!;
    const raw = groups.value!;
    const start = match.index + (match[0].length - match[0].trimStart().length);
    const end = match.index + match[0].length;
    if (dates.some((date) => start < date.end && end > date.start)) continue;
    if (text[start - 1] === "[" && text[end] === "]") continue;
    if (/^(?:st|nd|rd|th)\b/i.test(text.slice(end)) && /^\d+$/.test(raw)) continue;
    const isWord = /^\p{L}/u.test(raw);
    const atomic = /[:/]|\..*\./.test(raw);
    const parts = raw.toLowerCase().split("-");
    const numeric = atomic ? null : isWord ? parts.reduce((sum, part) => sum + (SMALL_NUMBERS[part] ?? 0), 0) : Number(raw.replace(/,/g, ""));
    const currency = groups.currency ?? (/dollar|euro|sterling|yen|usd|eur|gbp/i.test(groups.unit ?? "") ? groups.unit : undefined);
    let multiplierName: string | undefined = groups.multiplier;
    let tokenEnd = end;
    // "5 m" is metres unless money says otherwise.
    if (multiplierName === "m" && !currency) {
      multiplierName = undefined;
      tokenEnd = start + text.slice(start, end).search(/\s?m/);
    }
    const kind = /%|percent(?!age)|per\s?cent/i.test(groups.unit ?? "") ? "%"
      : /^(?:percentage|pp)/i.test(groups.unit ?? "") ? "pp"
        : currency ? CURRENCY_NAMES.find(([pattern]) => pattern.test(currency))?.[1] ?? "$" : "#";
    const year = kind === "#" && !multiplierName && /^(?:1[5-9]|20)\d\d$/.test(raw) ? Number(raw) : null;
    tokens.push({
      key: "", text: text.slice(start, tokenEnd).trim(), start, end: tokenEnd, year, kind, value: numeric,
      step: 10 ** -(atomic ? 0 : raw.split(".")[1]?.length ?? 0),
      multiplier: multiplierName ? MULTIPLIERS[multiplierName.toLowerCase()]! : 1,
      bare: kind === "#" && !multiplierName
    });
  }
  // "10-15%" and "$2 to 3 billion": the unit belongs to both ends of the range.
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    if (!next || token.value === null || next.value === null || !/^\s?(?:-|to)\s?$/.test(text.slice(token.end, next.start))) return;
    if (token.bare && !next.bare) token.kind = next.kind;
    if (token.multiplier === 1 && next.multiplier > 1) token.multiplier = next.multiplier;
    if (next.kind === "#" && token.kind !== "#" && token.kind !== "%") next.kind = token.kind;
  });
  return tokens.map(({ text: tokenText, start, end, year, kind, value, step, multiplier }) => ({
    text: tokenText, start, end, year, step: step * multiplier,
    value: value === null ? null : Number((value * multiplier).toPrecision(12)),
    key: value === null ? `=${tokenText}` : `${kind}${Number((value * multiplier).toPrecision(12))}`
  }));
}

export function preparePage(rawText: string): PreparedPage {
  const text = normalizeText(rawText);
  const sentences = splitSentences(text).map((sentence) => {
    const dates = extractDates(sentence.text);
    return { ...sentence, words: new Set(contentWords(sentence.text)), dates, numbers: parseNumbers(sentence.text, dates) };
  });
  const tokens: PreparedPage["tokens"] = [];
  const joinedStarts: number[] = [];
  let joined = " ";
  for (const match of text.matchAll(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu)) {
    const value = match[0].toLowerCase().replace(/'/g, "");
    joinedStarts.push(joined.length);
    joined += `${value} `;
    tokens.push({ value, start: match.index, end: match.index + match[0].length });
  }
  return { text, sentences, tokens, joined, joinedStarts };
}

function phraseTokens(value: string): string[] {
  return (value.toLowerCase().replace(/'/g, "").match(/[\p{L}\p{N}]+/gu) ?? []);
}

/** Index of the first token at or after `offset` in the joined text. */
function tokenAt(page: PreparedPage, offset: number): number {
  let low = 0;
  let high = page.joinedStarts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (page.joinedStarts[middle]! < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function findPhrase(page: PreparedPage, phrase: string, from = 0): { first: number; last: number } | null {
  const words = phraseTokens(phrase);
  if (words.length === 0) return null;
  const offset = page.joined.indexOf(` ${words.join(" ")} `, from === 0 ? 0 : (page.joinedStarts[from] ?? page.joined.length) - 1);
  if (offset < 0) return null;
  const first = tokenAt(page, offset + 1);
  return { first, last: first + words.length - 1 };
}

function findQuote(page: PreparedPage, quote: string): { start: number; end: number; first: number } | null {
  // An omission ("...") or an editor's [insertion] splits a quote into parts that must appear in order.
  const parts = quote.split(/\s*(?:\.{3,}|\[[^\]]*\])\s*/).filter((part) => phraseTokens(part).length > 0);
  let from = 0;
  while (parts.length > 0) {
    const head = findPhrase(page, parts[0]!, from);
    if (!head) return null;
    let last = head.last;
    const complete = parts.slice(1).every((part) => {
      const next = findPhrase(page, part, last + 1);
      if (!next || next.first - last > 120) return false;
      last = next.last;
      return true;
    });
    if (complete) return { start: page.tokens[head.first]!.start, end: page.tokens[last]!.end, first: head.first };
    from = head.first + 1;
  }
  return null;
}

function closestWording(page: PreparedPage, quote: string): string | undefined {
  const words = phraseTokens(quote);
  const size = words.length;
  if (size < 3 || page.tokens.length === 0) return undefined;
  const wanted = new Map<string, number>();
  for (const word of words) wanted.set(word, (wanted.get(word) ?? 0) + 1);
  const seen = new Map<string, number>();
  let hits = 0;
  let best = { hits: 0, first: 0 };
  page.tokens.forEach(({ value }, index) => {
    if (wanted.has(value)) {
      seen.set(value, (seen.get(value) ?? 0) + 1);
      if (seen.get(value)! <= wanted.get(value)!) hits += 1;
    }
    const leaving = page.tokens[index - size]?.value;
    if (leaving !== undefined && wanted.has(leaving)) {
      if (seen.get(leaving)! <= wanted.get(leaving)!) hits -= 1;
      seen.set(leaving, seen.get(leaving)! - 1);
    }
    if (hits > best.hits) best = { hits, first: Math.max(0, index - size + 1) };
  });
  if (best.hits / size < 0.6) return undefined;
  const last = Math.min(page.tokens.length - 1, best.first + size - 1);
  return page.text.slice(page.tokens[best.first]!.start, page.tokens[last]!.end).replace(/\s+/g, " ");
}

/** The first few content words after a number, which say what is being counted. */
function countedWords(sentence: string, token: NumberToken): string[] {
  const following = sentence.slice(token.end).split(/[,;:.()\d$€£"]|\s-\s|\band\b|\bbut\b|\bwhile\b/)[0] ?? "";
  // "40 light-years" is not "40 years", so a hyphenated unit stays one word.
  return contentWords(following.replace(/(\p{L})-(?=\p{L})/gu, "$1")).slice(0, 3);
}

/** Does the page's figure round to the one in the claim? "13.798" does for "13.8", and "530,506" for "530,000". */
function roundsTo(page: NumberToken, claim: NumberToken): boolean {
  if (page.value === null || claim.value === null || page.key === claim.key || page.key[0] !== claim.key[0] || page.year !== null || claim.year !== null) return false;
  const difference = Math.abs(page.value - claim.value);
  if (claim.value === 0 || page.step >= claim.step && Number.isInteger(claim.value / 10) === false) return false;
  return difference / claim.value <= 0.05 && difference < claim.step || (claim.value >= 100 && claim.value % 10 === 0 && difference / claim.value <= 0.005);
}

function rangeRole(sentence: string, token: { start: number }): "from" | "to" | null {
  const before = /\b(from|to)\s+(?:about |around |roughly |nearly |just |a )?$/i.exec(sentence.slice(0, token.start));
  return before ? before[1]!.toLowerCase() as "from" | "to" : null;
}

/** "15-20" and "10 to 15", but not "from 60 to 15 seconds", which is a change. */
function inRange(sentence: string, token: NumberToken): boolean {
  const before = /(\S+\s)?[\d.,]*\d\S{0,2}\s?(?:-|to)\s?$/i.exec(sentence.slice(0, token.start));
  if (before) return !/^from\s$/i.test(before[1] ?? "");
  return /^\s?(?:-|to)\s?[$€£]?\d/.test(sentence.slice(token.end)) && rangeRole(sentence, token) !== "from";
}

interface Clause { start: number; end: number; text: string }

function splitClauses(sentence: string): Clause[] {
  const clauses: Clause[] = [];
  let start = 0;
  const push = (end: number) => clauses.push({ start, end, text: sentence.slice(start, end) });
  for (const boundary of sentence.matchAll(/[,;:](?=\s)|\s(?:but|while|whereas|although|and|compared (?:with|to)|versus)\s/g)) {
    push(boundary.index);
    start = boundary.index + boundary[0].length;
  }
  push(sentence.length);
  return clauses;
}

function clauseAt(clauses: Clause[], position: number): Clause {
  return clauses.find((clause) => position < clause.end) ?? clauses.at(-1)!;
}

function clauseAround(sentence: string, position: number): string {
  return clauseAt(splitClauses(sentence), position).text;
}

const YEAR = /\b(?:1[5-9]|20)\d\d\b/g;

/** "Two decades" or "one of the" says too little to compete with a figure. */
function isSmallWord(token: NumberToken): boolean {
  return (SMALL_NUMBERS[token.text.toLowerCase()] ?? 10) < 10;
}

/** The page sentence that reads most like the claim, and the figures in it that the claim doesn't have. */
interface Twin { sentence: number; shared: number; unexplained: Set<string>; counting: Set<string> }

function findTwin(claimWords: string[], numbers: NumberToken[], page: PreparedPage): Twin | null {
  let twin: Twin | null = null;
  page.sentences.forEach((sentence, index) => {
    const shared = claimWords.filter((word) => sentence.words.has(word)).length;
    if (shared < 2 || shared / claimWords.length < 0.5) return;
    if (twin && (shared < twin.shared || (shared === twin.shared && sentence.words.size >= page.sentences[twin.sentence]!.words.size))) return;
    const left = numbers.map((token) => token.key);
    const unexplained = new Set<string>();
    const counting = new Set<string>();
    for (const token of sentence.numbers) {
      const position = left.indexOf(token.key);
      if (position >= 0) left.splice(position, 1);
      else if (token.year === null && !isSmallWord(token)) {
        unexplained.add(token.key[0]!);
        const unit = countedWords(sentence.text, token)[0];
        if (unit) counting.add(unit);
      }
    }
    twin = { sentence: index, shared, unexplained, counting };
  });
  return twin;
}

/** "Farms used 61%, households 23%": is one of the claim's own words tied to a different number here? */
function tiedToAnother(sentence: PageSentence, clauses: Clause[], candidate: NumberToken, subjects: string[]): boolean {
  const own = clauseAt(clauses, candidate.start);
  // The first word that sits on one side only decides: "households", not "used".
  for (const word of subjects) {
    const homes = clauses.filter((clause) => contentWords(clause.text).includes(word));
    if (homes.length === 0) continue;
    if (homes.includes(own)) {
      if (homes.length === 1) return false;
      continue;
    }
    if (homes.some((clause) => sentence.numbers.some((other) => other.key !== candidate.key && other.key[0] === candidate.key[0]
      && other.year === null && !isSmallWord(other) && other.start >= clause.start && other.start < clause.end))) return true;
  }
  return false;
}

interface NumberHit {
  sentence: number;
  token: NumberToken;
  strength: number;
}

function findNumber(claim: string, claimWords: string[], token: NumberToken, page: PreparedPage, numbers: NumberToken[], names: string[], twin: Twin | null): { hit: NumberHit | null; strong: boolean; rounded: NumberHit | null } {
  const counted = countedWords(claim, token);
  const role = rangeRole(claim, token);
  const wanted = new Set(claimWords);
  const clause = clauseAt(splitClauses(claim), token.start);
  const subjects = [...names.flatMap(contentWords), ...contentWords(claim.slice(clause.start, token.start))];
  const claimYears: string[] = claim.match(YEAR) ?? [];
  const speaksOfPast = PAST_VALUE.test(claim);
  const isVersion = /\b(?:version|release)\s*$/i.test(claim.slice(0, token.start));
  const clauseWords = [...new Set(contentWords(clause.text))];
  const covers = (sentence: PageSentence) => clauseWords.filter((word) => sentence.words.has(word)).length;
  let best: NumberHit | null = null;
  let rounded: NumberHit | null = null;
  let strong = false;
  let sameUnit = false;
  page.sentences.forEach((sentence, index) => {
    for (const candidate of sentence.numbers) {
      if (candidate.key !== token.key) {
        if (!roundsTo(candidate, token)) continue;
        const near = claimWords.filter((word) => sentence.words.has(word)).length + (counted.length > 0 && countedWords(sentence.text, candidate)[0] === counted[0] ? 2 : 0);
        if (near >= 2 && (!rounded || near > rounded.strength)) rounded = { sentence: index, token: candidate, strength: near };
        continue;
      }
      // Table cells and headings carry little context of their own, so borrow the neighbours'.
      const words = sentence.words.size >= 5 ? sentence.words : new Set([
        ...sentence.words, ...(page.sentences[index - 1]?.words ?? []), ...(page.sentences[index + 1]?.words ?? [])
      ]);
      const shared = [...wanted].filter((word) => words.has(word)).length;
      const pageCounted = countedWords(sentence.text, candidate);
      const sameThing = counted.some((word) => pageCounted.includes(word));
      // "Farms used 61% of the water, households 23%" leaves the second "of the water" out.
      const elliptical = pageCounted.length === 0 && candidate.key[0] === "%";
      const takenByAnother = !sameThing && !elliptical && counted.length > 0 && sentence.numbers.concat(page.sentences[index - 1]?.numbers ?? [], page.sentences[index + 1]?.numbers ?? [])
        .some((other) => other !== candidate && other.key !== token.key && [sentence, page.sentences[index - 1], page.sentences[index + 1]]
          .some((owner) => owner?.numbers.includes(other) && countedWords(owner.text, other).includes(counted[0]!)));
      const pageRole = rangeRole(sentence.text, candidate);
      const wrongRole = role !== null && pageRole !== null && role !== pageRole;
      const enough = sameThing || shared >= 2 || (wanted.size > 0 ? shared / wanted.size >= 0.34 : numbers.every((other) => sentence.numbers.some((item) => item.key === other.key)));
      const clauses = splitClauses(sentence.text);
      const pageClause = clauseAt(clauses, candidate.start).text;
      const clauseYears: string[] = pageClause.match(YEAR) ?? [];
      const pageYears = clauseYears.length > 0 ? clauseYears : sentence.text.match(YEAR) ?? [];
      const otherYear = token.year === null && claimYears.length > 0 && pageYears.length > 0 && !claimYears.some((year) => pageYears.includes(year));
      const oldValue = pageRole === "from" && role === null && !speaksOfPast && (RISE.test(pageClause) || FALL.test(pageClause));
      // "Rivals such as the Osprey X charge at 65 watts" says nothing about the Kestrel the claim names.
      const rivalValue = sentence.numbers.some((other) => other.key !== candidate.key && counted.length > 0 && countedWords(sentence.text, other)[0] === counted[0]);
      const otherSubject = rivalValue && names.length > 0 && !names.some((name) => sentence.text.includes(name)) && extractNames(pageClause).some((name) => !claim.includes(name));
      // The sentence that reads like the claim gives another figure, so a match further away is a coincidence.
      const contradictedByTwin = token.year === null && !isVersion && twin !== null && twin.sentence !== index && twin.unexplained.has(token.key[0]!)
        && !(covers(sentence) >= Math.max(3, clauseWords.length * 0.6, covers(page.sentences[twin.sentence]!)))
        && (shared <= twin.shared / 2 || (shared < twin.shared && (counted.length === 0 || twin.counting.has(counted[0]!) || token.key[0] === "%")));
      const oneEndOfRange = !inRange(claim, token) && inRange(sentence.text, candidate);
      const isStrong = enough && !oneEndOfRange && !otherSubject && !contradictedByTwin && !takenByAnother && !wrongRole && !otherYear && !oldValue && !(token.year === null && tiedToAnother(sentence, clauses, candidate, subjects));
      const strength = (isStrong ? 100 : 0) + shared + (sameThing ? 2 : 0);
      if (!best || strength > best.strength) best = { sentence: index, token: candidate, strength };
      strong ||= isStrong;
      sameUnit ||= isStrong && (sameThing || counted.length === 0 || pageCounted.length === 0);
    }
  });
  // "40 years" is a worse match for "40 light-years" than "40.66 light-years" is.
  return { hit: best, strong: strong && (sameUnit || rounded === null), rounded };
}

const NOT_NAMES = new Set([
  ...MONTHS, "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "ai", "ceo", "cto", "cfo", "api", "pdf", "i", "q1", "q2", "q3", "q4", "fy", "usd", "eur", "gbp"
]);

/** "Python 3.10" and "Kestrel 9" are names. Their numbers only mean something together with the word before. */
const NUMBERED_NAME = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}&'-]*\s\d+(?:\.\d+)*(?![\d,]*\d|\.\d|\s?(?:%|percent|hundred|thousand|million|billion|trillion)|[\p{L}/:])/gu;

function extractNumberedNames(claim: string, page: PreparedPage, dates: DateToken[]): { text: string; start: number; end: number }[] {
  return [...claim.matchAll(NUMBERED_NAME)]
    .map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }))
    .filter((item) => {
      const [word, number] = item.text.split(" ");
      if (NOT_NAMES.has(word!.toLowerCase()) || STOP_WORDS.has(word!.toLowerCase()) || /^(?:1[5-9]|20)\d\d$/.test(number!)) return false;
      if (dates.some((date) => item.start < date.end && item.end > date.start)) return false;
      const opensSentence = /^["'(\s]*$/.test(claim.slice(0, item.start));
      return !opensSentence || findPhrase(page, item.text) !== null;
    });
}

function extractNames(claim: string): string[] {
  const names: string[] = [];
  const pattern = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}&'.-]*(?:\s+(?:(?:of|for|de|van|von|der|la)\s+(?:the\s+)?)?\p{Lu}[\p{L}\p{N}&'.-]*)*/gu;
  for (const match of claim.matchAll(pattern)) {
    let words = match[0].replace(/'s$|[.'-]+$/g, "").split(/\s+/);
    // "Earth-size" and "Python-based" are descriptions, not names.
    if (/^\p{Lu}\p{Ll}+-\p{Ll}+$/u.test(words[0]!)) words = words.slice(1);
    const opensSentence = /^["'(\s]*$/.test(claim.slice(0, match.index)) || /[:.!?]["')]*\s*$/.test(claim.slice(0, match.index));
    while (words.length > 0 && STOP_WORDS.has(words[0]!.toLowerCase())) words = words.slice(1);
    // A lone capitalised word at the start of a sentence is usually just an ordinary word.
    if (opensSentence && words.length === 1 && !/\p{L}.*\p{Lu}/u.test(words[0]!)) continue;
    if (opensSentence && words.length > 1 && /(?:ly|ing)$/.test(words[0]!)) words = words.slice(1);
    const name = words.join(" ");
    if (name.length < 2 || words.every((word) => NOT_NAMES.has(word.toLowerCase()))) continue;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

function findName(page: PreparedPage, name: string): { status: FactStatus; match?: string } {
  const words = name.split(/\s+/);
  const locate = (phrase: string) => {
    const hit = findPhrase(page, phrase) ?? findPhrase(page, `${phrase}s`);
    return hit ? page.text.slice(page.tokens[hit.first]!.start, page.tokens[hit.last]!.end) : undefined;
  };
  // "Chief Executive Jane Doe" still counts when the page only says "Jane Doe".
  const full = locate(name) ?? (words.length > 2 ? locate(words.slice(-2).join(" ")) : undefined);
  if (full) return { status: "found", match: full };
  const partial = words.length > 1 ? locate(words.at(-1)!) : undefined;
  return partial ? { status: "elsewhere", match: partial } : { status: "missing" };
}

function dateMatches(claim: DateToken, page: DateToken): FactStatus {
  if (claim.month !== page.month) return "missing";
  if (claim.day !== null && claim.day !== page.day) return "missing";
  if (claim.year !== null && page.year !== null && claim.year !== page.year) return "missing";
  return claim.year !== null && page.year === null ? "elsewhere" : "found";
}

function trimPassage(text: string, focus: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= 520) return flat;
  const start = Math.max(0, Math.min(focus - 200, flat.length - 500));
  const cut = flat.slice(start, start + 500);
  return `${start > 0 ? "... " : ""}${cut.replace(start > 0 ? /^\S*\s/ : /^/, "").replace(/\s\S*$/, "")} ...`;
}

export function matchClaim(rawClaim: string, page: PreparedPage): MatchResult {
  const claim = normalizeText(rawClaim).replace(/\s+/g, " ").trim();
  const quotes: string[] = [];
  const outside = claim.replace(/"([^"]{2,1200})"|(?<![\p{L}\p{N}])'([^']{12,1200})'(?![\p{L}\p{N}])/gu, (whole: string, double?: string, single?: string) => {
    const quote = (double ?? single)!.trim();
    if (phraseTokens(quote).length < 2) return whole.slice(1, -1);
    quotes.push(quote);
    return " \" ";
  });
  const dates = extractDates(outside);
  const numberedNames = extractNumberedNames(outside, page, dates);
  const numbers = parseNumbers(outside, dates).filter((token) => {
    if (numberedNames.some((name) => token.start < name.end && token.end > name.start)) return false;
    const word = SMALL_NUMBERS[token.text.toLowerCase()];
    return word === undefined || word >= 10;
  });
  const names = extractNames(outside).filter((name) => !numberedNames.some((item) => item.text.startsWith(`${name} `)));
  names.push(...new Set(numberedNames.map((item) => item.text)));
  const nameWords = new Set(names.flatMap((name) => contentWords(name)));
  const claimWords = [...new Set(contentWords(outside))];
  const subjectWords = claimWords.filter((word) => !nameWords.has(word));

  const facts: FactResult[] = [];
  const notes: string[] = [];
  const votes = new Map<number, number>();
  const vote = (sentence: number, weight: number) => votes.set(sentence, (votes.get(sentence) ?? 0) + weight);
  const sentenceAt = (offset: number) => {
    let index = page.sentences.findIndex((sentence) => sentence.start > offset);
    if (index < 0) index = page.sentences.length;
    return Math.max(0, index - 1);
  };
  let anchor: { sentence: number; position: number; claimPosition: number } | null = null;

  for (const quote of quotes) {
    const hit = findQuote(page, quote);
    if (hit) {
      // "they do not [show that napping improves health]": the quote is exact, but the "not" was left out.
      const lead = page.tokens.slice(Math.max(0, hit.first - 3), hit.first)
        .filter((token) => !/[.!?;:"\n]/.test(page.text.slice(token.end, hit.start))).map((token) => token.value);
      const dropped = lead.find((word) => /^(?:not|never|cannot|no|without)$|^(?:is|are|was|were|do|does|did|would|could|should|wo|ca|have|has|had)nt$/.test(word));
      const cutNegation = dropped !== undefined && !NEGATION.test(outside.split(" \" ")[quotes.indexOf(quote)] ?? outside);
      if (cutNegation) notes.push(`The page has "${page.text.slice(page.tokens[Math.max(0, hit.first - 3)]!.start, hit.start).trim()}" right before this quote.`);
      facts.push({ kind: "quote", text: quote, status: cutNegation ? "elsewhere" : "found", match: page.text.slice(hit.start, hit.end).replace(/\s+/g, " ") });
      vote(sentenceAt(hit.start), 50);
      continue;
    }
    const closest = closestWording(page, quote);
    facts.push({ kind: "quote", text: quote, status: "missing", ...(closest ? { closest } : {}) });
    if (closest) {
      vote(sentenceAt(page.text.replace(/\s/g, " ").indexOf(closest)), 40);
      notes.push(`Closest wording on the page: "${closest}"`);
    }
  }

  const twin = findTwin(claimWords, numbers, page);
  for (const token of numbers) {
    const { hit, strong, rounded } = findNumber(outside, claimWords, token, page, numbers, numbers.filter((other) => other.key[0] === token.key[0] && other.year === null).length === 1 ? names : [], twin);
    let status: FactStatus = !hit ? "missing" : strong ? "found" : "elsewhere";
    let match = hit?.token.text;
    if (!strong && rounded) {
      facts.push({ kind: "number", text: token.text, status: "elsewhere", match: rounded.token.text });
      notes.push(`The page has a more precise figure than ${token.text}: ${rounded.token.text}.`);
      vote(rounded.sentence, 10);
      continue;
    }
    if (token.year !== null && status !== "found") {
      page.sentences.forEach((sentence, index) => {
        const dated = sentence.dates.find((date) => date.year === token.year);
        if (!dated || status === "found") return;
        const shared = claimWords.filter((word) => sentence.words.has(word)).length;
        status = shared >= 2 ? "found" : "elsewhere";
        match = String(token.year);
        if (status === "found") vote(index, 3);
      });
    }
    facts.push({ kind: token.year !== null ? "date" : "number", text: token.text, status, ...(match ? { match } : {}) });
    if (status === "elsewhere") notes.push(`${token.text} is on the page, but attached to something else.`);
    if (hit && strong) {
      vote(hit.sentence, 10);
      if (token.year === null) anchor ??= { sentence: hit.sentence, position: hit.token.start, claimPosition: token.start };
    }
  }

  for (const date of dates) {
    let status: FactStatus = "missing";
    let match: string | undefined;
    const twinHasOtherDate = twin !== null && page.sentences[twin.sentence]!.dates.length > 0
      && !page.sentences[twin.sentence]!.dates.some((candidate) => dateMatches(date, candidate) !== "missing");
    page.sentences.forEach((sentence, index) => {
      for (const candidate of sentence.dates) {
        let result = dateMatches(date, candidate);
        if (result === "missing" || status === "found") continue;
        // A dateline is short and applies to the whole page. Any other date belongs to its own sentence.
        const shared = claimWords.filter((word) => sentence.words.has(word)).length;
        const isDateline = sentence.words.size < 5 || candidate.start < 40 && index < 12;
        if (result === "found" && ((!isDateline && shared === 0 && claimWords.length > 0) || (twinHasOtherDate && shared < twin!.shared))) result = "elsewhere";
        status = result;
        match = candidate.text;
        if (result === "found") vote(index, 8);
      }
    });
    facts.push({ kind: "date", text: date.text, status, ...(match ? { match } : {}) });
    if ((status as FactStatus) === "elsewhere") {
      notes.push(date.year !== null && !match!.includes(String(date.year)) ? `The page gives ${match} without a year.` : `${date.text} is on the page, but attached to something else.`);
    }
  }

  const twinText = twin ? page.sentences[twin.sentence]!.text : "";
  for (const name of names) {
    const result = findName(page, name);
    // "Python 3.15 was released in October 2023" when the matching sentence is about Python 3.12.
    const word = /^(.+\s)\d+(?:\.\d+)*$/.exec(name)?.[1];
    if (word && result.status === "found") {
      const numbered = [...twinText.matchAll(NUMBERED_NAME)].map((match) => match[0]).filter((item) => item.startsWith(word));
      if (numbered.length > 0 && !numbered.includes(name)) {
        facts.push({ kind: "name", text: name, status: "elsewhere", match: numbered[0]! });
        notes.push(`The closest sentence says ${numbered[0]}, not ${name}.`);
        continue;
      }
    }
    facts.push({ kind: "name", text: name, ...result });
  }

  // The passage shown is the sentence with the most evidence; shared wording breaks ties.
  let bestSentence = 0;
  let bestScore = -1;
  let bestOverlap = 0;
  page.sentences.forEach((sentence, index) => {
    const shared = claimWords.filter((word) => sentence.words.has(word)).length;
    const overlap = claimWords.length > 0 ? shared / claimWords.length : 0;
    const score = (votes.get(index) ?? 0) + overlap * 9;
    if (score > bestScore) {
      bestScore = score;
      bestSentence = index;
    }
    bestOverlap = Math.max(bestOverlap, overlap);
  });

  // Show the sentence the figure was found in, not a lookalike without it.
  if (anchor && quotes.length === 0 && !page.sentences[bestSentence]!.numbers.some((item) => numbers.some((token) => token.year === null && token.key === item.key))) bestSentence = anchor.sentence;

  const hard = facts.filter((fact) => fact.kind !== "name");
  const nameFacts = facts.filter((fact) => fact.kind === "name");
  let verdict: PageVerdict;
  if (hard.length > 0) {
    verdict = hard.every((fact) => fact.status === "found") ? "FOUND"
      : hard.every((fact) => fact.status === "missing") ? "NOT FOUND" : "PARTIAL";
  } else {
    const namesFound = nameFacts.length > 0 && nameFacts.every((fact) => fact.status === "found");
    // Wording can be spread over a page, so only a page that shares almost nothing counts as a miss.
    const onPage = new Set(page.sentences.flatMap((sentence) => [...sentence.words]));
    const pageOverlap = claimWords.length > 0 ? claimWords.filter((word) => onPage.has(word)).length / claimWords.length : 0;
    const enoughWording = bestOverlap >= (namesFound ? 0.5 : 0.75) && (namesFound || subjectWords.length >= 3);
    verdict = enoughWording ? "FOUND" : bestOverlap >= 0.3 || pageOverlap >= 0.4 || nameFacts.some((fact) => fact.status !== "missing") ? "PARTIAL" : "NOT FOUND";
    if (verdict !== "FOUND") notes.push("There is no quote, number or date to look up, so only the wording was compared. A paraphrase can land here.");
  }
  const missingNames = nameFacts.filter((fact) => fact.status !== "found");
  if (verdict === "FOUND" && missingNames.length > 0) verdict = "PARTIAL";

  if (verdict === "FOUND" && (anchor || quotes.length === 0) && page.sentences.length > 0) {
    const sentence = page.sentences[anchor?.sentence ?? bestSentence]!.text;
    const pageClause = anchor ? clauseAround(sentence, anchor.position) : sentence;
    const claimClause = anchor ? clauseAround(outside, anchor.claimPosition) : outside;
    const bounds = (text: string, position: number) => AT_LEAST.test(text.slice(0, position)) ? "least" : AT_MOST.test(text.slice(0, position)) ? "most" : null;
    const claimBound = anchor ? bounds(outside, anchor.claimPosition) : null;
    const pageBound = anchor ? bounds(sentence, anchor.position) : null;
    const direction = (text: string) => {
      const plain = text.replace(COMPARISON, " ");
      return RISE.test(plain) === FALL.test(plain) ? null : RISE.test(plain) ? "up" : "down";
    };
    const claimDirection = direction(claimClause);
    const pageDirection = direction(pageClause);
    if (NEGATION.test(claimClause.replace(/\bno (?:more|less|fewer) than\b/gi, "")) !== NEGATION.test(pageClause.replace(/\bno (?:more|less|fewer) than\b/gi, ""))) {
      verdict = "PARTIAL";
      notes.push("One side says \"not\" and the other doesn't. Read the passage.");
    } else if (claimDirection && pageDirection && claimDirection !== pageDirection) {
      verdict = "PARTIAL";
      notes.push("The report and the page describe opposite directions. Read the passage.");
    } else if (claimBound && pageBound && claimBound !== pageBound) {
      verdict = "PARTIAL";
      notes.push("One side says \"at least\" and the other says \"at most\". Read the passage.");
    }
  }

  const sentence = page.sentences[bestSentence];
  const showPassage = sentence && (bestScore >= 1.5);
  const focusText = facts.find((fact) => fact.match && sentence?.text.includes(fact.match))?.match ?? facts.find((fact) => fact.closest)?.closest;
  return {
    verdict,
    facts,
    notes,
    passage: showPassage ? trimPassage(sentence.text, focusText ? Math.max(0, sentence.text.indexOf(focusText)) : 0) : ""
  };
}

const VERDICT_RANK: Record<FactStatus, number> = { missing: 0, elsewhere: 1, found: 2 };

/** A sentence can cite several pages. Each fact only has to be on one of them. */
export function combineVerdicts(results: MatchResult[], unreadable: number): Verdict {
  if (results.length === 0) return "UNREADABLE";
  if (results.some((result) => result.verdict === "FOUND")) return "FOUND";
  const best = results[0]!.facts.map((_, index) => Math.max(...results.map((result) => VERDICT_RANK[result.facts[index]?.status ?? "missing"])));
  const flagged = results.some((result) => result.verdict === "PARTIAL" && result.facts.every((fact) => fact.status === "found"));
  if (best.length > 0 && best.every((rank) => rank === 2) && !flagged) return "FOUND";
  if (results.some((result) => result.verdict === "PARTIAL")) return "PARTIAL";
  return unreadable > 0 ? "UNREADABLE" : "NOT FOUND";
}
