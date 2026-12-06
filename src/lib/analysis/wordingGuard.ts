/**
 * The fact guard for resume wording (FR-25). A suggested line may only use words
 * from the supporting course, the requirements it covers, the item name and a short
 * neutral list. Anything else (numbers, tools, results, claims) is rejected.
 */
import { contentTokens, tokenize } from '../text/normalize';
import { MAX_WORDING_CHARS } from '../types';

export interface WordingGuardResult {
  ok: boolean;
  reasons: string[];
}

/** Neutral words that add no facts. */
const NEUTRAL_WORDS = [
  'coursework', 'course', 'courses', 'relevant', 'lab', 'work', 'covering', 'including', 'in', 'progress',
  'completed', 'through', 'topics', 'concepts', 'fundamentals', 'project', 'class', 'study', 'studied',
];

/** Achievement, leadership and expertise words. Rejected unless the allowed texts use the word themselves. */
const CLAIM_WORDS = new Set([
  'led', 'lead', 'leading', 'managed', 'manage', 'supervised', 'mentored', 'spearheaded', 'directed', 'headed',
  'improved', 'improve', 'improving', 'increased', 'reduced', 'boosted', 'optimized', 'accelerated', 'enhanced',
  'saved', 'achieved', 'awarded', 'award', 'won', 'winner', 'recognized', 'honored', 'expert', 'expertise',
  'mastered', 'mastery', 'proficient', 'certified', 'published', 'launched', 'delivered', 'exceeded',
  'outperformed', 'record', 'top', 'best', 'successfully', 'excellence', 'excellent',
]);

const NUMBER_PATTERN = /\d+(?:\.\d+)?%?/g;

function numbersIn(text: string): string[] {
  return text.match(NUMBER_PATTERN) ?? [];
}

/** Stemmed vocabulary, plus joined course codes so "CMPE146" counts like "CMPE 146". */
function allowedVocabulary(texts: string[]): Set<string> {
  const vocab = new Set(contentTokens(NEUTRAL_WORDS.join(' ')));
  for (const text of texts) {
    for (const token of contentTokens(text)) vocab.add(token);
    const raw = tokenize(text);
    for (let i = 0; i + 1 < raw.length; i += 1) {
      if (/^[a-z]+$/.test(raw[i]) && /^\d+[a-z]?$/.test(raw[i + 1])) vocab.add(`${raw[i]}${raw[i + 1]}`);
    }
  }
  return vocab;
}

function checkShape(text: string, reasons: string[]): void {
  if (!text.trim()) reasons.push('The wording is empty.');
  if (/[\r\n]/.test(text.trim())) reasons.push('The wording must be one line.');
  if (text.trim().length > MAX_WORDING_CHARS) {
    reasons.push(`The wording is longer than ${MAX_WORDING_CHARS} characters.`);
  }
}

function checkNumbers(text: string, allowedTexts: string[], reasons: string[]): void {
  const allowed = new Set(allowedTexts.flatMap(numbersIn));
  const invented = numbersIn(text).filter((n) => !allowed.has(n));
  if (invented.length > 0) reasons.push(`The wording adds numbers not in your documents: ${invented.join(', ')}.`);
}

function checkClaims(text: string, vocab: Set<string>, reasons: string[]): void {
  const claims = tokenize(text).filter((t) => CLAIM_WORDS.has(t) && !vocab.has(contentTokens(t)[0] ?? t));
  if (claims.length > 0) reasons.push(`The wording claims results or roles not in your documents: ${claims.join(', ')}.`);
}

function checkVocabulary(text: string, vocab: Set<string>, reasons: string[]): void {
  // Numbers are judged by checkNumbers; here we only look at words.
  const unknown = contentTokens(text).filter((t) => !/^\d+(\.\d+)?$/.test(t) && !vocab.has(t));
  if (unknown.length > 0) {
    reasons.push(`The wording uses words not found in the course or requirement: ${[...new Set(unknown)].join(', ')}.`);
  }
}

/**
 * Rejects wording that contains: any number not present in the allowed sources; any content word (after stemming)
 * that is not in the allowed vocabulary; achievement or leadership claims; more than one line; over 300 characters.
 */
export function guardWording(wording: string, allowed: { texts: string[] }): WordingGuardResult {
  const reasons: string[] = [];
  checkShape(wording, reasons);
  if (wording.trim()) {
    const vocab = allowedVocabulary(allowed.texts);
    checkNumbers(wording, allowed.texts, reasons);
    checkClaims(wording, vocab, reasons);
    checkVocabulary(wording, vocab, reasons);
  }
  return { ok: reasons.length === 0, reasons };
}
