/**
 * Small text helpers shared by the parsers, the matcher and the fact guards.
 * Pure functions, safe on client and server.
 */

/** Lowercase, straighten quotes/dashes, collapse whitespace. Keeps + # . for "C++", "C#", ".NET". */
export function normalizeText(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Collapse whitespace only (keeps case). */
export function squash(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'the', 'of', 'in', 'on', 'for', 'to', 'with', 'or', 'at', 'by', 'as', 'is', 'are', 'be',
  'from', 'using', 'use', 'used', 'via', 'into', 'that', 'this', 'your', 'our', 'their', 'etc',
]);

/** Very light stemmer: enough to equate "systems"/"system", "structures"/"structure", "embedded"/"embed". */
export function stem(token: string): string {
  let t = token;
  if (t.length > 4 && t.endsWith('ies')) t = `${t.slice(0, -3)}y`;
  else if (t.length > 4 && t.endsWith('sses')) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us') && !t.endsWith('is')) t = t.slice(0, -1);
  if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith('ed')) t = t.slice(0, -2);
  if (t.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(t)) t = t.slice(0, -1);
  return t;
}

/** Word tokens (keeps c++, c#, .net, node.js). */
export function tokenize(input: string): string[] {
  const text = normalizeText(input);
  const matches = text.match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g);
  return matches ?? [];
}

/** Stemmed tokens without stopwords. */
export function contentTokens(input: string): string[] {
  return tokenize(input)
    .filter((t) => !STOPWORDS.has(t))
    .map(stem);
}

export function tokenSet(input: string): Set<string> {
  return new Set(contentTokens(input));
}

/** Jaccard similarity of stemmed content tokens, 0..1. */
export function similarity(a: string, b: string): number {
  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let shared = 0;
  for (const t of sa) if (sb.has(t)) shared += 1;
  return shared / (sa.size + sb.size - shared);
}

/** True when `needle` occurs in `haystack` as a whole phrase (case/spacing-insensitive). */
export function containsPhrase(haystack: string, needle: string): boolean {
  const h = ` ${normalizeText(haystack).replace(/[^a-z0-9+#.]+/g, ' ')} `;
  const n = normalizeText(needle).replace(/[^a-z0-9+#.]+/g, ' ').trim();
  if (!n) return false;
  return h.includes(` ${n} `);
}

/** "cmpe 146" / "CMPE146" / "cmpe-146" -> "cmpe146". */
export function normalizeCourseCode(code: string): string {
  return normalizeText(code).replace(/[^a-z0-9]/g, '');
}

/** True when a course code appears in the text, ignoring spacing ("CMPE146" matches "CMPE 146"). */
export function containsCourseCode(text: string, code: string): boolean {
  const target = normalizeCourseCode(code);
  if (!target) return false;
  const compact = normalizeText(text).replace(/[^a-z0-9]+/g, ' ');
  const words = compact.split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i += 1) {
    if (words[i] === target) return true;
    if (i + 1 < words.length && `${words[i]}${words[i + 1]}` === target) return true;
  }
  return false;
}

/** First sentence of a text, capped in length, always ending with a period. */
export function firstSentence(input: string, maxLength = 220): string {
  const text = squash(input);
  if (!text) return '';
  const match = text.match(/^.*?[.!?](?=\s|$)/);
  let sentence = (match ? match[0] : text).trim();
  if (sentence.length > maxLength) sentence = `${sentence.slice(0, maxLength - 1).trimEnd()}.`;
  if (!/[.!?]$/.test(sentence)) sentence += '.';
  return sentence;
}

export function capitalizeFirst(input: string): string {
  const text = input.trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}
