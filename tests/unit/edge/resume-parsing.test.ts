/**
 * Pure-library probes for the resume parser and the privacy filter, pinning the root causes of the
 * defects found by tests/integration/edge-resume-parsing.test.ts. Defects are written as it.
 */
import { describe, expect, it } from 'vitest';
import { parseResume } from '@/lib/parsing/resumeParser';
import { redactPersonalInfo } from '@/lib/parsing/privacy';

const parse = (lines: string[]) => parseResume(redactPersonalInfo(lines.join('\n')).text);

describe('resume parser edge cases', () => {
  it('a known ALL-CAPS heading still switches section', () => {
    expect(parse(['Kai', 'TECHNICAL SKILLS', 'Python'])).toEqual([
      { section: 'HEADER', text: 'Kai' },
      { section: 'SKILLS', text: 'Python' },
    ]);
  });

  it('an ALL-CAPS name before the first heading stays in the header', () => {
    expect(parse(['JORDAN LEE', 'Education', 'B.S.'])[0]).toEqual({ section: 'HEADER', text: 'JORDAN LEE' });
  });

  it('a truly unknown ALL-CAPS heading sends its lines to Other without becoming an entry', () => {
    expect(parse(['Kai', 'Education', 'B.S.', 'RESEARCH', 'Studied sensors'])).toEqual([
      { section: 'HEADER', text: 'Kai' },
      { section: 'EDUCATION', text: 'B.S.' },
      { section: 'OTHER', text: 'Studied sensors' },
    ]);
  });

  it('DEFECT: an ALL-CAPS acronym line (SQL) inside Skills is kept as a skill', () => {
    expect(parse(['Kai', 'Skills', 'SQL', 'Python'])).toEqual([
      { section: 'HEADER', text: 'Kai' },
      { section: 'SKILLS', text: 'SQL' },
      { section: 'SKILLS', text: 'Python' },
    ]);
  });

  it('DEFECT: "Projects & Research" is a Projects heading', () => {
    expect(parse(['Kai', 'Skills', 'C', 'Projects & Research', 'Rover - Built a rover, wrote firmware.'])).toContainEqual({
      section: 'PROJECTS',
      text: 'Rover - Built a rover, wrote firmware.',
    });
  });

  it('a project line with commas outside Skills is one entry', () => {
    expect(parse(['Kai', 'Projects', 'Rover - Built a rover, wrote firmware.'])).toContainEqual({
      section: 'PROJECTS',
      text: 'Rover - Built a rover, wrote firmware.',
    });
  });
});

describe('privacy filter on resume contact lines', () => {
  it('removes a street address separated by pipes', () => {
    expect(redactPersonalInfo('a@b.co | 555-123-4567 | 77 Ocean Drive').text).toBe('a@b.co | 555-123-4567');
  });

  it('DEFECT: removes a street address separated by a middle dot', () => {
    expect(redactPersonalInfo('a@b.co · 555-123-4567 · 77 Ocean Drive').text).not.toContain('77 Ocean Drive');
  });

  it('DEFECT: removes a street address separated by a bullet', () => {
    expect(redactPersonalInfo('a@b.co • 77 Ocean Drive • github.com/a').text).not.toContain('77 Ocean Drive');
  });

  it('keeps the phone number and email', () => {
    const out = redactPersonalInfo('kai@example.com | (408) 555-0199 | linkedin.com/in/kai').text;
    expect(out).toBe('kai@example.com | (408) 555-0199 | linkedin.com/in/kai');
  });
});
