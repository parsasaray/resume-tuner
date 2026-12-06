import { describe, expect, it } from 'vitest';
import {
  buildJobExtractionPrompt,
  buildMatchPrompt,
  buildProjectIdeasPrompt,
  buildResumeExtractionPrompt,
  buildTranscriptExtractionPrompt,
  buildWordingPrompt,
  SYSTEM_RULES,
} from '@/lib/ai/prompts';

describe('SYSTEM_RULES', () => {
  it.each([
    'Use only the supplied documents.',
    'Never invent facts.',
    'Every recommendation needs evidence.',
    'Not Credited courses are ineligible.',
    'Not Found requirements cannot receive recommendations.',
    'Do not claim projects are completed without user confirmation.',
    'Do not create unsupported resume content.',
    'Respond with JSON only, matching the given schema.',
  ])('states "%s"', (rule) => {
    expect(SYSTEM_RULES).toContain(rule);
  });

  it('is plain prose without shouting', () => {
    expect(SYSTEM_RULES).not.toMatch(/\b(?!JSON\b)[A-Z]{4,}\b/);
  });
});

describe('prompt builders', () => {
  it('list every requirement, entry and course id for matching and ask for those ids only', () => {
    const prompt = buildMatchPrompt({
      requirements: [{ id: 'req-1', text: 'Python', priority: 'REQUIRED' }],
      resumeEntries: [{ id: 'ent-1', section: 'SKILLS', text: 'Python' }],
      courses: [{ id: 'crs-1', code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' }],
    });
    for (const id of ['req-1', 'ent-1', 'crs-1']) expect(prompt).toContain(`id ${id}`);
    expect(prompt).toMatch(/Use only the ids listed/);
    expect(prompt).toMatch(/by meaning/);
  });

  it('give ids for wording items and project pairs', () => {
    const wording = buildWordingPrompt({
      items: [
        {
          id: 'item-1',
          type: 'SKILL',
          name: 'embedded development',
          section: 'SKILLS',
          course: { code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' },
          requirementTexts: ['embedded development'],
        },
      ],
      resumeTexts: ['Python'],
    });
    expect(wording).toContain('id item-1');
    expect(wording).toMatch(/Do not add numbers, tools/);

    const projects = buildProjectIdeasPrompt({
      supportPairs: [
        { course: { id: 'crs-1', code: 'CMPE 146', title: 'Embedded Systems' }, requirement: { id: 'req-2', text: 'embedded development' } },
      ],
      resumeBackedRequirements: [{ id: 'req-1', text: 'Python' }],
      existingProjectTitles: ['Weather Dashboard'],
      avoidTitles: ['Old Idea'],
      count: 3,
    });
    for (const text of ['course id crs-1', 'requirement id req-2', 'requirement id req-1', 'Weather Dashboard', 'Old Idea']) {
      expect(projects).toContain(text);
    }
    expect(projects).toMatch(/never as something already done/);
  });

  it('wrap document text for extraction', () => {
    expect(buildResumeExtractionPrompt('Alex Chen')).toContain('<resume>\nAlex Chen\n</resume>');
    expect(buildTranscriptExtractionPrompt('CMPE 146')).toContain('<transcript>');
    expect(buildJobExtractionPrompt('Required: Python.')).toContain('PREFERRED');
  });
});
