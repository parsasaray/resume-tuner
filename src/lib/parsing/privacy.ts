/**
 * Privacy filter (FR-9): removes the student ID, birth date and home address
 * before any text is stored or sent to an AI. It must never touch course rows
 * (codes, units, terms, years) or the student's name.
 */

type Category = 'studentId' | 'birthDate' | 'address';

interface Rule {
  category: Category;
  pattern: RegExp;
}

/** Where a label may start: line start, after 2+ spaces, or after a separator. */
const START = String.raw`(?:^|(?<=\s{2,}|[|;,]\s*))`;
/** A field runs to the end of the line, or to a separator or a wide gap. */
const TO_FIELD_END = String.raw`.*?(?=\s{2,}|\s\|\s|$)`;

const ID_LABEL = String.raw`(?:student\s*(?:id|no\.?|number|#)|sid|campus\s*id|id\s*(?:number|no\.?|#)|ID(?=\s*:))`;
const DOB_LABEL = String.raw`(?:birth\s*date|date\s*of\s*birth|d\.?o\.?b\.?|birthday|born(?=\s*:))`;
const ADDRESS_LABEL = String.raw`(?:(?:home|mailing|permanent|current|local|street|residential)\s+)?address`;

const STREET_SUFFIX = String.raw`(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl|Circle|Cir|Parkway|Pkwy|Terrace|Ter|Highway|Hwy|Square|Sq|Trail|Trl)`;

const RULES: Rule[] = [
  // "Student ID: 123456789", "SID 12345678", "ID Number: A1234567"
  { category: 'studentId', pattern: new RegExp(`${START}${ID_LABEL}(?![A-Za-z])\\s*[:#.-]?\\s*[A-Za-z]?\\d[\\d -]{2,}\\d\\b`, 'gim') },
  // "Birth date: 2002-01-02", "DOB 01/02/2002", "Date of Birth: January 2, 2002"
  { category: 'birthDate', pattern: new RegExp(`${START}${DOB_LABEL}(?![A-Za-z])\\s*[:-]?\\s*(?=\\S)${TO_FIELD_END}`, 'gim') },
  // "Home address: 100 Example Street", "Mailing Address: ..." (needs a colon or a house number)
  { category: 'address', pattern: new RegExp(`${START}${ADDRESS_LABEL}\\s*(?::|-|(?=\\d))\\s*.*$`, 'gim') },
  // A bare street address: "100 Example Street", "42 N. Main St Apt 3"
  {
    category: 'address',
    pattern: new RegExp(
      `\\b\\d{1,6}\\s+(?:[NSEW]\\.?\\s+)?(?:[A-Z][A-Za-z]*\\.?\\s+){1,4}${STREET_SUFFIX}\\b\\.?(?:,?\\s*(?:Apt|Unit|Suite|Ste|#)\\.?\\s*\\w+)?`,
      'g',
    ),
  },
  // A city/state/ZIP line: "San Jose, CA 95112"
  { category: 'address', pattern: /\b[A-Z][A-Za-z.' -]*,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/g },
  // A standalone 9-digit ID, or an SSN-shaped number
  { category: 'studentId', pattern: /(?<![\d-])(?:\d{9}|\d{3}-\d{2}-\d{4})(?![\d-])/g },
];

/** Leftover separators after a value is cut out of a line. */
const DANGLING = /^[\s|,;:-]+|[\s|,;:-]+$/g;

/** Removes student ID, birth date and home address lines/values. Run on ALL text before it is stored or sent to an AI. */
export function redactPersonalInfo(text: string): {
  text: string;
  removed: { studentId: number; birthDate: number; address: number };
} {
  const removed = { studentId: 0, birthDate: 0, address: 0 };
  const lines: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    let next = line;
    for (const rule of RULES) {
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
  return text.split(/\r?\n/).some((line) =>
    RULES.some((rule) => {
      rule.pattern.lastIndex = 0;
      const found = rule.pattern.test(line);
      rule.pattern.lastIndex = 0;
      return found;
    }),
  );
}
