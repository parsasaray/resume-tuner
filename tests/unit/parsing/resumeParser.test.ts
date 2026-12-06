import { describe, expect, it } from 'vitest';
import { extractText, parseResume } from '@/lib/parsing';
import { FIXTURE_TEXT, readFixture } from '../../fixtures/helpers';

const RESUME_A_ENTRIES = [
  { section: 'HEADER', text: 'Alex Chen' },
  { section: 'EDUCATION', text: 'B.S. Computer Engineering' },
  { section: 'SKILLS', text: 'Python' },
  { section: 'PROJECTS', text: 'Weather Dashboard - Built a Python dashboard.' },
  { section: 'EXPERIENCE', text: 'Test Intern - Automated reports.' },
  { section: 'OTHER', text: 'IEEE Member' },
];

describe('parseResume (FR-3)', () => {
  it('sorts resume_A into sections, one entry per line', () => {
    expect(parseResume(FIXTURE_TEXT.resume_A)).toEqual(RESUME_A_ENTRIES);
  });

  it('parses resume_A from the real PDF and DOCX', async () => {
    expect(parseResume(await extractText(readFixture('resume_A.pdf'), 'pdf', 'RESUME'))).toEqual(RESUME_A_ENTRIES);
    expect(parseResume(await extractText(readFixture('resume_A.docx'), 'docx', 'RESUME'))).toEqual(RESUME_A_ENTRIES);
  });

  it('splits Skills and keeps the Relevant Coursework line as one Education entry (resume_full)', async () => {
    const entries = parseResume(await extractText(readFixture('resume_full.pdf'), 'pdf', 'RESUME'));
    expect(entries.filter((e) => e.section === 'SKILLS').map((e) => e.text)).toEqual([
      'Python',
      'embedded development',
      'digital logic',
      'data structures',
    ]);
    expect(entries.filter((e) => e.section === 'EDUCATION').map((e) => e.text)).toEqual([
      'B.S. Computer Engineering',
      'Relevant Coursework: CMPE 146 Embedded Systems; CMPE 126 Data Structures; CMPE 140 Digital Logic Lab',
    ]);
  });

  it('matches heading variants loosely and handles bullets', () => {
    const text = [
      'Jordan Lee',
      'jordan@example.com | (408) 555-0100',
      'EDUCATION',
      'B.S. Computer Science, San Jose State University, May 2027',
      'Technical Skills:',
      'Languages: Python, C (C99, C11), Java',
      'Git | Linux • Docker',
      'Work Experience',
      '• Software Intern, Acme - Wrote tests, fixed bugs',
      '- Tutor, SJSU',
      'Academic Projects',
      '* Line Follower Robot - Built with an Arduino',
      'Awards',
      "Dean's List",
      'RESEARCH',
      'Undergraduate researcher',
    ].join('\n');
    expect(parseResume(text)).toEqual([
      { section: 'HEADER', text: 'Jordan Lee' },
      { section: 'HEADER', text: 'jordan@example.com | (408) 555-0100' },
      { section: 'EDUCATION', text: 'B.S. Computer Science, San Jose State University, May 2027' },
      { section: 'SKILLS', text: 'Python' },
      { section: 'SKILLS', text: 'C (C99, C11)' },
      { section: 'SKILLS', text: 'Java' },
      { section: 'SKILLS', text: 'Git' },
      { section: 'SKILLS', text: 'Linux' },
      { section: 'SKILLS', text: 'Docker' },
      { section: 'EXPERIENCE', text: 'Software Intern, Acme - Wrote tests, fixed bugs' },
      { section: 'EXPERIENCE', text: 'Tutor, SJSU' },
      { section: 'PROJECTS', text: 'Line Follower Robot - Built with an Arduino' },
      { section: 'OTHER', text: "Dean's List" },
      { section: 'OTHER', text: 'Undergraduate researcher' },
    ]);
  });

  it('accepts an inline heading such as "Skills: Python, SQL"', () => {
    expect(parseResume('Sam\nSkills: Python, SQL\nEmployment\nCashier')).toEqual([
      { section: 'HEADER', text: 'Sam' },
      { section: 'SKILLS', text: 'Python' },
      { section: 'SKILLS', text: 'SQL' },
      { section: 'EXPERIENCE', text: 'Cashier' },
    ]);
  });

  it('returns nothing for empty text', () => {
    expect(parseResume('  \n ')).toEqual([]);
  });
});

describe('parseResume headings (review fix)', () => {
  it('recognises title-case headings with "&" and common section names', () => {
    const text = [
      'Alex',
      'PROJECTS',
      'Weather Dashboard',
      'Research Experience',
      'Lab Assistant - FPGA testing',
      'Skills & Interests',
      'Git, Linux',
      'Embedded Systems Projects',
      'Line Follower Robot',
    ].join('\n');
    expect(parseResume(text)).toEqual([
      { section: 'HEADER', text: 'Alex' },
      { section: 'PROJECTS', text: 'Weather Dashboard' },
      { section: 'EXPERIENCE', text: 'Lab Assistant - FPGA testing' },
      { section: 'SKILLS', text: 'Git' },
      { section: 'SKILLS', text: 'Linux' },
      { section: 'PROJECTS', text: 'Line Follower Robot' },
    ]);
  });

  it('keeps short entries that end in a heading word inside their own section', () => {
    const text = ['SKILLS', 'Soft Skills', 'EXPERIENCE', 'User Experience Intern', 'PROJECTS', 'Skill Tracker App'].join('\n');
    expect(parseResume(text).map((entry) => `${entry.section}:${entry.text}`)).toEqual([
      'SKILLS:Soft Skills',
      'EXPERIENCE:User Experience Intern',
      'PROJECTS:Skill Tracker App',
    ]);
  });
});
