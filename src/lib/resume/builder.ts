/**
 * Builds the updated resume (FR-37) and its canonical line order.
 * Pure functions with no server-only imports, so the preview can use them too.
 */
import {
  SECTION_LABELS,
  type ChangeItem,
  type RecSection,
  type ResumeDocument,
  type ResumeItem,
  type ResumeSection,
  type ResumeSectionKey,
} from '../types';
import { containsCourseCode, containsPhrase, normalizeText, squash } from '../text/normalize';

export type { ChangeItem, ResumeDocument, ResumeItem, ResumeSection } from '../types';

type ContentKey = ResumeSection['key'];

export interface BuildResumeInput {
  resumeEntries: { id: string; section: ResumeSectionKey; text: string; position: number }[];
  /** In rank order. */
  acceptedRecommendations: { id: string; section: RecSection; wording: string }[];
  completedProjects: { id: string; title: string; completedDescription: string }[];
}

export const RELEVANT_COURSEWORK_GROUP = 'Relevant Coursework';

/** Where each recommendation section lands in the resume (FR-24). */
const REC_TARGET: Record<RecSection, ContentKey> = {
  RELEVANT_COURSEWORK: 'EDUCATION',
  SKILLS: 'SKILLS',
  PROJECTS: 'PROJECTS',
};

interface PendingAddition {
  key: ContentKey;
  item: ResumeItem;
  /** Set for course recommendations so the Education code/title check can run. */
  course: { code: string | null; title: string } | null;
}

/** Text used for duplicate comparison: normalized, without trailing punctuation. */
function dupKey(text: string): string {
  return normalizeText(text).replace(/[.;,\s]+$/, '');
}

function sectionId(key: ContentKey): string {
  return `sec-${key}`;
}

/** Original sections, in the order each first appears; HEADER lines go to `header` (spec "Resume header"). */
function originalDocument(entries: BuildResumeInput['resumeEntries']): ResumeDocument {
  const sorted = [...entries].sort((a, b) => a.position - b.position);
  const header: string[] = [];
  const sections: ResumeSection[] = [];
  for (const entry of sorted) {
    if (entry.section === 'HEADER') {
      header.push(entry.text);
      continue;
    }
    const key = entry.section;
    let section = sections.find((s) => s.key === key);
    if (!section) {
      section = { id: sectionId(key), key, heading: SECTION_LABELS[key], created: false, items: [] };
      sections.push(section);
    }
    section.items.push({ id: `orig-${entry.id}`, text: entry.text, added: false });
  }
  return { header, sections };
}

/**
 * Splits course wording such as "CMPE 146 Embedded Systems (in progress)" into code and title.
 * The student may have edited the wording, so the code is optional.
 */
export function parseCourseWording(wording: string): { code: string | null; title: string } {
  const text = squash(wording).replace(/\s*\(in progress\)\s*$/i, '');
  const match = text.match(/^([A-Za-z]{2,6})[\s-]*(\d{1,4}[A-Za-z]?)\b[\s:-]*(.*)$/);
  if (!match) return { code: null, title: text };
  return { code: `${match[1]} ${match[2]}`, title: match[3].trim() };
}

function toAdditions(input: BuildResumeInput): PendingAddition[] {
  const recs = input.acceptedRecommendations.map((rec): PendingAddition => {
    const isCourse = rec.section === 'RELEVANT_COURSEWORK';
    const item: ResumeItem = {
      id: `rec-${rec.id}`,
      text: squash(rec.wording),
      added: true,
      source: { type: 'RECOMMENDATION', id: rec.id },
      ...(isCourse ? { group: RELEVANT_COURSEWORK_GROUP } : {}),
    };
    return { key: REC_TARGET[rec.section], item, course: isCourse ? parseCourseWording(rec.wording) : null };
  });
  // Completed projects go under Projects as "Title: description" (FR-37).
  const projects = input.completedProjects.map(
    (p): PendingAddition => ({
      key: 'PROJECTS',
      item: {
        id: `proj-${p.id}`,
        text: `${squash(p.title)}: ${squash(p.completedDescription)}`,
        added: true,
        source: { type: 'PROJECT', id: p.id },
      },
      course: null,
    }),
  );
  return [...recs, ...projects];
}

/** True when the course's code or title already shows in an Education item. */
function courseInEducation(doc: ResumeDocument, course: { code: string | null; title: string }): boolean {
  const education = doc.sections.find((s) => s.key === 'EDUCATION');
  if (!education) return false;
  return education.items.some(
    (item) =>
      (course.code !== null && containsCourseCode(item.text, course.code)) ||
      (course.title.length > 0 && containsPhrase(item.text, course.title)),
  );
}

/** FR-37: do not add an item that is already there. */
function isDuplicate(doc: ResumeDocument, addition: PendingAddition): boolean {
  const key = dupKey(addition.item.text);
  const sameText = doc.sections.some((s) => s.items.some((item) => dupKey(item.text) === key));
  if (sameText) return true;
  return addition.course !== null && courseInEducation(doc, addition.course);
}

