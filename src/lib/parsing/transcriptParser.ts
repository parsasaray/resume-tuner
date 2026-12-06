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

/** Subject letters + catalog number at the start of a row: CMPE 146, EE 90, CS 46B, CMPE146, CMPE-146, CMPE 180-92. */
const CODE_RE = /^([A-Z]{2,6})[\s-]?(\d{1,4}[A-Z]{0,2}(?:-\d{1,3})?)(?![\w.])\s*\|?\s*/;
/** A row whose first column is the term: "Fall 2025 CMPE 131 Software Engineering I 3.00 A". */
const TERM_PREFIX_RE = /^(Fall|Spring|Summer|Winter)\s+(\d{4})\s+(?=[A-Z]{2,6}[\s-]?\d)/i;
/** Words that look like a subject code but start non-course lines. */
const NOT_SUBJECTS = new Set(['GPA', 'ID', 'SID', 'DOB', 'TERM', 'TOTAL', 'TOTALS', 'UNITS', 'PAGE', 'CUM', 'AND']);

const TERM_RE = /\b(Fall|Spring|Summer|Winter)\s+(\d{4})\b/i;
const UNITS_RE = /\b(\d{1,2}(?:\.\d{1,2})?)\s*(?:units?|credits?|hrs?|hours?)(?![A-Za-z])/i;
/** "3 cr" / "3 cr." in lower case only: an upper-case "CR" after the units is the grade (FR-6). */
const CR_UNITS_RE = /\b(\d{1,2}(?:\.\d{1,2})?)\s*cr\.?(?![A-Za-z])/;
/** Repeat and withdraw markers that may follow the grade: "F *", "F 0.000 R", "W Withdrew". */
const GRADE_MARKERS = new Set(['R', '*', '(R)', 'REPEATED', '(REPEATED)', 'WITHDREW', 'WITHDRAWN', 'E', 'I/E']);
const DECIMAL_UNITS_RE = /(?:^|\s)(\d{1,2}\.\d{1,2})(?=\s|$)/;
const LETTER_GRADE = /^(?:[A-D][+-]?|F|W|WU|NC|P|NP|CR|S|U|I|IP|AU|RD|INC)$/;
const NO_GRADE_TAIL = /(\[no grade\]|no grade|in progress|--|-|n\/a|tbd)$/i;
/** Numeric columns after the units (earned units, grade points) that are not the grade. */
const NUMBER_TOKEN = /^\d+(?:\.\d+)?$/;
/** Grades that may sit between the title and the units ("Data Structures A 3.0"). "C" and "I" are left out: "Programming in C", "Physics I". */
const GRADE_BEFORE_UNITS = /^(?:[ABD][+-]?|C[+-]|F|W|WU|NC|NP|CR)$/;
/** Words that may follow a term heading: "Summer 2025 Session", "Fall 2026 - Regular Academic Session". */
const TERM_WORDS = String.raw`(?:\s*[-–]?\s*(?:term|semester|session|quarter|regular|academic)\b)*`;
/** A line that is only a term heading: "Fall 2025", "Spring 2026 Term", "Semester: Fall 2025", "Summer 2025 Session". */
const TERM_HEADING_RE = new RegExp(`^(?:(?:term|semester)\\s*:?\\s*)?(Fall|Spring|Summer|Winter)\\s+(\\d{4})${TERM_WORDS}\\s*:?$`, 'i');
/** "Fall Semester 2025", "Spring Term 2026". */
const SEASON_WORD_YEAR_RE = /^(Fall|Spring|Summer|Winter)\s+(?:term|semester|session|quarter)\s+(\d{4})\s*:?$/i;
/** Year first: "2024 Fall", "2025 Spring Semester". */
const YEAR_FIRST_RE = new RegExp(`^(\\d{4})\\s+(Fall|Spring|Summer|Winter)${TERM_WORDS}\\s*:?$`, 'i');
/** Two headings side by side in a two-column layout: "Fall 2024 Spring 2025". */
const TWO_TERMS_RE = /^(Fall|Spring|Summer|Winter)\s+(\d{4})\s+(Fall|Spring|Summer|Winter)\s+(\d{4})$/i;
/** A section whose courses do not belong to the heading term above it. */
const TERM_RESET_RE = /\b(?:transfer|test credit|advanced placement|credit by exam)/i;
/** Where a second course starts on a merged two-column line: after a grade or units token, before a code and a title. */
const SECOND_COURSE_RE = /(?<=\s(?:[A-D][+-]?|F|W|WU|NC|P|NP|CR|IP|\d{1,2}\.\d{1,2}|units?))\s+(?=[A-Z]{2,6}[\s-]?\d{1,4}[A-Z]{0,2}(?:-\d{1,3})?\s+[A-Z][a-z])/g;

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

  const cutAt = (index: number, length: number): void => {
    firstCut = Math.min(firstCut, index);
    text = `${text.slice(0, index)}${' '.repeat(length)}${text.slice(index + length)}`;
  };
  const cut = (match: RegExpExecArray): void => cutAt(match.index, match[0].length);

  const termMatch = TERM_RE.exec(text);
  if (termMatch) {
    term = titleCaseTerm(termMatch[1], termMatch[2]);
    cut(termMatch);
  }
  let grade: string | null = null;
  let foundGrade = false;
  const unitsMatch = UNITS_RE.exec(text) ?? CR_UNITS_RE.exec(text) ?? DECIMAL_UNITS_RE.exec(text);
  if (unitsMatch) {
    units = parseUnits(unitsMatch[1]);
    cut(unitsMatch);
  } else {
    // Whole-number units with no unit word, next to a grade at the very end: "Circuits III 3 NC", "Calculus F 3".
    const after = /\s(\d{1,2})\s+(\S+)\s*$/.exec(text);
    const before = /\s(\S+)\s+(\d{1,2})\s*$/.exec(text);
    if (after && LETTER_GRADE.test(after[2]) && parseUnits(after[1]) !== null) {
      units = parseUnits(after[1]);
      cutAt(after.index + 1, after[1].length);
    } else if (before && GRADE_BEFORE_UNITS.test(before[1]) && parseUnits(before[2]) !== null) {
      units = parseUnits(before[2]);
      grade = normalizeGrade(before[1]);
      foundGrade = true;
      cutAt(before.index + 1, before[0].length - 1);
    }
  }

  // A grade counts only after the units or term, so "Physics I" keeps its "I".
  // Other numeric columns (earned units, grade points) are skipped: "3.00 0.00 F 0.000".
  const tokens = text
    .slice(firstCut)
    .trim()
    .split(/\s+/)
    .filter((token) => token && !NUMBER_TOKEN.test(token));
  const tail = tokens.join(' ');
  if (!foundGrade && firstCut < text.length && tail) {
    if (LETTER_GRADE.test(tail.toUpperCase()) || NO_GRADE_TAIL.test(tail)) {
      grade = normalizeGrade(tail);
      foundGrade = true;
    } else if (
      tokens.length > 1 &&
      LETTER_GRADE.test(tokens[0].toUpperCase()) &&
      tokens.slice(1).every((token) => GRADE_MARKERS.has(token.toUpperCase()))
    ) {
      // A repeat or withdraw marker after the grade: "F *", "F 0.000 R", "W Withdrew".
      grade = normalizeGrade(tokens[0]);
      foundGrade = true;
    }
  }

  let title = text.slice(0, firstCut).replace(/\s+/g, ' ').trim();
  // A grade written just before the units: "Data Structures A 3.0".
  if (!foundGrade && firstCut < text.length) {
    const words = title.split(' ');
    const last = words[words.length - 1] ?? '';
    if (words.length >= 3 && GRADE_BEFORE_UNITS.test(last)) {
      grade = normalizeGrade(last);
      title = words.slice(0, -1).join(' ');
    }
  }
  if (!title || !hasLetters(title)) return null;
  return { code, title, units, term, grade };
}

