/** Hand-built baseline data (SPEC.md section B) for the recommendation tests. */
import type { AiProvider, RawProjectIdea, RawWording } from '@/lib/ai/provider';
import { courseLabel } from '@/lib/analysis/types';
import type { AnalysisCourse, GuardedMatch, ProjectContext } from '@/lib/analysis/types';
import type { Priority, ResumeSectionKey } from '@/lib/types';

export const courses: AnalysisCourse[] = [
  { id: 'c146', code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' },
  { id: 'c126', code: 'CMPE 126', title: 'Data Structures', status: 'IN_PROGRESS' },
  { id: 'c140', code: 'CMPE 140', title: 'Digital Logic Lab', status: 'COMPLETED' },
  { id: 'm30', code: 'MATH 30', title: 'Calculus', status: 'NOT_CREDITED' },
  { id: 'e90', code: 'EE 90', title: 'Circuits', status: 'NOT_CREDITED' },
];

export const resumeA: { section: ResumeSectionKey; text: string }[] = [
  { section: 'HEADER', text: 'Alex Chen' },
  { section: 'EDUCATION', text: 'B.S. Computer Engineering' },
  { section: 'SKILLS', text: 'Python' },
  { section: 'PROJECTS', text: 'Weather Dashboard - Built a Python dashboard.' },
  { section: 'EXPERIENCE', text: 'Test Intern - Automated reports.' },
  { section: 'OTHER', text: 'IEEE Member' },
];

export const resumeFull: { section: ResumeSectionKey; text: string }[] = [
  { section: 'HEADER', text: 'Alex Chen' },
  { section: 'EDUCATION', text: 'B.S. Computer Engineering' },
  {
    section: 'EDUCATION',
    text: 'Relevant Coursework: CMPE 146 Embedded Systems; CMPE 126 Data Structures; CMPE 140 Digital Logic Lab',
  },
  { section: 'SKILLS', text: 'Python' },
  { section: 'SKILLS', text: 'embedded development' },
  { section: 'SKILLS', text: 'digital logic' },
  { section: 'SKILLS', text: 'data structures' },
  { section: 'PROJECTS', text: 'Weather Dashboard - Built a Python dashboard.' },
];

export function onResume(id: string, text: string, priority: Priority, supporting: string[] = []): GuardedMatch {
  return {
    requirementId: id, requirementText: text, priority, status: 'ON_RESUME', reason: 'On the resume.',
    evidenceType: 'RESUME_ENTRY', resumeEntryId: 'e1', courseId: null, evidenceText: text,
    supportingCourseIds: supporting,
  };
}

export function transcriptOnly(id: string, text: string, priority: Priority, courseIds: string[]): GuardedMatch {
  const course = courses.find((c) => c.id === courseIds[0]);
  return {
    requirementId: id, requirementText: text, priority, status: 'TRANSCRIPT_ONLY', reason: 'On the transcript.',
    evidenceType: 'COURSE', resumeEntryId: null, courseId: courseIds[0],
    evidenceText: course ? courseLabel(course) : null, supportingCourseIds: courseIds,
  };
}

export function notFound(id: string, text: string, priority: Priority): GuardedMatch {
  return {
    requirementId: id, requirementText: text, priority, status: 'NOT_FOUND', reason: 'No evidence.',
    evidenceType: null, resumeEntryId: null, courseId: null, evidenceText: null, supportingCourseIds: [],
  };
}

export const baselineMatches: GuardedMatch[] = [
  onResume('r1', 'Python', 'REQUIRED'),
  transcriptOnly('r2', 'embedded development', 'REQUIRED', ['c146']),
  transcriptOnly('r3', 'digital logic', 'REQUIRED', ['c140']),
  transcriptOnly('r4', 'data structures', 'PREFERRED', ['c126']),
  notFound('r5', 'PCB design', 'PREFERRED'),
];

/** With resume_full every requirement except PCB design is on the resume; courses still support them. */
export const fullMatches: GuardedMatch[] = [
  onResume('r1', 'Python', 'REQUIRED'),
  onResume('r2', 'embedded development', 'REQUIRED', ['c146']),
  onResume('r3', 'digital logic', 'REQUIRED', ['c140']),
  onResume('r4', 'data structures', 'PREFERRED', ['c126']),
  notFound('r5', 'PCB design', 'PREFERRED'),
];

export function baselineProjectContext(avoidTitles: string[] = []): ProjectContext {
  return { matches: baselineMatches, courses, resumeEntries: resumeA, avoidTitles };
}

/** A provider whose wording and project answers are scripted; extraction and matching are unused. */
export function fakeProvider(options: {
  wordings?: RawWording[] | (() => Promise<RawWording[]>);
  ideas?: RawProjectIdea[] | (() => Promise<RawProjectIdea[]>);
} = {}): AiProvider & { wordingCalls: number; ideaCalls: number } {
  const unused = () => Promise.reject(new Error('not used in these tests'));
  const provider = {
    name: 'mock' as const,
    wordingCalls: 0,
    ideaCalls: 0,
    extractResume: unused,
    extractTranscript: unused,
    extractJob: unused,
    matchRequirements: unused,
    async writeRecommendationWordings() {
      provider.wordingCalls += 1;
      const w = options.wordings ?? [];
      return typeof w === 'function' ? w() : w;
    },
    async suggestProjectIdeas() {
      provider.ideaCalls += 1;
      const i = options.ideas ?? [];
      return typeof i === 'function' ? i() : i;
    },
  };
  return provider;
}
