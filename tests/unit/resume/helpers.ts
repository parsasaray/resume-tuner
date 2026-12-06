import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import type { BuildResumeInput } from '@/lib/resume/builder';

/** resume_A from the spec, as extracted entries. */
export const RESUME_A_ENTRIES: BuildResumeInput['resumeEntries'] = [
  { id: 'e1', section: 'HEADER', text: 'Alex Chen', position: 0 },
  { id: 'e2', section: 'EDUCATION', text: 'B.S. Computer Engineering', position: 1 },
  { id: 'e3', section: 'SKILLS', text: 'Python', position: 2 },
  { id: 'e4', section: 'PROJECTS', text: 'Weather Dashboard - Built a Python dashboard.', position: 3 },
  { id: 'e5', section: 'EXPERIENCE', text: 'Test Intern - Automated reports.', position: 4 },
  { id: 'e6', section: 'OTHER', text: 'IEEE Member', position: 5 },
];

export async function docxText(buffer: Buffer): Promise<string> {
  const result = await mammoth.extractRawText({ buffer });
  return result.value;
}

export async function pdfText(buffer: Buffer): Promise<{ text: string; pages: number }> {
  const result = await extractText(new Uint8Array(buffer), { mergePages: true });
  return { text: result.text, pages: result.totalPages };
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Index of each line in the text, searched in order; -1 for a line that is missing or out of order. */
export function positionsInOrder(text: string, lines: string[]): number[] {
  const haystack = collapse(text);
  let from = 0;
  return lines.map((line) => {
    const at = haystack.indexOf(collapse(line), from);
    if (at >= 0) from = at + collapse(line).length;
    return at;
  });
}

export function expectAllInOrder(text: string, lines: string[]): string[] {
  const positions = positionsInOrder(text, lines);
  return lines.filter((_, i) => positions[i] < 0);
}
