/** Small immutable updates on a ResumeDocument, used by the preview editor. */
import type { ResumeDocument } from '@/lib/types';

export function setHeaderLine(doc: ResumeDocument, index: number, text: string): ResumeDocument {
  return { ...doc, header: doc.header.map((line, i) => (i === index ? text : line)) };
}

export function setHeading(doc: ResumeDocument, sectionIndex: number, heading: string): ResumeDocument {
  return {
    ...doc,
    sections: doc.sections.map((section, i) => (i === sectionIndex ? { ...section, heading } : section)),
  };
}

export function setItemText(doc: ResumeDocument, sectionIndex: number, itemIndex: number, text: string): ResumeDocument {
  return {
    ...doc,
    sections: doc.sections.map((section, i) =>
      i === sectionIndex
        ? { ...section, items: section.items.map((item, j) => (j === itemIndex ? { ...item, text } : item)) }
        : section,
    ),
  };
}

/** Indexes of sections whose heading is blank; the server refuses those too. */
export function blankHeadingIndexes(doc: ResumeDocument): number[] {
  return doc.sections.flatMap((section, i) => (section.heading.trim() === '' ? [i] : []));
}
