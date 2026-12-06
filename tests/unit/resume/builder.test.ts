import { describe, expect, it } from 'vitest';
import { approvalSignature, buildUpdatedResume, parseCourseWording, resumeToLines } from '@/lib/resume';
import type { ResumeDocument } from '@/lib/types';
import { RESUME_A_ENTRIES } from './helpers';

const baselineRecs = [
  { id: 'r1', section: 'SKILLS' as const, wording: 'Embedded development (CMPE 146 Embedded Systems coursework)' },
  { id: 'r2', section: 'RELEVANT_COURSEWORK' as const, wording: 'CMPE 146 Embedded Systems' },
  { id: 'r3', section: 'RELEVANT_COURSEWORK' as const, wording: 'CMPE 126 Data Structures (in progress)' },
  { id: 'r4', section: 'PROJECTS' as const, wording: 'CMPE 140 Digital Logic Lab: course lab work in digital logic' },
];
const sensorProject = { id: 'p1', title: 'Python Sensor Logger', completedDescription: 'Built a Python sensor logger.' };

function itemsOf(doc: ResumeDocument, key: string) {
  return doc.sections.find((s) => s.key === key)?.items ?? [];
}

describe('buildUpdatedResume (FR-37)', () => {
  it('keeps original entries unchanged and in order, with HEADER as the header', () => {
    const { content } = buildUpdatedResume({
      resumeEntries: RESUME_A_ENTRIES,
      acceptedRecommendations: baselineRecs,
      completedProjects: [sensorProject],
    });
    expect(content.header).toEqual(['Alex Chen']);
    expect(content.sections.map((s) => s.heading)).toEqual(['Education', 'Skills', 'Projects', 'Experience', 'Other']);
    const originals = content.sections.flatMap((s) => s.items.filter((i) => !i.added).map((i) => i.text));
    expect(originals).toEqual(RESUME_A_ENTRIES.filter((e) => e.section !== 'HEADER').map((e) => e.text));
    expect(content.sections.every((s) => !s.created)).toBe(true);
  });

  it('orders sections by first appearance, using positions not input order', () => {
    const shuffled = [...RESUME_A_ENTRIES].reverse();
    const { content } = buildUpdatedResume({ resumeEntries: shuffled, acceptedRecommendations: [], completedProjects: [] });
    expect(content.sections.map((s) => s.key)).toEqual(['EDUCATION', 'SKILLS', 'PROJECTS', 'EXPERIENCE', 'OTHER']);
  });

  it('puts accepted and completed items in the right sections', () => {
    const { content, changes } = buildUpdatedResume({
      resumeEntries: RESUME_A_ENTRIES,
      acceptedRecommendations: baselineRecs,
      completedProjects: [sensorProject],
    });
    const education = itemsOf(content, 'EDUCATION');
    expect(education.map((i) => i.text)).toEqual([
      'B.S. Computer Engineering',
      'CMPE 146 Embedded Systems',
      'CMPE 126 Data Structures (in progress)',
    ]);
    expect(education.slice(1).every((i) => i.added && i.group === 'Relevant Coursework')).toBe(true);
    expect(education[1].source).toEqual({ type: 'RECOMMENDATION', id: 'r2' });
    expect(itemsOf(content, 'SKILLS').map((i) => i.text)).toEqual([
      'Python',
      'Embedded development (CMPE 146 Embedded Systems coursework)',
    ]);
    const projects = itemsOf(content, 'PROJECTS');
    expect(projects.map((i) => i.text)).toEqual([
      'Weather Dashboard - Built a Python dashboard.',
      'CMPE 140 Digital Logic Lab: course lab work in digital logic',
      'Python Sensor Logger: Built a Python sensor logger.',
    ]);
    expect(projects[2].source).toEqual({ type: 'PROJECT', id: 'p1' });
    expect(changes.filter((c) => c.kind === 'ADDED_ITEM')).toHaveLength(5);
  });

  it('creates a missing section and records it', () => {
    const entries = RESUME_A_ENTRIES.filter((e) => e.section !== 'PROJECTS');
    const { content, changes } = buildUpdatedResume({
      resumeEntries: entries,
      acceptedRecommendations: [],
      completedProjects: [sensorProject],
    });
    const projects = content.sections.find((s) => s.key === 'PROJECTS');
    expect(projects).toMatchObject({ heading: 'Projects', created: true });
    expect(projects?.items).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'CREATED_SECTION', section: 'Projects' });
    expect(changes[1]).toMatchObject({ kind: 'ADDED_ITEM', section: 'Projects', sourceType: 'PROJECT', sourceId: 'p1' });
  });

  it('gives every section and item a unique, stable id', () => {
    const input = { resumeEntries: RESUME_A_ENTRIES, acceptedRecommendations: baselineRecs, completedProjects: [sensorProject] };
    const a = buildUpdatedResume(input).content;
    const b = buildUpdatedResume(input).content;
    const ids = [...a.sections.map((s) => s.id), ...a.sections.flatMap((s) => s.items.map((i) => i.id))];
    expect(new Set(ids).size).toBe(ids.length);
    expect(a).toEqual(b);
    expect(ids).toContain('orig-e2');
    expect(ids).toContain('rec-r2');
    expect(ids).toContain('proj-p1');
    expect(ids).toContain('sec-EDUCATION');
  });
});

