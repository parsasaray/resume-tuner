/** Regression tests for the semantic-matching review findings (alternatives, loose phrases, degrees). */
import { describe, expect, it } from 'vitest';
import { heuristicProvider } from '@/lib/ai/heuristicProvider';
import { matchByMeaning, requirementAlternatives, showsRequirement } from '@/lib/ai/semanticMatch';

describe('either/or requirements (FR-15, FR-16)', () => {
  it.each([
    ['C/C++', 'C++'],
    ['C/C++', 'C'],
    ['Python or Java', 'Python'],
    ['Python or Java', 'Java'],
    ['Java, Python, or C++', 'C++'],
    ['experience with Python or Java', 'Python'],
  ])('"%s" is shown by "%s"', (requirement, evidence) => {
    expect(showsRequirement(requirement, evidence)).toBe(true);
  });

  it.each([
    ['C/C++', 'Java'],
    ['Python or Java', 'JavaScript'],
    ['Python, Java', 'Python'],
    ['Python and Java', 'Python'],
  ])('"%s" is not shown by "%s"', (requirement, evidence) => {
    expect(showsRequirement(requirement, evidence)).toBe(false);
  });

  it('keeps single-concept slash phrases whole', () => {
    expect(requirementAlternatives('CI/CD')).toEqual(['CI/CD']);
    expect(requirementAlternatives('TCP/IP')).toEqual(['TCP/IP']);
    expect(requirementAlternatives('Linux/Unix')).toEqual(['Linux/Unix']);
    expect(showsRequirement('CI/CD', 'continuous integration')).toBe(true);
    expect(showsRequirement('Linux/Unix', 'Ubuntu')).toBe(true);
  });

  it('the default provider matches a posting that lists alternatives', async () => {
    const matches = await heuristicProvider.matchRequirements({
      requirements: [
        { id: 'r1', text: 'C/C++', priority: 'REQUIRED' },
        { id: 'r2', text: 'Python or Java', priority: 'REQUIRED' },
      ],
      resumeEntries: [
        { id: 'e1', section: 'SKILLS', text: 'Python' },
        { id: 'e2', section: 'SKILLS', text: 'C' },
        { id: 'e3', section: 'SKILLS', text: 'C++' },
      ],
      courses: [{ id: 'c1', code: 'CS 30', title: 'Programming in C', status: 'COMPLETED' }],
    });
    expect(matches.find((m) => m.requirementId === 'r1')?.resumeEntryIds).toEqual(['e2', 'e3']);
    expect(matches.find((m) => m.requirementId === 'r2')?.resumeEntryIds).toEqual(['e1']);
  });
});

describe('loose single-letter, short and stemmed phrases do not match', () => {
  it.each([
    ['R', 'R&D Intern - Automated reports.'],
    ['C', 'Objective-C'],
    ['Go', 'Go-to contact for the team'],
    ['embeddings', 'Embedded Systems'],
    ['Cloud computing', 'Built a word cloud generator in Python'],
    ['Networking', 'Networking events volunteer'],
  ])('"%s" is not shown by "%s"', (requirement, evidence) => {
    expect(showsRequirement(requirement, evidence)).toBe(false);
  });

  it.each([
    ['R', 'R'],
    ['R', 'Statistics in R and Python'],
    ['C', 'Embedded C'],
    ['C', 'C/C++'],
    ['embeddings', 'Word embeddings for search'],
    ['embedded development', 'Embedded Systems'],
    ['cloud', 'AWS'],
    ['cloud computing', 'Azure'],
    ['networking', 'Computer Networks'],
    ['networking', 'TCP/IP'],
  ])('"%s" is still shown by "%s"', (requirement, evidence) => {
    expect(showsRequirement(requirement, evidence)).toBe(true);
  });

  it('an ML embeddings requirement is not Transcript Only from Embedded Systems', () => {
    const [match] = matchByMeaning({
      requirements: [{ id: 'r', text: 'embeddings', priority: 'REQUIRED' }],
      resumeEntries: [],
      courses: [{ id: 'c', code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' }],
    });
    expect(match.courseIds).toEqual([]);
  });
});

describe('degree requirements (FR-11)', () => {
  it.each([
    ["Bachelor's degree in Computer Engineering", 'B.S. Computer Engineering'],
    ["Bachelor’s degree in Computer Engineering", 'BS Computer Engineering'],
    ["Bachelor's degree in Computer Engineering", 'Bachelor of Science in Computer Engineering'],
    ["Master's degree", 'M.S. Electrical Engineering'],
  ])('"%s" is shown by "%s"', (requirement, evidence) => {
    expect(showsRequirement(requirement, evidence)).toBe(true);
  });

  it.each([
    ["Bachelor's degree in Computer Engineering", 'B.S. Biology'],
    ["Master's degree in Computer Engineering", 'B.S. Computer Engineering'],
    ["Bachelor's degree", 'IEEE Member'],
  ])('"%s" is not shown by "%s"', (requirement, evidence) => {
    expect(showsRequirement(requirement, evidence)).toBe(false);
  });
});
