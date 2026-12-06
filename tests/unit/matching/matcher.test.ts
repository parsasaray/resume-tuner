import { describe, expect, it, vi } from 'vitest';
import type { AiProvider, MatchInput, RawMatch } from '@/lib/ai/provider';
import { matchByMeaning } from '@/lib/ai/semanticMatch';
import { matchRequirements, toMatchInput } from '@/lib/analysis/matcher';
import { baselineContext } from './baseline';

/** A provider whose matchRequirements is the given function; other methods are unused here. */
function providerWith(match: (input: MatchInput) => Promise<RawMatch[]>): AiProvider {
  return {
    name: 'mock',
    extractResume: vi.fn(),
    extractTranscript: vi.fn(),
    extractJob: vi.fn(),
    matchRequirements: vi.fn(match),
    writeRecommendationWordings: vi.fn(async () => []),
    suggestProjectIdeas: vi.fn(async () => []),
  };
}

const semanticProvider = providerWith(async (input) => matchByMeaning(input));

describe('matchRequirements on the SPEC baseline (TC-020)', () => {
  it('produces the baseline table', async () => {
    const results = await matchRequirements(semanticProvider, baselineContext());
    expect(results.map((r) => [r.requirementText, r.status, r.evidenceText])).toEqual([
      ['Python', 'ON_RESUME', 'Python'],
      ['embedded development', 'TRANSCRIPT_ONLY', 'CMPE 146 Embedded Systems'],
      ['digital logic', 'TRANSCRIPT_ONLY', 'CMPE 140 Digital Logic Lab'],
      ['data structures', 'TRANSCRIPT_ONLY', 'CMPE 126 Data Structures'],
      ['PCB design', 'NOT_FOUND', null],
    ]);
  });

  it('On Resume: evidence is the Skills entry, with a reason that names it', async () => {
    const [python] = await matchRequirements(semanticProvider, baselineContext());
    expect(python).toMatchObject({ evidenceType: 'RESUME_ENTRY', resumeEntryId: 'e-python', courseId: null });
    expect(python.reason).toBe('Your resume lists "Python" under Skills.');
  });

  it('Transcript Only: evidence is the course, and supporting courses are listed', async () => {
    const results = await matchRequirements(semanticProvider, baselineContext());
    expect(results[1]).toMatchObject({ evidenceType: 'COURSE', courseId: 'c-146', supportingCourseIds: ['c-146'] });
    expect(results[1].reason).toBe('CMPE 146 Embedded Systems on your transcript covers this, but your resume does not mention it.');
    expect(results[3].supportingCourseIds).toEqual(['c-126']);
  });

  it('Not Found: no evidence and a plain reason (TC-021, TC-023)', async () => {
    const ctx = baselineContext();
    ctx.requirements.push({ id: 'r-quantum', text: 'quantum cryptography', priority: 'REQUIRED' });
    const results = await matchRequirements(semanticProvider, ctx);
    for (const r of results.slice(4)) {
      expect(r).toMatchObject({ status: 'NOT_FOUND', evidenceType: null, resumeEntryId: null, courseId: null, evidenceText: null, supportingCourseIds: [] });
      expect(r.reason).toBe('No resume entry or credited course shows this requirement.');
    }
  });

  it('a course supports a requirement even when the resume also shows it', async () => {
    const ctx = baselineContext();
    ctx.courses.push({ id: 'c-py', code: 'CS 22A', title: 'Python Programming', status: 'COMPLETED' });
    const [python] = await matchRequirements(semanticProvider, ctx);
    expect(python.status).toBe('ON_RESUME');
    expect(python.supportingCourseIds).toEqual(['c-py']);
  });

  it('never shows Not Credited courses or HEADER entries to the provider', async () => {
    const provider = providerWith(async (input) => matchByMeaning(input));
    await matchRequirements(provider, baselineContext());
    const input = vi.mocked(provider.matchRequirements).mock.calls[0][0];
    expect(input.courses.map((c) => c.id)).toEqual(['c-146', 'c-126', 'c-140']);
    expect(input.resumeEntries.some((e) => e.section === 'HEADER')).toBe(false);
    expect(toMatchInput(baselineContext()).requirements).toHaveLength(5);
  });

  it('Not Credited courses support nothing even if a provider returns their ids (TC-008)', async () => {
    const ctx = baselineContext();
    ctx.requirements = [
      { id: 'q1', text: 'Calculus', priority: 'REQUIRED' },
      { id: 'q2', text: 'Circuits', priority: 'REQUIRED' },
      { id: 'q3', text: 'Circuits II', priority: 'REQUIRED' },
      { id: 'q4', text: 'Circuits III', priority: 'REQUIRED' },
    ];
    const cheating = providerWith(async () =>
      ctx.requirements.map((r) => ({
        requirementId: r.id,
        resumeEntryIds: [],
        courseIds: ['c-math30', 'c-ee90', 'c-ee91', 'c-ee92'],
        reason: 'These courses cover it.',
      })),
    );
    const results = await matchRequirements(cheating, ctx);
    expect(results.map((r) => r.status)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    expect(results.flatMap((r) => r.supportingCourseIds)).toEqual([]);
  });

  it('does not call the provider when there are no requirements', async () => {
    const provider = providerWith(async () => []);
    const ctx = baselineContext();
    ctx.requirements = [];
    await expect(matchRequirements(provider, ctx)).resolves.toEqual([]);
    expect(provider.matchRequirements).not.toHaveBeenCalled();
  });
});