describe('duplicate prevention (FR-37)', () => {
  it('skips an item whose normalized text is already on the resume', () => {
    const { content, changes } = buildUpdatedResume({
      resumeEntries: RESUME_A_ENTRIES,
      acceptedRecommendations: [{ id: 'r9', section: 'SKILLS', wording: '  python. ' }],
      completedProjects: [],
    });
    expect(itemsOf(content, 'SKILLS').map((i) => i.text)).toEqual(['Python']);
    expect(changes).toEqual([
      { kind: 'SKIPPED_DUPLICATE', section: 'Skills', text: 'python.', sourceType: 'RECOMMENDATION', sourceId: 'r9' },
    ]);
  });

  it('skips a course whose code or title already appears in Education', () => {
    const entries = [
      ...RESUME_A_ENTRIES,
      {
        id: 'e7',
        section: 'EDUCATION' as const,
        text: 'Relevant Coursework: CMPE146 Embedded Systems; Data Structures',
        position: 1.5,
      },
    ];
    const { content, changes } = buildUpdatedResume({
      resumeEntries: entries,
      acceptedRecommendations: [
        { id: 'r2', section: 'RELEVANT_COURSEWORK', wording: 'CMPE 146 Embedded Systems' },
        { id: 'r3', section: 'RELEVANT_COURSEWORK', wording: 'CMPE 126 Data Structures (in progress)' },
        { id: 'r5', section: 'RELEVANT_COURSEWORK', wording: 'CMPE 150 Operating Systems' },
      ],
      completedProjects: [],
    });
    expect(itemsOf(content, 'EDUCATION').filter((i) => i.added).map((i) => i.text)).toEqual(['CMPE 150 Operating Systems']);
    expect(changes.filter((c) => c.kind === 'SKIPPED_DUPLICATE').map((c) => c.sourceId)).toEqual(['r2', 'r3']);
  });

  it('adds two accepted items with the same text only once', () => {
    const { content, changes } = buildUpdatedResume({
      resumeEntries: RESUME_A_ENTRIES,
      acceptedRecommendations: [
        { id: 'a', section: 'SKILLS', wording: 'Digital logic' },
        { id: 'b', section: 'SKILLS', wording: 'digital  logic' },
      ],
      completedProjects: [],
    });
    expect(itemsOf(content, 'SKILLS').map((i) => i.text)).toEqual(['Python', 'Digital logic']);
    expect(changes.map((c) => c.kind)).toEqual(['ADDED_ITEM', 'SKIPPED_DUPLICATE']);
  });

  it('parses course wording into code and title', () => {
    expect(parseCourseWording('CMPE 126 Data Structures (in progress)')).toEqual({ code: 'CMPE 126', title: 'Data Structures' });
    expect(parseCourseWording('CS 46B Data Structures')).toEqual({ code: 'CS 46B', title: 'Data Structures' });
    expect(parseCourseWording('Data Structures')).toEqual({ code: null, title: 'Data Structures' });
  });
});

describe('approvalSignature', () => {
  const base = {
    acceptedRecommendations: [{ id: 'r1', wording: 'CMPE 146 Embedded Systems' }],
    completedProjects: [{ id: 'p1', completedDescription: 'Built a Python sensor logger.' }],
  };

  it('is stable and independent of order', () => {
    const twoRecs = { ...base, acceptedRecommendations: [...base.acceptedRecommendations, { id: 'r2', wording: 'Python' }] };
    const reversed = { ...twoRecs, acceptedRecommendations: [...twoRecs.acceptedRecommendations].reverse() };
    expect(approvalSignature(base)).toBe(approvalSignature(base));
    expect(approvalSignature(twoRecs)).toBe(approvalSignature(reversed));
  });

  it('changes when approvals change', () => {
    const sig = approvalSignature(base);
    expect(approvalSignature({ ...base, acceptedRecommendations: [] })).not.toBe(sig);
    expect(approvalSignature({ ...base, completedProjects: [] })).not.toBe(sig);
    expect(
      approvalSignature({ ...base, acceptedRecommendations: [{ id: 'r1', wording: 'CMPE 146 Embedded Systems (edited)' }] }),
    ).not.toBe(sig);
    expect(
      approvalSignature({ ...base, completedProjects: [{ id: 'p1', completedDescription: 'Built a logger.' }] }),
    ).not.toBe(sig);
    expect(approvalSignature({ ...base, acceptedRecommendations: [{ id: 'r2', wording: 'CMPE 146 Embedded Systems' }] })).not.toBe(sig);
  });
});

describe('resumeToLines', () => {
  it('lists header, headings, the group label once per run, then items', () => {
    const { content } = buildUpdatedResume({
      resumeEntries: [...RESUME_A_ENTRIES, { id: 'e0', section: 'HEADER', text: 'alex@example.edu', position: 0.5 }],
      acceptedRecommendations: baselineRecs,
      completedProjects: [],
    });
    expect(resumeToLines(content).slice(0, 7)).toEqual([
      'Alex Chen',
      'alex@example.edu',
      'Education',
      'B.S. Computer Engineering',
      'Relevant Coursework',
      'CMPE 146 Embedded Systems',
      'CMPE 126 Data Structures (in progress)',
    ]);
    expect(resumeToLines(content).filter((l) => l === 'Relevant Coursework')).toHaveLength(1);
  });

  it('lists an original section that has no items and drops blank lines', () => {
    const doc: ResumeDocument = {
      header: ['Alex Chen', '  '],
      sections: [
        { id: 's1', key: 'OTHER', heading: 'Awards', created: false, items: [] },
        { id: 's2', key: 'SKILLS', heading: 'Technical Skills', created: false, items: [{ id: 'i', text: ' ', added: false }] },
      ],
    };
    expect(resumeToLines(doc)).toEqual(['Alex Chen', 'Awards', 'Technical Skills']);
  });
});
