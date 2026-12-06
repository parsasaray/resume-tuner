import { describe, expect, it } from 'vitest';
import { identifyMissingItems, isLabOrProjectCourse } from '@/lib/analysis/missing';
import type { AnalysisCourse } from '@/lib/analysis/types';
import { baselineMatches, courses, fullMatches, onResume, resumeA, resumeFull, transcriptOnly } from './fixtures';

describe('identifyMissingItems', () => {
  it('finds the six baseline missing items (TC-027, TC-029)', () => {
    const items = identifyMissingItems({ matches: baselineMatches, courses, resumeEntries: resumeA });
    expect(items).toHaveLength(6);
    const byName = Object.fromEntries(items.map((i) => [i.name, i]));
    expect(byName['CMPE 146 Embedded Systems'].type).toBe('COURSE');
    expect(byName['CMPE 126 Data Structures'].type).toBe('COURSE');
    expect(byName['CMPE 140 Digital Logic Lab'].type).toBe('LAB_OR_PROJECT_COURSE');
    for (const skill of ['embedded development', 'digital logic', 'data structures']) {
      expect(byName[skill].type).toBe('SKILL');
    }
    expect(byName['CMPE 146 Embedded Systems'].requirementTexts).toEqual(['embedded development']);
    expect(byName['CMPE 146 Embedded Systems'].coversRequired).toBe(true);
    expect(byName['CMPE 126 Data Structures'].coversRequired).toBe(false);
    expect(byName['embedded development'].courseLabel).toBe('CMPE 146 Embedded Systems');
    expect(byName['digital logic'].key).toBe('SKILL:digital logic');
    // PCB design is a gap, never a missing item (FR-22); Not Credited courses never appear.
    expect(items.some((i) => /pcb|calculus|circuits/i.test(i.name))).toBe(false);
  });

  it('finds nothing for resume_full (TC-028, TC-031)', () => {
    expect(identifyMissingItems({ matches: fullMatches, courses, resumeEntries: resumeFull })).toEqual([]);
  });

  it('treats a course as present when only its code or only its title is on the resume', () => {
    const resume = [
      { section: 'EDUCATION' as const, text: 'Coursework: CMPE146' },
      { section: 'SKILLS' as const, text: 'Data Structures' },
    ];
    const items = identifyMissingItems({ matches: fullMatches, courses, resumeEntries: resume });
    expect(items.map((i) => i.name)).toEqual(['CMPE 140 Digital Logic Lab']);
  });

  it('ignores the header when looking for a course', () => {
    const resume = [{ section: 'HEADER' as const, text: 'CMPE 146 Embedded Systems fan' }];
    const items = identifyMissingItems({ matches: fullMatches, courses, resumeEntries: resume });
    expect(items.map((i) => i.name)).toContain('CMPE 146 Embedded Systems');
  });

  it('never uses a Not Credited course, even if a match lists it', () => {
    const matches = [transcriptOnly('r9', 'calculus', 'REQUIRED', ['m30'])];
    expect(identifyMissingItems({ matches, courses, resumeEntries: resumeA })).toEqual([]);
  });

  it('collects every requirement a course supports, including On Resume ones', () => {
    const matches = [
      onResume('r1', 'Python', 'REQUIRED', ['c146']),
      transcriptOnly('r2', 'embedded development', 'PREFERRED', ['c146']),
    ];
    const items = identifyMissingItems({ matches, courses, resumeEntries: resumeA });
    const course = items.find((i) => i.type === 'COURSE');
    expect(course?.requirementIds).toEqual(['r1', 'r2']);
    expect(course?.coversRequired).toBe(true);
  });

  it('labels lab, project and capstone courses', () => {
    expect(isLabOrProjectCourse('Digital Logic Lab')).toBe(true);
    expect(isLabOrProjectCourse('Physics Laboratory')).toBe(true);
    expect(isLabOrProjectCourse('Senior Project')).toBe(true);
    expect(isLabOrProjectCourse('Engineering Capstone')).toBe(true);
    expect(isLabOrProjectCourse('Embedded Systems')).toBe(false);
    expect(isLabOrProjectCourse('Labor Economics')).toBe(false);

    const extra: AnalysisCourse[] = [
      ...courses,
      { id: 'cap', code: 'CMPE 195', title: 'Senior Capstone', status: 'COMPLETED' },
      { id: 'prj', code: 'CMPE 131', title: 'Software Project', status: 'COMPLETED' },
    ];
    const matches = [transcriptOnly('r1', 'teamwork', 'REQUIRED', ['cap', 'prj'])];
    const items = identifyMissingItems({ matches, courses: extra, resumeEntries: resumeA });
    expect(items.filter((i) => i.type === 'LAB_OR_PROJECT_COURSE').map((i) => i.name)).toEqual([
      'CMPE 195 Senior Capstone',
      'CMPE 131 Software Project',
    ]);
  });
});
