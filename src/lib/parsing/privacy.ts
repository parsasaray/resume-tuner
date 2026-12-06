/**
 * Privacy filter (FR-9): removes the student ID, birth date and home address
 * before any text is stored or sent to an AI. It must never touch course rows
 * (codes, units, terms, years) or the student's name.
 */

type Category = 'studentId' | 'birthDate' | 'address';

interface Rule {
  category: Category;
  pattern: RegExp;
  /** Optional gate on the whole line (and the next line); the rule is skipped when it returns false. */
  when?: (line: string, nextLine: string) => boolean;
}

/** Where a field may start: line start, after 2+ spaces, or after a separator. */
const START = String.raw`(?:^|(?<=\s{2,}|[|;,·•●]\s*))`;
/**
 * Where a label may start: any word boundary. PDF rows joined with single
 * spaces put fields side by side ("Name: Alex Chen Student ID: 12345678").
 */
const LABEL_START = String.raw`(?:^|(?<=[\s|;,]))`;
/** A date-shaped value: 01/02/2002, 2002-01-02, January 2, 2002, 2 Jan 2002. */
const MONTH = String.raw`(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?`;
const DATE_VALUE = String.raw`(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}[/.-]\d{1,2}[/.-]\d{1,2}|${MONTH}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}\s+${MONTH},?\s+\d{4})\b`;
/** A line that starts with a course code ("POLS 150 The Supreme Court 3.0 A"). */
const COURSE_ROW = /^\s*[A-Z]{2,6}[\s-]?\d{1,4}[A-Z]{0,2}\b/;
const CITY_STATE_ZIP = /\b[A-Z][A-Za-z.' -]*,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/;
/** A field runs to the end of the line, or to a separator or a wide gap. */
const TO_FIELD_END = String.raw`.*?(?=\s{2,}|\s\|\s|$)`;

const ID_LABEL = String.raw`(?:student\s*(?:id|no\.?|number|#)|sid|campus\s*id|id\s*(?:number|no\.?|#)|ID(?=\s*:))`;
const DOB_LABEL = String.raw`(?:birth\s*date|date\s*of\s*birth|d\.?o\.?b\.?|birthday|born(?=\s*:))`;
const ADDRESS_LABEL = String.raw`(?:(?:home|mailing|permanent|current|local|street|residential)\s+)?address`;

const STREET_SUFFIX = String.raw`(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl|Circle|Cir|Parkway|Pkwy|Terrace|Ter|Highway|Hwy|Square|Sq|Trail|Trl)`;

const STREET = String.raw`\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][A-Za-z]*\.?\s+){1,4}${STREET_SUFFIX}\b\.?(?:,?\s*(?:Apt|Unit|Suite|Ste|#)\.?\s*\w+)?`;

const RULES: Rule[] = [
  // "Student ID: 123456789", "SID 12345678", "ID Number: A1234567"
  { category: 'studentId', pattern: new RegExp(`${LABEL_START}${ID_LABEL}(?![A-Za-z])\\s*[:#.-]?\\s*[A-Za-z]?\\d[\\d -]{2,}\\d\\b`, 'gim') },
  // "... Date of Birth: 01/02/2002 ..." anywhere in a line: cut only the date, keep the next field.
  { category: 'birthDate', pattern: new RegExp(`${LABEL_START}${DOB_LABEL}(?![A-Za-z])\\s*[:-]?\\s*${DATE_VALUE}`, 'gim') },
  // "Birth date: 2002-01-02", "DOB 01/02/2002", "Date of Birth: January 2, 2002"
  { category: 'birthDate', pattern: new RegExp(`${START}${DOB_LABEL}(?![A-Za-z])\\s*[:-]?\\s*(?=\\S)${TO_FIELD_END}`, 'gim') },
  // "Home address: 100 Example Street", "Mailing Address: ..." (needs a colon or a house number)
  // ("Email address:" and "Web address:" are contact details, not a home address.)
  {
    category: 'address',
    pattern: new RegExp(`${LABEL_START}(?<!(?:e-?mail|web|ip|url)\\s+)${ADDRESS_LABEL}\\s*(?::|-|(?=\\d))\\s*.*$`, 'gim'),
  },
  // A bare street address that starts a field: "100 Example Street", "42 N. Main St Apt 3".
  // Never on course rows ("POLS 150 The Supreme Court 3.0 A") or mid-sentence ("Organized 2 Annual ... Drive events").
  { category: 'address', pattern: new RegExp(`${START}${STREET}`, 'g'), when: (line) => !COURSE_ROW.test(line) },
  // Anywhere in a line, when a city/state/ZIP is on the same or the next line.
  {
    category: 'address',
    pattern: new RegExp(`\\b${STREET}`, 'g'),
    when: (line, nextLine) => !COURSE_ROW.test(line) && (CITY_STATE_ZIP.test(line) || CITY_STATE_ZIP.test(nextLine)),
  },
  // A city/state/ZIP line: "San Jose, CA 95112"
  { category: 'address', pattern: /\b[A-Z][A-Za-z.' -]*,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/g },
  // A standalone 9-digit ID, or an SSN-shaped number
  { category: 'studentId', pattern: /(?<![\d-])(?:\d{9}|\d{3}-\d{2}-\d{4})(?![\d-])/g },
];

/** Leftover separators after a value is cut out of a line. */
const DANGLING = /^[\s|,;:·•●-]+|[\s|,;:·•●-]+$/g;

/** Removes student ID, birth date and home address lines/values. Run on ALL text before it is stored or sent to an AI. */
export function redactPersonalInfo(text: string): {
  text: string;
  removed: { studentId: number; birthDate: number; address: number };
} {
  const removed = { studentId: 0, birthDate: 0, address: 0 };
  const lines: string[] = [];
  const all = text.split(/\r?\n/);
  for (const [index, line] of all.entries()) {
    const nextLine = all[index + 1] ?? '';
    let next = line;
    for (const rule of RULES) {
      if (rule.when && !rule.when(line, nextLine)) continue;
      next = next.replace(rule.pattern, () => {
        removed[rule.category] += 1;
        return ' ';
      });
    }
    if (next === line) {
      lines.push(line);
      continue;
    }
    const cleaned = next.replace(/\s{2,}/g, ' ').replace(DANGLING, '');
    // Drop a line that held only personal information.
    if (/[A-Za-z0-9]/.test(cleaned)) lines.push(cleaned);
  }
  return { text: lines.join('\n'), removed };
}

/** True if the text still contains something that looks like a student ID, birth date or street address. */
export function containsPersonalInfo(text: string): boolean {
  const all = text.split(/\r?\n/);
  return all.some((line, index) =>
    RULES.some((rule) => {
      if (rule.when && !rule.when(line, all[index + 1] ?? '')) return false;
      rule.pattern.lastIndex = 0;
      const found = rule.pattern.test(line);
      rule.pattern.lastIndex = 0;
      return found;
    }),
  );
}