/** Parses one line, or returns null when it is not a course row. */
export function parseCourseLine(line: string): ParsedCourse | null {
  let trimmed = line.replace(/^[\s•*-]+/, '').trim();
  const termPrefix = TERM_PREFIX_RE.exec(trimmed);
  if (termPrefix) trimmed = trimmed.slice(termPrefix[0].length);
  const match = CODE_RE.exec(trimmed);
  if (!match || NOT_SUBJECTS.has(match[1])) return null;
  const code = `${match[1]} ${match[2]}`;
  const rest = trimmed.slice(match[0].length);
  if (!rest) return null;
  const course = rest.includes('|') ? parsePipeRow(code, rest) : parseSpacedRow(code, rest);
  if (course && termPrefix && course.term === null) return { ...course, term: titleCaseTerm(termPrefix[1], termPrefix[2]) };
  return course;
}

/** Parses a line that may hold two courses side by side (a two-column transcript). */
function parseLine(line: string): ParsedCourse[] {
  const pieces = line.split(SECOND_COURSE_RE);
  if (pieces.length > 1) {
    const parsed = pieces.map(parseCourseLine);
    if (parsed.every((course) => course !== null)) return parsed as ParsedCourse[];
  }
  const course = parseCourseLine(line);
  return course ? [course] : [];
}

/** The term of a line that is only a term heading, or null. */
export function termHeading(line: string): string | null {
  const trimmed = line.trim();
  const plain = TERM_HEADING_RE.exec(trimmed) ?? SEASON_WORD_YEAR_RE.exec(trimmed);
  if (plain) return titleCaseTerm(plain[1], plain[2]);
  const yearFirst = YEAR_FIRST_RE.exec(trimmed);
  return yearFirst ? titleCaseTerm(yearFirst[2], yearFirst[1]) : null;
}

/** One course row with its source text (one side of a two-column line) and the heading term applied. */
export interface TranscriptRow {
  line: string;
  course: ParsedCourse;
}

/**
 * Every course row in line order, with the term of the heading above it filled in when the row has none.
 * A two-term heading line ("Fall 2024 Spring 2025") gives the right column of a merged line its own term,
 * and a transfer or test-credit section ends the heading term. The fact guard should use this too, so both
 * paths apply the same heading rules.
 */
export function transcriptRows(text: string): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  let headingTerm: string | null = null;
  let rightTerm: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = termHeading(line);
    if (heading) {
      headingTerm = heading;
      rightTerm = null;
      continue;
    }
    const pair = TWO_TERMS_RE.exec(line.trim());
    if (pair) {
      headingTerm = titleCaseTerm(pair[1], pair[2]);
      rightTerm = titleCaseTerm(pair[3], pair[4]);
      continue;
    }
    const pieces = line.split(SECOND_COURSE_RE);
    const parsed = parseLine(line);
    if (parsed.length === 0) {
      if (TERM_RESET_RE.test(line)) {
        headingTerm = null;
        rightTerm = null;
      }
      continue;
    }
    parsed.forEach((course, index) => {
      const fallback = index === 1 && rightTerm ? rightTerm : headingTerm;
      const source = parsed.length === pieces.length ? pieces[index] : line;
      rows.push({ line: source, course: course.term === null && fallback ? { ...course, term: fallback } : course });
    });
  }
  return rows;
}

export function parseTranscript(text: string): ParsedCourse[] {
  return transcriptRows(text).map((row) => row.course);
}
