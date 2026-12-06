/**
 * The fact guard for resume wording (FR-25). A suggested line may only use words
 * from the supporting course, the requirements it covers, the item name and a short
 * neutral list. Anything else (numbers, tools, results, claims) is rejected.
 */
import { contentTokens, normalizeText, tokenize } from '../text/normalize';
import type { CourseStatus, MissingType } from '../types';
import { MAX_WORDING_CHARS } from '../types';

export interface WordingGuardResult {
  ok: boolean;
  reasons: string[];
}

/**
 * Neutral words that add no facts. Status and kind words ("in progress", "completed", "project") are not here:
 * they state a fact, so they are only allowed through `contextNeutralWords` for a course that supports them.
 */
const NEUTRAL_WORDS = [
  'coursework', 'course', 'courses', 'relevant', 'lab', 'work', 'covering', 'including', 'in',
  'through', 'topics', 'concepts', 'fundamentals', 'class', 'study', 'studied',
];

/**
 * Words that are true for this course and item only: "in progress" for an In Progress course, "completed" for a
 * Completed one, "project" for a Lab or Project Course item or a Project/Capstone course (FR-25).
 */
export function contextNeutralWords(
  type: MissingType,
  course: { title: string; status: CourseStatus },
): string[] {
  const words: string[] = [];
  if (course.status === 'IN_PROGRESS') words.push('progress');
  if (course.status === 'COMPLETED') words.push('completed');
  if (type === 'LAB_OR_PROJECT_COURSE' || /\b(project|projects|capstone)\b/i.test(course.title)) words.push('project');
  return words;
}

/** Achievement, leadership and expertise words. Rejected unless the allowed texts use the word themselves. */
const CLAIM_WORDS = new Set([
  'led', 'lead', 'leading', 'managed', 'manage', 'supervised', 'mentored', 'spearheaded', 'directed', 'headed',
  'improved', 'improve', 'improving', 'increased', 'reduced', 'boosted', 'optimized', 'accelerated', 'enhanced',
  'saved', 'achieved', 'awarded', 'award', 'won', 'winner', 'recognized', 'honored', 'expert', 'expertise',
  'mastered', 'mastery', 'proficient', 'certified', 'published', 'launched', 'delivered', 'exceeded',
  'outperformed', 'record', 'top', 'best', 'successfully', 'excellence', 'excellent',
]);

/** Any Unicode decimal digits, after NFKC (so fullwidth digits become ASCII and others stay digits). */
const NUMBER_PATTERN = /\p{Nd}+(?:\.\p{Nd}+)?%?/gu;

function numbersIn(text: string): string[] {
  return normalizeText(text).match(NUMBER_PATTERN) ?? [];
}

/** Stemmed vocabulary, plus joined course codes so "CMPE146" counts like "CMPE 146". */
function allowedVocabulary(texts: string[], neutral: string[]): Set<string> {
  const vocab = new Set(contentTokens([...NEUTRAL_WORDS, ...neutral].join(' ')));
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
 * The tokenizer only sees a-z and 0-9, so a letter or digit outside that alphabet (Cyrillic, Arabic-Indic digits)
 * would never be checked. Reject any such character unless the allowed texts use it too (accented titles).
 */
function checkForeignCharacters(text: string, allowedTexts: string[], reasons: string[]): void {
  const allowed = new Set(normalizeText(allowedTexts.join(' ')));
  const foreign = [...normalizeText(text)].filter((ch) => /[\p{L}\p{N}]/u.test(ch) && !/[a-z0-9]/.test(ch) && !allowed.has(ch));
  if (foreign.length > 0) {
    reasons.push(`The wording uses characters not found in the course or requirement: ${[...new Set(foreign)].join(', ')}.`);
  }
}

/**
 * Rejects wording that contains: any number not present in the allowed sources; any content word (after stemming)
 * that is not in the allowed vocabulary (plus `neutral`, from `contextNeutralWords`); any letter or digit outside
 * a-z and 0-9 that the allowed texts do not use; achievement or leadership claims; more than one line; over 300 characters.
 */
export function guardWording(wording: string, allowed: { texts: string[]; neutral?: string[] }): WordingGuardResult {
  const reasons: string[] = [];
  checkShape(wording, reasons);
  if (wording.trim()) {
    const vocab = allowedVocabulary(allowed.texts, allowed.neutral ?? []);
    checkNumbers(wording, allowed.texts, reasons);
    checkForeignCharacters(wording, allowed.texts, reasons);
    checkClaims(wording, vocab, reasons);
    checkVocabulary(wording, vocab, reasons);
  }
  return { ok: reasons.length === 0, reasons };
}
