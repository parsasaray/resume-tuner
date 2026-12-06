/**
 * Rule-based job posting parser (FR-11). Finds the title, the company and the
 * requirement groups. Works for one-line postings ("Required: Python. Plus: SQL.")
 * and for multi-line postings with "Requirements:" bullet lists.
 */
import type { ParsedJob, ParsedRequirement } from '../ai/provider';
import { MAX_REQUIREMENT_CHARS, type Priority } from '../types';

type LabelKind = 'title' | 'company' | 'REQUIRED' | 'PREFERRED' | 'stop';

/** Labels in priority order: longer phrases first so "Preferred qualifications" beats "Qualifications". */
const LABELS: [string, LabelKind][] = [
  ['job title', 'title'],
  ['position title', 'title'],
  ['title', 'title'],
  ['position', 'title'],
  ['role', 'title'],
  ['company name', 'company'],
  ['company', 'company'],
  ['employer', 'company'],
  // FR-11: preferred, plus, nice to have
  ['preferred qualifications', 'PREFERRED'],
  ['preferred skills', 'PREFERRED'],
  ['preferred experience', 'PREFERRED'],
  ['desired qualifications', 'PREFERRED'],
  ['desired skills', 'PREFERRED'],
  ['bonus points', 'PREFERRED'],
  ['nice to haves', 'PREFERRED'],
  ['nice to have', 'PREFERRED'],
  ['nice-to-haves', 'PREFERRED'],
  ['nice-to-have', 'PREFERRED'],
  ['preferred', 'PREFERRED'],
  ['pluses', 'PREFERRED'],
  ['plus', 'PREFERRED'],
  ['bonus', 'PREFERRED'],
  ['desired', 'PREFERRED'],
  ['minimum qualifications', 'REQUIRED'],
  ['basic qualifications', 'REQUIRED'],
  ['required qualifications', 'REQUIRED'],
  ['required skills', 'REQUIRED'],
  ['requirements', 'REQUIRED'],
  ['required', 'REQUIRED'],
  ['must haves', 'REQUIRED'],
  ['must have', 'REQUIRED'],
  ['must-haves', 'REQUIRED'],
  ['must-have', 'REQUIRED'],
  ['qualifications', 'REQUIRED'],
  ["what you'll need", 'REQUIRED'],
  ['what you need', 'REQUIRED'],
  ["what you'll bring", 'REQUIRED'],
  ['what you will bring', 'REQUIRED'],
  ['what you bring', 'REQUIRED'],
  ["what we're looking for", 'REQUIRED'],
  ['what we are looking for', 'REQUIRED'],
  ['skills', 'REQUIRED'],
  // Sections that end a requirement list.
  ['responsibilities', 'stop'],
  ['duties', 'stop'],
  ['about the role', 'stop'],
  ['about the team', 'stop'],
  ['about us', 'stop'],
  ['about', 'stop'],
  ['benefits', 'stop'],
  ['perks', 'stop'],
  ['location', 'stop'],
  ['salary', 'stop'],
  ['pay', 'stop'],
  ['compensation', 'stop'],
  ['job type', 'stop'],
  ['employment type', 'stop'],
  ['duration', 'stop'],
  ['start date', 'stop'],
  ['department', 'stop'],
  ['team', 'stop'],
  ['overview', 'stop'],
  ['job description', 'stop'],
  ['description', 'stop'],
  ["what you'll do", 'stop'],
  ['what you will do', 'stop'],
  ['how to apply', 'stop'],
  ['schedule', 'stop'],
  ['equal opportunity', 'stop'],
];

const LABEL_KIND = new Map(LABELS);

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]");
}

/** A label followed by a colon, at a line start or after a sentence end. */
const LABEL_RE = new RegExp(
  `(^|[.;!?]\\s+)[ \\t]*(?:[-•*][ \\t]*)?(${LABELS.map(([label]) => escapeRe(label)).join('|')})[ \\t]*:`,
  'gim',
);