function ensureSection(doc: ResumeDocument, key: ContentKey, changes: ChangeItem[]): ResumeSection {
  const existing = doc.sections.find((s) => s.key === key);
  if (existing) return existing;
  const heading = SECTION_LABELS[key];
  const section: ResumeSection = { id: sectionId(key), key, heading, created: true, items: [] };
  doc.sections.push(section);
  changes.push({ kind: 'CREATED_SECTION', section: heading, text: heading });
  return section;
}

/** Inserts grouped items right after the last item of the same group, so the group stays one run. */
function insertItem(section: ResumeSection, item: ResumeItem): void {
  if (item.group) {
    let last = -1;
    section.items.forEach((existing, index) => {
      if (existing.group === item.group) last = index;
    });
    if (last >= 0) {
      section.items.splice(last + 1, 0, item);
      return;
    }
  }
  section.items.push(item);
}

/** FR-37: original entries unchanged, plus every Accepted recommendation and Completed project. */
export function buildUpdatedResume(input: BuildResumeInput): { content: ResumeDocument; changes: ChangeItem[] } {
  const doc = originalDocument(input.resumeEntries);
  const changes: ChangeItem[] = [];
  for (const addition of toAdditions(input)) {
    const source = addition.item.source;
    if (!addition.item.text.trim()) continue;
    if (isDuplicate(doc, addition)) {
      const heading = doc.sections.find((s) => s.key === addition.key)?.heading ?? SECTION_LABELS[addition.key];
      changes.push({
        kind: 'SKIPPED_DUPLICATE',
        section: heading,
        text: addition.item.text,
        sourceType: source?.type,
        sourceId: source?.id,
      });
      continue;
    }
    const section = ensureSection(doc, addition.key, changes);
    insertItem(section, addition.item);
    changes.push({
      kind: 'ADDED_ITEM',
      section: section.heading,
      text: addition.item.text,
      sourceType: source?.type,
      sourceId: source?.id,
    });
  }
  return { content: doc, changes };
}

/** cyrb53: small, fast, deterministic string hash (no Node crypto, so this file stays client-safe). */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/**
 * Fingerprint of the approvals a resume was built from. Changes whenever an approval is
 * added, removed or reworded; independent of input order.
 */
export function approvalSignature(input: {
  acceptedRecommendations: { id: string; wording: string }[];
  completedProjects: { id: string; completedDescription: string }[];
}): string {
  const recs = input.acceptedRecommendations.map((r) => `r|${r.id}|${r.wording}`);
  const projects = input.completedProjects.map((p) => `p|${p.id}|${p.completedDescription}`);
  const canonical = JSON.stringify([...recs, ...projects].sort());
  return `v1:${recs.length}:${projects.length}:${hash53(canonical)}`;
}

export type ResumeBlockKind = 'name' | 'contact' | 'heading' | 'group' | 'item';
export interface ResumeBlock {
  kind: ResumeBlockKind;
  text: string;
}

/**
 * Every character outside the XML 1.0 Char production (C0 controls, U+FFFE, U+FFFF, lone
 * surrogates) plus tab/LF/CR and DEL. Word refuses a DOCX whose XML holds any of them.
 */
const NOT_XML_CHAR = /[^\u0020-\u007E\u0080-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** Collapses whitespace and turns characters invalid in DOCX XML into spaces. */
function cleanLine(text: string): string {
  return squash(text.replace(NOT_XML_CHAR, ' '));
}

/**
 * The single traversal every output uses: header (first line is the name), then each section's
 * heading and items, with a group label before each run of items sharing a group.
 * Blank lines are dropped and whitespace is collapsed so every format holds the same lines.
 */
export function resumeToBlocks(doc: ResumeDocument): ResumeBlock[] {
  const blocks: ResumeBlock[] = [];
  const header = doc.header.map(cleanLine).filter(Boolean);
  header.forEach((text, index) => blocks.push({ kind: index === 0 ? 'name' : 'contact', text }));
  for (const section of doc.sections) {
    blocks.push({ kind: 'heading', text: cleanLine(section.heading) || SECTION_LABELS[section.key] });
    let currentGroup: string | undefined;
    for (const item of section.items) {
      const text = cleanLine(item.text);
      if (!text) continue;
      const group = item.group ? cleanLine(item.group) || undefined : undefined;
      if (group && group !== currentGroup) blocks.push({ kind: 'group', text: group });
      currentGroup = group;
      blocks.push({ kind: 'item', text });
    }
  }
  return blocks;
}

/** Canonical plain text of a resume document; DOCX and PDF must both contain exactly these lines. */
export function resumeToLines(doc: ResumeDocument): string[] {
  return resumeToBlocks(doc).map((block) => block.text);
}
