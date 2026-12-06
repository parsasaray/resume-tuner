import { describe, expect, it } from 'vitest';
import { extractText, parseJobPosting } from '@/lib/parsing';
import { FIXTURE_TEXT, readFixture } from '../../fixtures/helpers';

const JOB_A = {
  title: 'Embedded Software Intern',
  company: 'Acme Devices',
  requirements: [
    { text: 'Python', priority: 'REQUIRED' },
    { text: 'embedded development', priority: 'REQUIRED' },
    { text: 'digital logic', priority: 'REQUIRED' },
    { text: 'data structures', priority: 'PREFERRED' },
    { text: 'PCB design', priority: 'PREFERRED' },
  ],
};

describe('parseJobPosting (FR-11)', () => {
  it('extracts job_A (TC-014)', () => {
    expect(parseJobPosting(FIXTURE_TEXT.job_A)).toEqual(JOB_A);
  });

  it('gives the same result for the TXT, PDF and DOCX uploads (TC-012)', async () => {
    const files = [
      ['job_A.txt', 'txt'],
      ['job_A.pdf', 'pdf'],
      ['job_A.docx', 'docx'],
    ] as const;
    for (const [name, kind] of files) {
      expect(parseJobPosting(await extractText(readFixture(name), kind, 'JOB_POSTING'))).toEqual(JOB_A);
    }
  });

  it('classifies the one-line posting of TC-015', () => {
    expect(parseJobPosting(FIXTURE_TEXT.job_oneLine)).toEqual({
      title: 'QA Intern',
      company: 'Example Co',
      requirements: [
        { text: 'Python', priority: 'REQUIRED' },
        { text: 'SQL', priority: 'PREFERRED' },
        { text: 'Linux', priority: 'PREFERRED' },
        { text: 'Git', priority: 'PREFERRED' },
      ],
    });
  });

  it('extracts job_B', () => {
    expect(parseJobPosting(FIXTURE_TEXT.job_B)).toEqual({
      title: 'Python Intern',
      company: 'Acme Devices',
      requirements: [{ text: 'Python', priority: 'REQUIRED' }],
    });
  });

  it('finds no requirements in job_empty (FR-13)', async () => {
    expect(parseJobPosting(FIXTURE_TEXT.job_empty)).toEqual({ title: null, company: 'Acme Devices', requirements: [] });
    const fromFile = await extractText(readFixture('job_empty.txt'), 'txt', 'JOB_POSTING');
    expect(parseJobPosting(fromFile).requirements).toEqual([]);
  });

  it('handles a realistic multi-line posting with bullet lists', () => {
    const text = [
      'Firmware Engineering Intern',
      'Company: Globex Corporation',
      'Location: San Jose, CA',
      '',
      'About the role',
      'You will help our team ship firmware for sensors. Requirements are listed below.',
      '',
      'Responsibilities:',
      '- Write and test C code',
      '- Review designs',
      '',
      'Requirements:',
      '• Currently pursuing a B.S. in Computer Engineering',
      '• Experience with C or C++',
      '• Familiarity with Git',
      '• Experience with RTOS is a plus',
      '',
      'Preferred qualifications:',
      '- Python scripting',
      '- Oscilloscope and logic analyzer use',
      '- PCB design (nice to have)',
      '',
      'Benefits:',
      '- Free lunch',
      '- Flexible hours',
    ].join('\n');
    expect(parseJobPosting(text)).toEqual({
      title: 'Firmware Engineering Intern',
      company: 'Globex Corporation',
      requirements: [
        { text: 'Currently pursuing a B.S. in Computer Engineering', priority: 'REQUIRED' },
        { text: 'Experience with C or C++', priority: 'REQUIRED' },
        { text: 'Familiarity with Git', priority: 'REQUIRED' },
        { text: 'Experience with RTOS', priority: 'PREFERRED' },
        { text: 'Python scripting', priority: 'PREFERRED' },
        { text: 'Oscilloscope and logic analyzer use', priority: 'PREFERRED' },
        { text: 'PCB design', priority: 'PREFERRED' },
      ],
    });
  });

  it('accepts headings without a colon and stops at a closing paragraph', () => {
    const text = ['Role: Data Intern', 'Minimum Qualifications', 'SQL, Excel and Tableau', '', 'We are an equal opportunity employer.'].join(
      '\n',
    );
    expect(parseJobPosting(text)).toEqual({
      title: 'Data Intern',
      company: null,
      requirements: [
        { text: 'SQL', priority: 'REQUIRED' },
        { text: 'Excel and Tableau', priority: 'REQUIRED' },
      ],
    });
  });

  it('splits on commas when there are no semicolons, and de-duplicates case-insensitively', () => {
    const job = parseJobPosting('Title: Web Intern\nRequired: JavaScript, React, and HTML.\nPreferred: react, TypeScript.');
    expect(job.requirements).toEqual([
      { text: 'JavaScript', priority: 'REQUIRED' },
      { text: 'React', priority: 'REQUIRED' },
      { text: 'HTML', priority: 'REQUIRED' },
      { text: 'TypeScript', priority: 'PREFERRED' },
    ]);
  });

  it('maps every preferred label to PREFERRED', () => {
    const job = parseJobPosting('Must have: Java.\nBonus: Kotlin.\nDesired: Swift.\nNice-to-have: Rust.');
    expect(job.requirements).toEqual([
      { text: 'Java', priority: 'REQUIRED' },
      { text: 'Kotlin', priority: 'PREFERRED' },
      { text: 'Swift', priority: 'PREFERRED' },
      { text: 'Rust', priority: 'PREFERRED' },
    ]);
  });

  it('uses the first short line as the title when there is no label', () => {
    expect(parseJobPosting('Hardware Intern\nRequired: Verilog').title).toBe('Hardware Intern');
  });
  it('dotted abbreviations (B.S., U.S.) do not end an inline list; an acronym before a sentence does', () => {
    const texts = (t: string) => parseJobPosting(t).requirements.map((r) => r.text);
    expect(texts('Required: B.S. Computer Science, Python')).toEqual(['B.S. Computer Science', 'Python']);
    expect(texts('Required: U.S. Army clearance; Linux')).toEqual(['U.S. Army clearance', 'Linux']);
    expect(texts('Required: Python, SQL. We pay well.')).toEqual(['Python', 'SQL']);
  });

  it('keeps only the bullet block right under a heading and strips emoji bullets', () => {
    const job = parseJobPosting("What you'll bring\n✅ SQL\n\n🔹 Excel\nDay-to-day duties\n- File reports");
    expect(job.requirements.map((r) => r.text)).toEqual(['SQL', 'Excel']);
  });
});
