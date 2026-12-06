/**
 * Rule-based resume parser (FR-3). Sorts lines into Education, Skills,
 * Projects, Experience and Other; lines before the first heading are HEADER
 * (SPEC decision "Resume header"). One entry per line or bullet; Skills lines
 * are split into one entry per skill.
 */
import type { ParsedResumeEntry } from '../ai/provider';
import type { ResumeSectionKey } from '../types';

type ContentSection = Exclude<ResumeSectionKey, 'HEADER'>;

/** Known headings, matched case-insensitively after removing a trailing colon. */
const HEADINGS: Record<string, ContentSection> = {
  education: 'EDUCATION',
  'academic background': 'EDUCATION',
  'education and coursework': 'EDUCATION',
  skills: 'SKILLS',
  'technical skills': 'SKILLS',
  'skills and tools': 'SKILLS',
  'skills & tools': 'SKILLS',
  'core skills': 'SKILLS',
  'core competencies': 'SKILLS',
  'skills and interests': 'SKILLS',
  projects: 'PROJECTS',
  'academic projects': 'PROJECTS',
  'personal projects': 'PROJECTS',
  'technical projects': 'PROJECTS',
  'selected projects': 'PROJECTS',
  experience: 'EXPERIENCE',
  'work experience': 'EXPERIENCE',
  'professional experience': 'EXPERIENCE',
  'relevant experience': 'EXPERIENCE',
  employment: 'EXPERIENCE',
  'employment history': 'EXPERIENCE',
  'work history': 'EXPERIENCE',
  internships: 'EXPERIENCE',
  other: 'OTHER',
  activities: 'OTHER',
  leadership: 'OTHER',
  'leadership and activities': 'OTHER',
  awards: 'OTHER',
  honors: 'OTHER',
  'honors and awards': 'OTHER',
  'awards and honors': 'OTHER',
  certifications: 'OTHER',
  certificates: 'OTHER',
  interests: 'OTHER',
  volunteer: 'OTHER',
  'volunteer experience': 'OTHER',
  volunteering: 'OTHER',
  publications: 'OTHER',
  languages: 'OTHER',
  affiliations: 'OTHER',
  memberships: 'OTHER',
  'additional information': 'OTHER',
  additional: 'OTHER',
  summary: 'OTHER',
  objective: 'OTHER',
};

const BULLET_START = /^[\s•●◦▪▫■□·*–—-]+\s*/;

function headingKey(line: string): string {
  return line.replace(/[:\s]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** An unknown heading: a short ALL-CAPS line such as "RESEARCH" (only after the first real heading). */
function isUnknownHeading(line: string): boolean {
  const bare = line.replace(/:$/, '').trim();
  return /^[A-Z][A-Z &/]{2,40}$/.test(bare) && bare.split(/\s+/).length <= 4;
}

/** "Skills: Python, Java" -> section SKILLS with the inline text "Python, Java". */
function inlineHeading(line: string): { section: ContentSection; rest: string } | null {
  const match = /^([A-Za-z &]{3,40}):\s*(.+)$/.exec(line);
  if (!match) return null;
  const section = HEADINGS[headingKey(match[1])];
  // Only the four main sections: "Languages: Python, C" inside Skills is a skill list, not a new section.
  if (!section || section === 'OTHER') return null;
  return { section, rest: match[2] };
}

/** Splits on separators that are not inside parentheses, e.g. "C (C99, C11), Python". */
function splitOutsideParens(text: string, separators: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(' || char === '[') depth += 1;
    if ((char === ')' || char === ']') && depth > 0) depth -= 1;
    if (depth === 0 && separators.test(char)) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

function cleanEntry(text: string): string {
  return text.replace(BULLET_START, '').replace(/\s+/g, ' ').trim();
}

/** FR-3: one skill per entry. Drops a short "Languages:" style label before the list. */
function splitSkills(line: string): string[] {
  const labelled = /^([A-Za-z][A-Za-z /&-]{1,30}):\s*(.+)$/.exec(line);
  const list = labelled && labelled[1].split(/\s+/).length <= 3 ? labelled[2] : line;
  return splitOutsideParens(list, /[;,|•]/)
    .map((part) => cleanEntry(part).replace(/\.$/, '').replace(/^(?:and|or)\s+/i, ''))
    .filter((part) => part.length > 0);
}

/** Bullets written inline ("A • B") are separate entries in every section. */
function splitEntries(line: string, section: ResumeSectionKey): string[] {
  if (section === 'SKILLS') return splitSkills(line);
  return line
    .split('•')
    .map(cleanEntry)
    .filter((part) => part.length > 0);
}

export function parseResume(text: string): ParsedResumeEntry[] {
  const entries: ParsedResumeEntry[] = [];
  let section: ResumeSectionKey = 'HEADER';
  let seenHeading = false;

  const add = (line: string): void => {
    for (const part of splitEntries(line, section)) entries.push({ section, text: part });
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const known = HEADINGS[headingKey(line.replace(BULLET_START, ''))];
    if (known) {
      section = known;
      seenHeading = true;
      continue;
    }
    const inline = inlineHeading(line);
    if (inline) {
      section = inline.section;
      seenHeading = true;
      add(inline.rest);
      continue;
    }
    if (seenHeading && isUnknownHeading(line)) {
      // Unknown headings send their entries to OTHER; the heading itself is not an entry.
      section = 'OTHER';
      continue;
    }
    add(line);
  }
  return entries;
}
