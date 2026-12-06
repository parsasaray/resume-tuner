/** Test data for the review and updated resume screens. */
import type { AnalysisDTO, ProjectIdeaDTO, RecommendationDTO, UpdatedResumeDTO } from '@/lib/types';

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
    description: 'Build a small embedded sensor logger using what you learned in CMPE 146.',
    courseLabels: ['CMPE 146 Embedded Systems'],
    requirementTexts: ['embedded development'],
    effort: 'ONE_TO_FOUR_WEEKS',
    status: 'PENDING',
    completedDescription: null,
    label: 'Suggested - Not Completed',
    ...overrides,
  };
}

export function makeAnalysis(overrides: Partial<AnalysisDTO> = {}): AnalysisDTO {
  return {
    id: 'an-1',
    status: 'COMPLETED',
    stale: false,
    startedAt: '2026-11-01T10:00:00.000Z',
    completedAt: '2026-11-01T10:00:05.000Z',
    error: null,
    provider: 'heuristic',
    steps: [],
    summary: {
      required: { ON_RESUME: 1, TRANSCRIPT_ONLY: 2, NOT_FOUND: 0 },
      preferred: { ON_RESUME: 0, TRANSCRIPT_ONLY: 1, NOT_FOUND: 1 },
    },
    matches: [],
    missingItems: [],
    gaps: [],
    nothingMissing: false,
    recommendations: [
      makeRecommendation({ id: 'rec-1', status: 'ACCEPTED' }),
      makeRecommendation({ id: 'rec-2', itemName: 'digital logic', status: 'PENDING', rank: 2 }),
      makeRecommendation({ id: 'rec-3', itemName: 'data structures', status: 'REJECTED', rank: 3 }),
    ],
    projectIdeas: [
      makeProject({ id: 'proj-1', status: 'PLANNED' }),
      makeProject({ id: 'proj-2', title: 'Build a logic analyzer', status: 'COMPLETED' }),
    ],
    projectNote: null,
    counts: {
      recommendations: { PENDING: 3, ACCEPTED: 2, REJECTED: 1 },
      projects: { PENDING: 4, PLANNED: 5, REJECTED: 6, COMPLETED: 7 },
    },
    canCreateResume: true,
    ...overrides,
  };
}

export function makeUpdatedResume(overrides: Partial<UpdatedResumeDTO> = {}): UpdatedResumeDTO {
  return {
    id: 'ur-1',
    content: {
      header: ['Alex Chen', 'alex@example.com'],
      sections: [
        {
          id: 'sec-edu',
          key: 'EDUCATION',
          heading: 'Education',
          created: false,
          items: [
            { id: 'i-1', text: 'B.S. Computer Engineering', added: false },
            {
              id: 'i-2',
              text: 'CMPE 146 Embedded Systems',
              added: true,
              group: 'Relevant Coursework',
              source: { type: 'RECOMMENDATION', id: 'rec-1' },
            },
          ],
        },
        {
          id: 'sec-skills',
          key: 'SKILLS',
          heading: 'Skills',
          created: false,
          items: [
            { id: 'i-3', text: 'Python', added: false },
            {
              id: 'i-4',
              text: 'Digital logic (CMPE 140 Digital Logic Lab coursework)',
              added: true,
              source: { type: 'RECOMMENDATION', id: 'rec-2' },
            },
          ],
        },
      ],
    },
    changes: [
      { kind: 'ADDED_ITEM', section: 'Education', text: 'CMPE 146 Embedded Systems' },
      { kind: 'CREATED_SECTION', section: 'Projects', text: '' },
      { kind: 'SKIPPED_DUPLICATE', section: 'Skills', text: 'Python' },
    ],
    outOfSync: false,
    updatedAt: '2026-11-01T10:05:00.000Z',
    ...overrides,
  };
}
