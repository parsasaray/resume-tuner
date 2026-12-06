/**
 * Baseline-shaped test data (resume_A + transcript_A + job_A, SPEC section B)
 * for the analysis and recommendations component tests.
 */
import type { AnalysisDTO, AnalysisStepDTO, ProjectIdeaDTO, RecommendationDTO } from '@/lib/types';

export function makeRecommendation(overrides: Partial<RecommendationDTO> = {}): RecommendationDTO {
  return {
    id: 'rec-1',
    missingItemId: 'mi-1',
    itemName: 'embedded development',
    itemType: 'SKILL',
    section: 'SKILLS',
    suggestedWording: 'Embedded development (CMPE 146 Embedded Systems coursework)',
    wording: 'Embedded development (CMPE 146 Embedded Systems coursework)',
    evidence: [{ type: 'COURSE', label: 'CMPE 146 Embedded Systems' }],
    requirementTexts: ['embedded development'],
    status: 'PENDING',
    coversRequired: true,
    coverageCount: 1,
    relevanceScore: 90,
    rank: 1,
    ...overrides,
  };
}

export function makeProject(overrides: Partial<ProjectIdeaDTO> = {}): ProjectIdeaDTO {
  return {
    id: 'proj-1',
    title: 'Build a sensor logger',
    description: 'Build a small embedded sensor logger that records readings using ideas from CMPE 146.',
    courseLabels: ['CMPE 146 Embedded Systems'],
    requirementTexts: ['embedded development'],
    effort: 'ONE_TO_FOUR_WEEKS',
    status: 'PENDING',
    completedDescription: null,
    label: 'Suggested - Not Completed',
    ...overrides,
  };
}

export const RUNNING_STEPS: AnalysisStepDTO[] = [
  { key: 'COMPARING', label: 'Comparing qualifications', state: 'DONE' },
  { key: 'IDENTIFYING_GAPS', label: 'Identifying gaps', state: 'IN_PROGRESS' },
  { key: 'GENERATING_RECOMMENDATIONS', label: 'Generating recommendations', state: 'WAITING' },
  { key: 'GENERATING_PROJECTS', label: 'Suggesting project ideas', state: 'WAITING' },
];

export function makeAnalysis(overrides: Partial<AnalysisDTO> = {}): AnalysisDTO {
  return {
    id: 'an-1',
    status: 'COMPLETED',
    stale: false,
    startedAt: '2026-11-01T10:00:00.000Z',
    completedAt: '2026-11-01T10:00:05.000Z',
    error: null,
    provider: 'heuristic',
    steps: RUNNING_STEPS.map((step) => ({ ...step, state: 'DONE' })),
    summary: {
      required: { ON_RESUME: 1, TRANSCRIPT_ONLY: 2, NOT_FOUND: 0 },
      preferred: { ON_RESUME: 0, TRANSCRIPT_ONLY: 1, NOT_FOUND: 1 },
    },
    matches: [
      {
        id: 'm1',
        requirementId: 'r1',
        requirementText: 'Python',
        priority: 'REQUIRED',
        status: 'ON_RESUME',
        reason: 'Your resume lists "Python" under Skills.',
        evidenceType: 'RESUME_ENTRY',
        evidenceText: 'Python',
      },
      {
        id: 'm2',
        requirementId: 'r2',
        requirementText: 'embedded development',
        priority: 'REQUIRED',
        status: 'TRANSCRIPT_ONLY',
        reason: 'CMPE 146 Embedded Systems on your transcript covers this, but your resume does not mention it.',
        evidenceType: 'COURSE',
        evidenceText: 'CMPE 146 Embedded Systems',
      },
      {
        id: 'm3',
        requirementId: 'r3',
        requirementText: 'digital logic',
        priority: 'REQUIRED',
        status: 'TRANSCRIPT_ONLY',
        reason: 'CMPE 140 Digital Logic Lab on your transcript covers this, but your resume does not mention it.',
        evidenceType: 'COURSE',
        evidenceText: 'CMPE 140 Digital Logic Lab',
      },
      {
        id: 'm4',
        requirementId: 'r4',
        requirementText: 'data structures',
        priority: 'PREFERRED',
        status: 'TRANSCRIPT_ONLY',
        reason: 'CMPE 126 Data Structures on your transcript covers this, but your resume does not mention it.',
        evidenceType: 'COURSE',
        evidenceText: 'CMPE 126 Data Structures',
      },
      {
        id: 'm5',
        requirementId: 'r5',
        requirementText: 'PCB design',
        priority: 'PREFERRED',
        status: 'NOT_FOUND',
        reason: 'No resume entry or credited course shows this requirement.',
        evidenceType: null,
        evidenceText: null,
      },
    ],
    missingItems: [
      {
        id: 'mi-1',
        type: 'COURSE',
        name: 'CMPE 146 Embedded Systems',
        courseLabel: 'CMPE 146 Embedded Systems',
        requirementTexts: ['embedded development'],
        coversRequired: true,
      },
      {
        id: 'mi-2',
        type: 'LAB_OR_PROJECT_COURSE',
        name: 'CMPE 140 Digital Logic Lab',
        courseLabel: 'CMPE 140 Digital Logic Lab',
        requirementTexts: ['digital logic'],
        coversRequired: true,
      },
      {
        id: 'mi-3',
        type: 'SKILL',
        name: 'data structures',
        courseLabel: 'CMPE 126 Data Structures',
        requirementTexts: ['data structures'],
        coversRequired: false,
      },
    ],
    gaps: [
      {
        id: 'm5',
        requirementId: 'r5',
        requirementText: 'PCB design',
        priority: 'PREFERRED',
        status: 'NOT_FOUND',
        reason: 'No resume entry or credited course shows this requirement.',
        evidenceType: null,
        evidenceText: null,
      },
    ],
    nothingMissing: false,
    recommendations: [
      makeRecommendation({ id: 'rec-2', itemName: 'data structures', rank: 2, coversRequired: false }),
      makeRecommendation(),
    ],
    projectIdeas: [makeProject()],
    projectNote: null,
    counts: {
      recommendations: { PENDING: 2, ACCEPTED: 0, REJECTED: 0 },
      projects: { PENDING: 1, PLANNED: 0, REJECTED: 0, COMPLETED: 0 },
    },
    canCreateResume: false,
    ...overrides,
  };
}