const BULLET_LINE = /^\s*(?:[-•*●▪◦–]\s*|[\p{Extended_Pictographic}\p{So}][\uFE0F\u200D]*\s*|\d{1,2}[.)]\s+)\S/u;
/** A short colon-less heading for duties ("Key Responsibilities", "Day-to-day duties") ends a list. */
const DUTIES_HEADING = /responsibilit|duties|what you(?:'|’|\s+wi)ll do/i;

interface LabelHit {
  start: number;
  end: number;
  kind: LabelKind;
  /** True when the label's content starts on the same line. */
  inline: boolean;
}

function kindOf(label: string): LabelKind {
  return LABEL_KIND.get(label.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ')) ?? 'stop';
}

function findLabels(text: string): LabelHit[] {
  const hits: LabelHit[] = [];
  for (const match of text.matchAll(LABEL_RE)) {
    const start = (match.index ?? 0) + match[1].length;
    const end = (match.index ?? 0) + match[0].length;
    const lineRest = text.slice(end).split('\n')[0];
    hits.push({ start, end, kind: kindOf(match[2]), inline: lineRest.trim().length > 0 });
  }
  // Heading lines without a colon ("Requirements") and unknown headings ending in ":" ("Benefits:").
  let offset = 0;
  for (const line of text.split('\n')) {
    const bare = line.trim().replace(/:$/, '').trim();
    const known = LABEL_KIND.get(bare.toLowerCase().replace(/’/g, "'"));
    const unknownHeading =
      !BULLET_LINE.test(line) &&
      ((/:\s*$/.test(line) && bare.split(/\s+/).length <= 6) || (DUTIES_HEADING.test(bare) && bare.split(/\s+/).length <= 4));
    const alreadyFound = hits.some((hit) => hit.start >= offset && hit.start <= offset + line.length);
    if (!alreadyFound && (known || unknownHeading)) {
      hits.push({ start: offset, end: offset + line.length, kind: known ?? 'stop', inline: false });
    }
    offset += line.length + 1;
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** First sentence of a field value: "Acme Devices. We are hiring." -> "Acme Devices". */
function firstClause(text: string): string {
  const line = text.split('\n')[0];
  return line.split(/\.(?:\s|$)/)[0].replace(/\s+/g, ' ').trim();
}

/**
 * A sentence break: a period after a lowercase letter, digit or an acronym of 2+ capitals, then a
 * capital ("Python. We", "RTOS. Experience"). Dotted abbreviations ("B.S. Computer", "U.S. Army") do not break.
 */
const SENTENCE_BREAK = /(?<=(?:[a-z0-9+#)]|\b[A-Z]{2,}))\.\s+(?=[A-Z])/;

/** A line of prose that ends an unbulleted list: an EEO statement or a "We ... ." sentence. */
const PROSE_LINE = /equal opportunity|^\s*(?:we|our|you|this)\b.*\.\s*$/i;

/** The contiguous bullet lines starting at the first bullet; blank lines between bullets are allowed. */
function bulletBlock(lines: string[]): string[] {
  const start = lines.findIndex((line) => BULLET_LINE.test(line));
  if (start === -1) return [];
  const block: string[] = [];
  for (const line of lines.slice(start)) {
    if (BULLET_LINE.test(line)) block.push(line);
    else if (line.trim() !== '') break;
  }
  return block;
}

/**
 * The group text. Inline content ("Required: Python; Git.") runs to the sentence end, plus any
 * bullet lines below it. A heading on its own line keeps its bullet lines, or, without bullets,
 * the lines up to the first blank line, so a closing paragraph is not read as a requirement.
 */
function groupText(content: string, inline: boolean): string {
  const [first, ...rest] = content.split('\n');
  const bullets = bulletBlock(rest);
  if (inline) return [first.split(SENTENCE_BREAK)[0], ...bullets].join('\n');
  if (bullets.length > 0) return bullets.join('\n');
  const lines = content.replace(/^\s*\n/, '').split('\n');
  const blank = lines.findIndex((line) => line.trim() === '');
  const kept = blank === -1 ? lines : lines.slice(0, blank);
  const prose = kept.findIndex((line, index) => index > 0 && PROSE_LINE.test(line));
  return (prose === -1 ? kept : kept.slice(0, prose)).join('\n');
}

const PREFERRED_HINT = /\b(?:preferred|a plus|is a plus|nice to have|nice-to-have|bonus)\b/i;

/** Removes "is a plus" / "(preferred)" style phrases from the requirement text. */
function stripPriorityWords(text: string): string {
  return text
    .replace(/\s*\((?:preferred|a plus|plus|nice to have|bonus|optional)\)\s*/gi, ' ')
    .replace(/\s*(?:,|-)?\s*(?:(?:is|are|would be|will be)\s+)?(?:a\s+)?(?:big\s+|huge\s+|strong\s+)?(?:plus|bonus)\s*$/i, '')
    .replace(/\s*(?:,|-)?\s*(?:(?:is|are)\s+)?(?:strongly\s+|highly\s+)?(?:preferred|desired)\s*$/i, '')
    .replace(/\s*(?:,|-)?\s*(?:(?:is|are|would be)\s+)?nice[ -]to[ -]have\s*$/i, '')
    .replace(/^(?:preferred|nice[ -]to[ -]have|bonus|plus)\s*[:-]?\s+/i, '')
    .trim();
}

function cleanItem(text: string): string {
  let item = text
    .replace(/^\s*\d{1,2}[.)]\s+/, '')
    .replace(/^[\s•●◦▪*–—-]+/, '')
    .replace(/^[\s\p{Extended_Pictographic}\p{So}\uFE0F\u200D]+/u, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:and|or)\s+/i, '')
    .replace(/[.;:,\s]+$/, '');
  if (item.length > MAX_REQUIREMENT_CHARS) item = item.slice(0, MAX_REQUIREMENT_CHARS).replace(/\s+\S*$/, '');
  return item;
}

/** Split on ";" when present, else on "," (FR-11 rule); always on bullets and newlines. */
function splitGroup(text: string): string[] {
  const pieces = text.split(/\n|•|●|▪|◦/);
  const items: string[] = [];
  for (const piece of pieces) {
    const parts = piece.includes(';') ? piece.split(';') : piece.split(',');
    items.push(...parts);
  }
  return items;
}

function requirementsFrom(text: string, groupPriority: Priority): ParsedRequirement[] {
  const result: ParsedRequirement[] = [];
  for (const raw of splitGroup(text)) {
    // A sentence saying "preferred" / "a plus" inside a Required list is Preferred.
    const priority: Priority = groupPriority === 'REQUIRED' && PREFERRED_HINT.test(raw) ? 'PREFERRED' : groupPriority;
    const item = cleanItem(stripPriorityWords(cleanItem(raw)));
    if (item && /[A-Za-z0-9]/.test(item)) result.push({ text: item, priority });
  }
  return result;
}

/** A short first line with no colon, used when the posting has no "Job title:" label. */
function fallbackTitle(text: string): string | null {
  const first = text.split('\n').map((line) => line.trim()).find((line) => line.length > 0);
  if (!first || first.includes(':') || first.length > 80 || first.split(/\s+/).length > 10 || /[.!?]$/.test(first)) {
    return null;
  }
  return first;
}

function dedupe(requirements: ParsedRequirement[]): ParsedRequirement[] {
  const seen = new Set<string>();
  return requirements.filter((req) => {
    const key = req.text.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseJobPosting(text: string): ParsedJob {
  const source = text.replace(/\r\n?/g, '\n');
  const hits = findLabels(source);
  let title: string | null = null;
  let company: string | null = null;
  const requirements: ParsedRequirement[] = [];

  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i];
    const next = hits[i + 1];
    const content = source.slice(hit.end, next ? next.start : source.length);
    if (hit.kind === 'title' && !title) title = firstClause(content) || null;
    else if (hit.kind === 'company' && !company) company = firstClause(content) || null;
    else if (hit.kind === 'REQUIRED' || hit.kind === 'PREFERRED') {
      requirements.push(...requirementsFrom(groupText(content, hit.inline), hit.kind));
    }
  }

  return { title: title ?? fallbackTitle(source), company, requirements: dedupe(requirements) };
}
