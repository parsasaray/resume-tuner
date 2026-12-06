/**
 * Rule-based transcript parser (FR-6). One course per row. Handles
 * pipe-separated rows ("CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A")
 * and whitespace-separated rows ("CMPE 146 Embedded Systems 3.0 A").
 * Lines that are not courses (name, IDs, headers, totals, GPA) are ignored.
 */
import type { ParsedCourse } from '../ai/provider';
import { NOT_CREDITED_GRADES, type CourseStatus } from '../types';

/** Grades that mean "no grade yet" (SPEC decision: course status from grade). */
const NO_GRADE = new Set(['', '[no grade]', 'no grade', 'ip', 'in progress', '-', '--', 'n/a', 'na', 'tbd']);

/** "[no grade]" -> null; otherwise the trimmed, upper-cased grade. */
export function normalizeGrade(grade: string | null | undefined): string | null {
  if (grade === null || grade === undefined) return null;
  const trimmed = grade.replace(/\s+/g, ' ').trim();
  if (NO_GRADE.has(trimmed.toLowerCase())) return null;
  return trimmed.toUpperCase();
}

/** FR-6: F, W, WU, NC give Not Credited; no grade gives In Progress; anything else Completed. */
export function gradeToStatus(grade: string | null | undefined): CourseStatus {
  const normalized = normalizeGrade(grade);
  if (normalized === null) return 'IN_PROGRESS';
  if ((NOT_CREDITED_GRADES as readonly string[]).includes(normalized)) return 'NOT_CREDITED';
  return 'COMPLETED';
}

/** Subject letters + catalog number at the start of a row: CMPE 146, EE 90, CS 46B, CMPE146. */
const CODE_RE = /^([A-Z]{2,6})\s?(\d{1,4}[A-Z]{0,2})(?![\w.])\s*\|?\s*/;
/** Words that look like a subject code but start non-course lines. */
const NOT_SUBJECTS = new Set(['GPA', 'ID', 'SID', 'DOB', 'TERM', 'TOTAL', 'TOTALS', 'UNITS', 'PAGE', 'CUM', 'AND']);

const TERM_RE = /\b(Fall|Spring|Summer|Winter)\s+(\d{4})\b/i;
const UNITS_RE = /\b(\d{1,2}(?:\.\d{1,2})?)\s*(?:units?|credits?|cr\.?|hrs?|hours?)(?![A-Za-z])/i;
const DECIMAL_UNITS_RE = /(?:^|\s)(\d{1,2}\.\d{1,2})(?=\s|$)/;
const LETTER_GRADE = /^(?:[A-D][+-]?|F|W|WU|NC|P|NP|CR|S|U|I|IP|AU|RD|INC)$/;
const NO_GRADE_TAIL = /(\[no grade\]|no grade|in progress|--|-|n\/a|tbd)$/i;

function titleCaseTerm(season: string, year: string): string {
  return `${season[0].toUpperCase()}${season.slice(1).toLowerCase()} ${year}`;
}

function parseUnits(value: string): number | null {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) && n >= 0 && n <= 30 ? n : null;
}

function hasLetters(text: string): boolean {
  return /[A-Za-z]/.test(text);
}

/** Pipe rows: each cell is classified as units, term, title or grade. */
function parsePipeRow(code: string, rest: string): ParsedCourse | null {
  const cells = rest.split('|').map((cell) => cell.trim());
  let title = '';
  let units: number | null = null;
  let term: string | null = null;
  let grade: string | null = null;
  for (const cell of cells) {
    const termMatch = TERM_RE.exec(cell);
    const unitsMatch = /^(\d{1,2}(?:\.\d{1,2})?)\s*(?:units?|credits?|cr\.?|hrs?)?$/i.exec(cell);
    if (unitsMatch && units === null) units = parseUnits(unitsMatch[1]);
    else if (termMatch && cell.length === termMatch[0].length && term === null) term = titleCaseTerm(termMatch[1], termMatch[2]);
    else if (!title) title = cell;
    else grade = normalizeGrade(cell);
  }
  if (!title || !hasLetters(title)) return null;
  return { code, title, units, term, grade };
}

/** Whitespace rows: pull out term, units and a trailing grade; what is left is the title. */
function parseSpacedRow(code: string, rest: string): ParsedCourse | null {
  let text = ` ${rest} `;
  let firstCut = text.length;
  let term: string | null = null;
  let units: number | null = null;

  const cut = (match: RegExpExecArray): void => {
    firstCut = Math.min(firstCut, match.index);
    text = `${text.slice(0, match.index)}${' '.repeat(match[0].length)}${text.slice(match.index + match[0].length)}`;
  };

  const termMatch = TERM_RE.exec(text);
  if (termMatch) {
    term = titleCaseTerm(termMatch[1], termMatch[2]);
    cut(termMatch);
  }
  const unitsMatch = UNITS_RE.exec(text) ?? DECIMAL_UNITS_RE.exec(text);
  if (unitsMatch) {
    units = parseUnits(unitsMatch[1]);
    cut(unitsMatch);
  }

  // A grade counts only after the units or term, so "Physics I" keeps its "I".
  let grade: string | null = null;
  const tail = text.slice(firstCut).trim();
  if (firstCut < text.length && tail) {
    if (LETTER_GRADE.test(tail.toUpperCase()) || NO_GRADE_TAIL.test(tail)) grade = normalizeGrade(tail);
  }

  const title = text.slice(0, firstCut).replace(/\s+/g, ' ').trim();
  if (!title || !hasLetters(title)) return null;
  return { code, title, units, term, grade };
}

/** Parses one line, or returns null when it is not a course row. */
export function parseCourseLine(line: string): ParsedCourse | null {
  const trimmed = line.replace(/^[\s•*-]+/, '').trim();
  const match = CODE_RE.exec(trimmed);
  if (!match || NOT_SUBJECTS.has(match[1])) return null;
  const code = `${match[1]} ${match[2]}`;
  const rest = trimmed.slice(match[0].length);
  if (!rest) return null;
  return rest.includes('|') ? parsePipeRow(code, rest) : parseSpacedRow(code, rest);
}

export function parseTranscript(text: string): ParsedCourse[] {
  const courses: ParsedCourse[] = [];
  for (const line of text.split(/\r?\n/)) {
    const course = parseCourseLine(line);
    if (course) courses.push(course);
  }
  return courses;
}
