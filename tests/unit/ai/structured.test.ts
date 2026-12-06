import { describe, expect, it, vi } from 'vitest';
import { z as z3 } from 'zod';
import { AiOutputError } from '@/lib/ai/provider';
import { matchOutputSchema } from '@/lib/ai/schemas';
import { buildCorrectionPrompt, generateStructured, stripCodeFence } from '@/lib/ai/structured';

const valid = JSON.stringify({
  matches: [{ requirementId: 'r1', resumeEntryIds: ['e1'], courseIds: [], reason: 'Listed under Skills.' }],
});

describe('generateStructured (analysis validation)', () => {
  it('returns the parsed value when the first answer is valid', async () => {
    const generate = vi.fn(async () => valid);
    const result = await generateStructured({ operation: 'matchRequirements', schema: matchOutputSchema, generate });
    expect(result.matches[0].requirementId).toBe('r1');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledWith(1, null);
  });

  it('accepts JSON inside a fenced code block', async () => {
    const generate = vi.fn(async () => '```json\n' + valid + '\n```');
    const result = await generateStructured({ operation: 'm', schema: matchOutputSchema, generate });
    expect(result.matches).toHaveLength(1);
    expect(stripCodeFence('Here it is:\n```\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('retries once with a correction that quotes the validation errors, then succeeds', async () => {
    const generate = vi
      .fn<(attempt: 1 | 2, correction: string | null) => Promise<string>>()
      .mockResolvedValueOnce(JSON.stringify({ matches: [{ requirementId: 'r1', resumeEntryIds: 'e1' }] }))
      .mockResolvedValueOnce(valid);
    const result = await generateStructured({ operation: 'matchRequirements', schema: matchOutputSchema, generate });
    expect(result.matches[0].resumeEntryIds).toEqual(['e1']);
    expect(generate).toHaveBeenCalledTimes(2);
    const [attempt, correction] = generate.mock.calls[1];
    expect(attempt).toBe(2);
    expect(correction).toContain('matches.0.resumeEntryIds');
    expect(correction).toContain('matches.0.courseIds');
    expect(correction).toContain('did not pass validation');
  });

  it('retries after malformed JSON', async () => {
    const generate = vi.fn<(a: 1 | 2, c: string | null) => Promise<string>>()
      .mockResolvedValueOnce('{ not json')
      .mockResolvedValueOnce(valid);
    await expect(generateStructured({ operation: 'm', schema: matchOutputSchema, generate })).resolves.toBeTruthy();
    expect(generate.mock.calls[1][1]).toContain('not valid JSON');
  });

  it('throws AiOutputError when the answer is invalid twice', async () => {
    const generate = vi.fn(async () => '{"matches": "nope"}');
    const promise = generateStructured({ operation: 'matchRequirements', schema: matchOutputSchema, generate });
    await expect(promise).rejects.toBeInstanceOf(AiOutputError);
    await expect(promise).rejects.toMatchObject({ operation: 'matchRequirements' });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('rejects strings and arrays over their bounds', async () => {
    const tooLong = JSON.stringify({
      matches: [{ requirementId: 'r1', resumeEntryIds: [], courseIds: [], reason: 'x'.repeat(301) }],
    });
    const generate = vi.fn(async () => tooLong);
    await expect(generateStructured({ operation: 'm', schema: matchOutputSchema, generate })).rejects.toBeInstanceOf(
      AiOutputError,
    );
  });

  it('works with a Zod 3 schema too', async () => {
    const schema = z3.object({ n: z3.number() });
    await expect(generateStructured({ operation: 'm', schema, generate: async () => '{"n": 2}' })).resolves.toEqual({ n: 2 });
  });

  it('does not retry when the service itself fails', async () => {
    const generate = vi.fn(async () => {
      throw new Error('network down');
    });
    await expect(generateStructured({ operation: 'm', schema: matchOutputSchema, generate })).rejects.toThrow('network down');
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('builds a correction prompt that echoes a truncated previous answer', () => {
    const prompt = buildCorrectionPrompt('op', ['a: bad'], 'y'.repeat(5000));
    expect(prompt).toContain('- a: bad');
    expect(prompt.length).toBeLessThan(2600);
  });
});
