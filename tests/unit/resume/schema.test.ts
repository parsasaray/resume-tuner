import { describe, expect, it } from 'vitest';
import { buildUpdatedResume } from '@/lib/resume/builder';
import { zodToAppError } from '@/lib/server/http';
import { updatedResumePatchSchema } from '@/lib/types';

function built(headerLines: number) {
  const resumeEntries = [
    ...Array.from({ length: headerLines }, (_, i) => ({ id: `h${i}`, section: 'HEADER' as const, text: `Header line ${i + 1}`, position: i })),
    { id: 's1', section: 'SKILLS' as const, text: 'Python', position: headerLines },
  ];
  return buildUpdatedResume({
    resumeEntries,
    acceptedRecommendations: [{ id: 'r1', section: 'SKILLS', wording: 'Verilog' }],
    completedProjects: [],
  }).content;
}

describe('updatedResumePatchSchema agrees with the builder (FR-38)', () => {
  it('accepts a built resume with 13 header lines', () => {
    const content = built(13);
    expect(content.header).toHaveLength(13);
    expect(updatedResumePatchSchema.safeParse({ content }).success).toBe(true);
  });

  it('gives limit errors a plain message that names the field', () => {
    const message = (content: unknown) => {
      const result = updatedResumePatchSchema.safeParse({ content });
      expect(result.success).toBe(false);
      return zodToAppError(result.error!).message;
    };
    const content = built(1);
    expect(message({ ...content, sections: [{ ...content.sections[0], heading: 'H'.repeat(81) }] })).toBe(
      'A section heading must be 80 characters or fewer.',
    );
    expect(message({ ...content, header: ['x'.repeat(501)] })).toBe('Each name and contact line must be 500 characters or fewer.');
    const item = content.sections[0].items[0];
    expect(message({ ...content, sections: [{ ...content.sections[0], items: [{ ...item, text: 'x'.repeat(501) }] }] })).toBe(
      'Each resume line must be 500 characters or fewer.',
    );
    expect(message({ ...content, header: Array.from({ length: 201 }, () => 'x') })).toBe(
      'The name and contact area can hold at most 200 lines.',
    );
  });
});
