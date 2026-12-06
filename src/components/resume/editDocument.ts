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

/**
 * Renames the sub-label of one run of grouped items (e.g. "Relevant Coursework"),
 * starting at the run's first item, so a matching label in another run is left alone.
 * A blank label is kept as '' so the field stays editable; the downloads print nothing for it.
 */
export function setGroupLabel(doc: ResumeDocument, sectionIndex: number, startItemIndex: number, label: string): ResumeDocument {
  return {
    ...doc,
    sections: doc.sections.map((section, i) => {
      if (i !== sectionIndex) return section;
      const original = section.items[startItemIndex]?.group;
      if (original === undefined) return section;
      let end = startItemIndex;
      while (end < section.items.length && section.items[end].group === original) end += 1;
      return {
        ...section,
        items: section.items.map((item, j) => (j >= startItemIndex && j < end ? { ...item, group: label } : item)),
      };
    }),
  };
}

/** Indexes of sections whose heading is blank; the server refuses those too. */
export function blankHeadingIndexes(doc: ResumeDocument): number[] {
  return doc.sections.flatMap((section, i) => (section.heading.trim() === '' ? [i] : []));
}
