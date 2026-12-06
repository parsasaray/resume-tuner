import { describe, expect, it } from 'vitest';
import { setGroupLabel } from '@/components/resume/editDocument';
import { resumeToLines } from '@/lib/resume/builder';
import type { ResumeDocument } from '@/lib/types';

const doc: ResumeDocument = {
  header: ['Alex Chen'],
  sections: [
    {
      id: 's',
      key: 'EDUCATION',
      heading: 'Education',
      created: false,
      items: [
        { id: 'a', text: 'CMPE 140', added: true, group: 'Relevant Coursework' },
        { id: 'b', text: 'CMPE 146', added: true, group: 'Relevant Coursework' },
        { id: 'c', text: 'B.S. Computer Engineering', added: false },
        { id: 'd', text: 'CMPE 180', added: true, group: 'Relevant Coursework' },
      ],
    },
  ],
};

describe('setGroupLabel (FR-38)', () => {
  it('renames only the run that starts at the given item', () => {
    const next = setGroupLabel(doc, 0, 0, 'Selected Coursework');
    expect(next.sections[0].items.map((i) => i.group)).toEqual(['Selected Coursework', 'Selected Coursework', undefined, 'Relevant Coursework']);
    expect(doc.sections[0].items[0].group).toBe('Relevant Coursework');
  });

  it('a blank label stays editable and prints nothing in the downloads', () => {
    const next = setGroupLabel(doc, 0, 3, '');
    expect(next.sections[0].items[3].group).toBe('');
    const lines = resumeToLines(next);
    expect(lines.filter((l) => l === 'Relevant Coursework')).toHaveLength(1);
    expect(lines).toContain('CMPE 180');
  });

  it('an item with no group is left alone', () => {
    expect(setGroupLabel(doc, 0, 2, 'X')).toEqual(doc);
  });
});
