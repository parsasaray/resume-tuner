/**
 * Adversarial probes for the resume pipeline (FR-3, FR-4, FR-9, FR-37, SPEC "Resume header").
 *
 * Realistic resumes are built as PDF and DOCX with the fixture helpers and uploaded through the
 * real route handlers. Each probe checks that no line is lost, that entries land in a sensible
 * section, that the header keeps the name and contact line but never a street address, student
 * ID or birth date, and that the updated resume reproduces every original entry unchanged.
 *
 * Probes that expose a defect are written as it.fails so the suite stays green.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { makeTextDocx, makeTextPdf } from '../fixtures/helpers';
import type { ResumeEntryDTO, ResumeSectionKey, UpdatedResumeDTO } from '@/lib/types';
import { Client, dumpDatabase, expectError, resetTestState, routes } from './helpers';

afterEach(resetTestState);

type Kind = 'pdf' | 'docx';
const KINDS: Kind[] = ['pdf', 'docx'];

type Expected = [ResumeSectionKey, string];

async function build(text: string, kind: Kind): Promise<Buffer> {
  return kind === 'pdf' ? makeTextPdf(text) : makeTextDocx(text);
}

async function ingest(lines: string[], kind: Kind): Promise<{ client: Client; entries: ResumeEntryDTO[]; buffer: Buffer }> {
  const client = new Client();
  await client.start();
  const buffer = await build(lines.join('\n'), kind);
  const res = await client.upload<{ entries: ResumeEntryDTO[] }>('resume', `resume.${kind}`, buffer);
  expect(res.status, res.text).toBe(200);
  return { client, entries: res.body.entries, buffer };
}

const pairs = (entries: ResumeEntryDTO[]): Expected[] => entries.map((e) => [e.section, e.text]);

function expectEntries(entries: ResumeEntryDTO[], expected: Expected[]) {
  const actual = pairs(entries);
  for (const item of expected) expect(actual, `missing ${item[0]} "${item[1]}"`).toContainEqual(item);
}

function expectAbsent(entries: ResumeEntryDTO[], fragments: string[]) {
  const all = entries.map((e) => e.text).join('\n');
  for (const f of fragments) expect(all, `"${f}" must not be stored`).not.toContain(f);
}

/* ------------------------------------------------------------------ */
/* Resumes                                                             */
/* ------------------------------------------------------------------ */

describe.each(KINDS)('resume layouts as %s', (kind) => {
  it('R1 classic title-case headings with dash bullets keep every line in the right section', async () => {
    const { entries } = await ingest(
      [
        'Jordan Lee',
        'jordan.lee@example.com | 408-555-0134 | github.com/jlee',
        'Education',
        'San Jose State University, B.S. Computer Engineering',
        'Skills',
        'Python, Java, SQL',
        'Projects',
        '- Weather Station - Built an Arduino weather logger.',
        'Experience',
        '- Software Intern, Acme Devices',
        '- Automated weekly reports with Python.',
        'Other',
        '- IEEE Member',
      ],
      kind,
    );
    expectEntries(entries, [
      ['HEADER', 'Jordan Lee'],
      ['HEADER', 'jordan.lee@example.com | 408-555-0134 | github.com/jlee'],
      ['EDUCATION', 'San Jose State University, B.S. Computer Engineering'],
      ['SKILLS', 'Python'],
      ['SKILLS', 'Java'],
      ['SKILLS', 'SQL'],
      ['PROJECTS', 'Weather Station - Built an Arduino weather logger.'],
      ['EXPERIENCE', 'Software Intern, Acme Devices'],
      ['EXPERIENCE', 'Automated weekly reports with Python.'],
      ['OTHER', 'IEEE Member'],
    ]);
    expect(entries).toHaveLength(10);
  });

  it('R2 ALL-CAPS headings with round bullets', async () => {
    const { entries } = await ingest(
      [
        'PRIYA SHARMA',
        'priya@example.com',
        'EDUCATION',
        '• B.S. Electrical Engineering, 2026',
        'WORK EXPERIENCE',
        '• Hardware Intern, Volt Labs',
        'TECHNICAL SKILLS',
        '• Verilog',
        '• MATLAB',
        'PROJECTS',
        '• FPGA Synth - Wrote a Verilog sound synthesizer.',
      ],
      kind,
    );
    expectEntries(entries, [
      ['HEADER', 'PRIYA SHARMA'],
      ['HEADER', 'priya@example.com'],
      ['EDUCATION', 'B.S. Electrical Engineering, 2026'],
      ['EXPERIENCE', 'Hardware Intern, Volt Labs'],
      ['SKILLS', 'Verilog'],
      ['SKILLS', 'MATLAB'],
      ['PROJECTS', 'FPGA Synth - Wrote a Verilog sound synthesizer.'],
    ]);
  });

  it('R3 skills as comma lists, labelled lines, semicolons and bullets become one entry per skill', async () => {
    const { entries } = await ingest(
      [
        'Chris Wu',
        'Skills',
        'Languages: Python, C/C++, Java',
        'Frameworks & Tools: React, Node.js, Git',
        'Linux; Docker; Kubernetes',
        '* TypeScript',
        'Experience',
        'Teaching Assistant, Intro to Programming',
      ],
      kind,
    );
    const skills = entries.filter((e) => e.section === 'SKILLS').map((e) => e.text);
    expect(skills).toEqual(['Python', 'C/C++', 'Java', 'React', 'Node.js', 'Git', 'Linux', 'Docker', 'Kubernetes', 'TypeScript']);
    expectEntries(entries, [['EXPERIENCE', 'Teaching Assistant, Intro to Programming']]);
  });

  it('R4 dates and locations on the same line as the entry are kept whole', async () => {
    const { entries } = await ingest(
      [
        'Dana Kim',
        'Education',
        'University of Washington, Seattle, WA    Sep 2022 - Jun 2026',
        'Experience',
        'Data Analyst Intern, Contoso, Redmond, WA  Jun 2025 - Sep 2025',
        'Research Assistant, UW Robotics Lab, 01/2024 - 05/2024',
      ],
      kind,
    );
    expectEntries(entries, [
      ['EDUCATION', 'University of Washington, Seattle, WA Sep 2022 - Jun 2026'],
      ['EXPERIENCE', 'Data Analyst Intern, Contoso, Redmond, WA Jun 2025 - Sep 2025'],
      ['EXPERIENCE', 'Research Assistant, UW Robotics Lab, 01/2024 - 05/2024'],
    ]);
  });

  it('R5 the contact block keeps email, phone and links but drops a street address separated by pipes', async () => {
    const { entries } = await ingest(
      [
        'Morgan Diaz',
        'morgan.diaz@example.com | (650) 555-0101 | 100 Example Street | linkedin.com/in/mdiaz',
        'Education',
        'B.A. Mathematics',
      ],
      kind,
    );
    const header = entries.filter((e) => e.section === 'HEADER').map((e) => e.text);
    expect(header[0]).toBe('Morgan Diaz');
    expect(header.join(' ')).toContain('morgan.diaz@example.com');
    expect(header.join(' ')).toContain('(650) 555-0101');
    expect(header.join(' ')).toContain('linkedin.com/in/mdiaz');
    expectAbsent(entries, ['100 Example Street']);
  });

  it('R6 a street address on its own line with city, state and ZIP is never stored', async () => {
    const { entries } = await ingest(
      ['Riley Park', '1200 N. First Avenue, Apt 5', 'San Jose, CA 95112', 'riley@example.com', 'Education', 'B.S. Biology'],
      kind,
    );
    expectAbsent(entries, ['1200 N. First', 'First Avenue', '95112']);
    expectEntries(entries, [
      ['HEADER', 'Riley Park'],
      ['HEADER', 'riley@example.com'],
    ]);
    expect(await dumpDatabase()).not.toContain('First Avenue');
  });

  it('R7 a student ID and birth date in the header are removed, the name stays', async () => {
    const { entries } = await ingest(
      ['Taylor Brooks', 'Student ID: 012345678', 'Date of Birth: 03/04/2004', 'taylor@example.com', 'Education', 'B.S. Physics'],
      kind,
    );
    expectAbsent(entries, ['012345678', '03/04/2004', 'Student ID', 'Date of Birth']);
    expectEntries(entries, [
      ['HEADER', 'Taylor Brooks'],
      ['HEADER', 'taylor@example.com'],
      ['EDUCATION', 'B.S. Physics'],
    ]);
    const db = await dumpDatabase();
    expect(db).not.toContain('012345678');
    expect(db).not.toContain('03/04/2004');
  });

  it('R8 Summary, Objective, Leadership, Certifications and Awards headings go to Other', async () => {
    const { entries } = await ingest(
      [
        'Sam Rivera',
        'Summary',
        'Junior developer who likes embedded systems.',
        'Objective',
        'Seeking a firmware internship for summer 2026.',
        'Education',
        'B.S. Computer Science',
        'Leadership',
        'President, IEEE Student Branch',
        'Certifications',
        'AWS Certified Cloud Practitioner (2024)',
        'Awards',
        "Dean's List, Fall 2024",
      ],
      kind,
    );
    expectEntries(entries, [
      ['OTHER', 'Junior developer who likes embedded systems.'],
      ['OTHER', 'Seeking a firmware internship for summer 2026.'],
      ['EDUCATION', 'B.S. Computer Science'],
      ['OTHER', 'President, IEEE Student Branch'],
      ['OTHER', 'AWS Certified Cloud Practitioner (2024)'],
      ['OTHER', "Dean's List, Fall 2024"],
    ]);
    expectAbsent(entries, ['Summary', 'Objective', 'Leadership', 'Certifications', 'Awards']);
  });

  it('R9 non-ASCII names and accented words survive extraction unchanged', async () => {
    const { entries } = await ingest(
      ["María José Núñez-O'Brien", 'maria@example.com', 'Education', 'Universität Zürich, Exchange Semester', 'Skills', 'Français, Español'],
      kind,
    );
    expectEntries(entries, [
      ['HEADER', "María José Núñez-O'Brien"],
      ['EDUCATION', 'Universität Zürich, Exchange Semester'],
      ['SKILLS', 'Français'],
      ['SKILLS', 'Español'],
    ]);
  });

  it('R10 non-breaking spaces become plain spaces and do not split or hide entries', async () => {
    const { entries } = await ingest(
      ['Ana Lima', 'Skills', 'Python, Rust', 'Experience', 'Intern, Globex Corp'],
      kind,
    );
    expectEntries(entries, [
      ['HEADER', 'Ana Lima'],
      ['SKILLS', 'Python'],
      ['SKILLS', 'Rust'],
      ['EXPERIENCE', 'Intern, Globex Corp'],
    ]);
  });

  it('R11 multi-line entries keep every continuation line, in order, in the same section', async () => {
    const lines = [
      'Lee Wong',
      'Experience',
      'Embedded Software Intern',
      'Acme Devices, Santa Clara',
      'Jun 2025 - Aug 2025',
      'Wrote I2C drivers in C for a temperature sensor board.',
      'Reviewed pull requests with the firmware team.',
      'Projects',
      'Line Follower Robot',
      'Built a PID-controlled robot for a club competition.',
    ];
    const { entries } = await ingest(lines, kind);
    const body = entries.filter((e) => e.section !== 'HEADER').map((e) => e.text);
    expect(body).toEqual(lines.filter((l) => l !== 'Lee Wong' && l !== 'Experience' && l !== 'Projects'));
    expect(entries.filter((e) => e.section === 'EXPERIENCE')).toHaveLength(5);
    expect(entries.filter((e) => e.section === 'PROJECTS')).toHaveLength(2);
  });

  it('R12 one-word title-case lines are kept as entries', async () => {
    const { entries } = await ingest(['Kai', 'Skills', 'Python', 'Rust', 'Go', 'Other', 'Chess'], kind);
    expectEntries(entries, [
      ['HEADER', 'Kai'],
      ['SKILLS', 'Python'],
      ['SKILLS', 'Rust'],
      ['SKILLS', 'Go'],
      ['OTHER', 'Chess'],
    ]);
  });

  // DEFECT: short ALL-CAPS lines (acronyms such as SQL, AWS, HTML, or a company such as IBM) are taken as
  // "unknown headings": the line is dropped and every following entry is moved to Other.
  it('R13 one-word ALL-CAPS skills and company names are kept and stay in their section', async () => {
    const { entries } = await ingest(
      ['Sam Park', 'Skills', 'SQL', 'AWS', 'HTML', 'Python', 'Experience', 'IBM', 'Software Intern, Jun 2024 - Aug 2024'],
      kind,
    );
    expectEntries(entries, [
      ['SKILLS', 'SQL'],
      ['SKILLS', 'AWS'],
      ['SKILLS', 'HTML'],
      ['SKILLS', 'Python'],
      ['EXPERIENCE', 'IBM'],
      ['EXPERIENCE', 'Software Intern, Jun 2024 - Aug 2024'],
    ]);
  });

  // DEFECT: "Projects & Research" is not recognised as a heading. It becomes a Skills entry and the
  // project lines that follow are cut at every comma into fake skills.
  it('R14 a "Projects & Research" heading starts the Projects section', async () => {
    const { entries } = await ingest(
      [
        'Avery Cole',
        'Skills',
        'Python, C',
        'Projects & Research',
        'Smart Garden - Built an ESP32 soil sensor, logged data to SQLite.',
        'Work Experience',
        'Firmware Intern, Acme Devices',
      ],
      kind,
    );
    expectAbsent(entries, ['Projects & Research']);
    expectEntries(entries, [
      ['PROJECTS', 'Smart Garden - Built an ESP32 soil sensor, logged data to SQLite.'],
      ['EXPERIENCE', 'Firmware Intern, Acme Devices'],
    ]);
  });

  // DEFECT: a street address separated from the contact line by a middle dot is not filtered and is stored
  // in the HEADER section (and reproduced on the updated resume).
  it('R15 a street address after a middle-dot separator is not stored', async () => {
    const { entries } = await ingest(
      ['Jamie Fox', 'jamie@example.com · (408) 555-0199 · 42 Main Street', 'Education', 'B.S. Computer Science'],
      kind,
    );
    expect(entries.filter((e) => e.section === 'HEADER').map((e) => e.text).join(' ')).toContain('jamie@example.com');
    expectAbsent(entries, ['42 Main Street']);
    expect(await dumpDatabase()).not.toContain('42 Main Street');
  });

  // Lines longer than 500 characters are split into several entries so no text is lost (was a defect:
  // the end of the line used to be cut silently).
  it('R16 a very long line is kept whole (or the student is told it was cut)', async () => {
    const long =
      'Built a full-stack course planner used by student advisors to map four-year degree paths, ' +
      'with a React front end, a Node.js and Express API, a PostgreSQL database with row-level security, ' +
      'nightly imports of the public course catalogue, prerequisite checking implemented as a graph search, ' +
      'conflict detection for lab sections, an accessible keyboard-first schedule grid, export to calendar files, ' +
      'automated tests in Jest and Playwright, continuous deployment through GitHub Actions, and a short ' +
      'onboarding guide for new advisors ending here: FINAL-WORD';
    expect(long.length).toBeGreaterThan(500);
    // A PDF line this long would run off the page (the extractor never sees the end), so a real PDF wraps it
    // into visual lines; a DOCX keeps it as one 560-character paragraph, which is split into several entries.
    const lines = kind === 'pdf' ? (long.match(/.{1,90}(\s|$)/g) ?? []).map((l) => l.trim()) : [long];
    const { entries } = await ingest(['Robin Hart', 'Projects', ...lines], kind);
    expect(entries.map((e) => e.text).join(' ')).toContain('FINAL-WORD');
    expect(entries.map((e) => e.text).join(' ')).toBe(['Robin Hart', long].join(' '));
    for (const entry of entries) expect(entry.text.length).toBeLessThanOrEqual(500);

  });
});

describe('DOCX-only characters', () => {
  it('R17 tabs between a role and its dates become a single space', async () => {
    const { entries } = await ingest(['Noor Haddad', 'Experience', 'Lab Assistant\tSpring 2025', 'Education', 'B.S.\tChemistry'], 'docx');
    expectEntries(entries, [
      ['EXPERIENCE', 'Lab Assistant Spring 2025'],
      ['EDUCATION', 'B.S. Chemistry'],
    ]);
  });

  it('R18 bullets of every glyph are stripped and each bullet is its own entry', async () => {
    const { entries } = await ingest(
      [
        'Wei Zhang',
        'Experience',
        '● Built CI pipelines',
        '◦ Wrote unit tests',
        '▪ Mentored two interns',
        '■ Fixed flaky builds',
        '– Led stand-ups',
        '— Wrote docs',
        '· Ran demos',
        'Tutored calculus • Graded labs',
      ],
      'docx',
    );
    expect(entries.filter((e) => e.section === 'EXPERIENCE').map((e) => e.text)).toEqual([
      'Built CI pipelines',
      'Wrote unit tests',
      'Mentored two interns',
      'Fixed flaky builds',
      'Led stand-ups',
      'Wrote docs',
      'Ran demos',
      'Tutored calculus',
      'Graded labs',
    ]);
  });

  it('R19 a CJK name in the header is kept exactly', async () => {
    const { entries } = await ingest(['李明 (Ming Li)', 'ming@example.com', 'Education', '清华大学 Tsinghua University'], 'docx');
    expectEntries(entries, [
      ['HEADER', '李明 (Ming Li)'],
      ['EDUCATION', '清华大学 Tsinghua University'],
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Edits, adds, deletes and the updated resume (FR-4, FR-37)           */
/* ------------------------------------------------------------------ */

const RICH_RESUME = [
  'Jordan Lee',
  'jordan.lee@example.com | 408-555-0134 | github.com/jlee',
  'Education',
  'San Jose State University, B.S. Computer Engineering, May 2026',
  'Technical Skills',
  'Languages: Python, Java',
  'Projects',
  '• Weather Dashboard - Built a Python dashboard.',
  'Work Experience',
  'Test Intern, Acme Devices, Jun 2025 - Aug 2025',
  '- Automated reports.',
  'Awards',
  "Dean's List, 2024",
];

type ResumeRes = { updatedResume: UpdatedResumeDTO };

async function setupRich(kind: Kind) {
  const { client, entries, buffer } = await ingest(RICH_RESUME, kind);
  const transcript = await client.uploadFixture('transcript', 'transcript_A.pdf');
  expect(transcript.status, transcript.text).toBe(200);
  const job = await client.uploadFixture('job', 'job_A.txt');
  expect(job.status, job.text).toBe(200);
  return { client, entries, buffer };
}

async function acceptOneAndCreate(client: Client): Promise<UpdatedResumeDTO> {
  const analysis = await client.runAnalysis();
  expect(analysis.status).toBe('COMPLETED');
  expect(analysis.recommendations.length).toBeGreaterThan(0);
  const accepted = await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
  expect(accepted.status, accepted.text).toBe(200);
  const created = await client.call<ResumeRes>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
  expect(created.status, created.text).toBe(201);
  return created.body.updatedResume;
}

function originalItems(resume: UpdatedResumeDTO): Expected[] {
  return resume.content.sections.flatMap((s) => s.items.filter((i) => !i.added).map((i): Expected => [s.key, i.text]));
}

describe.each(KINDS)('updated resume from a %s resume', (kind) => {
  it('U1 reproduces every original entry unchanged, in order, with the header on top', async () => {
    const { client, entries } = await setupRich(kind);
    const resume = await acceptOneAndCreate(client);
    expect(resume.content.header).toEqual(entries.filter((e) => e.section === 'HEADER').map((e) => e.text));
    expect(resume.content.header).toEqual(['Jordan Lee', 'jordan.lee@example.com | 408-555-0134 | github.com/jlee']);
    const expected = entries.filter((e) => e.section !== 'HEADER').map((e): Expected => [e.section, e.text]);
    const kept = originalItems(resume);
    for (const item of expected) expect(kept).toContainEqual(item);
    // Within each section, original entries keep their order.
    for (const key of ['EDUCATION', 'SKILLS', 'PROJECTS', 'EXPERIENCE', 'OTHER'] as const) {
      expect(kept.filter(([k]) => k === key).map(([, t]) => t)).toEqual(expected.filter(([k]) => k === key).map(([, t]) => t));
    }
    expect(resume.content.sections.flatMap((s) => s.items).filter((i) => i.added)).toHaveLength(1);
  });

  it('U2 edits, adds and deletes before the analysis are what the updated resume shows', async () => {
    const { client, entries, buffer } = await setupRich(kind);
    const java = entries.find((e) => e.text === 'Java');
    const reports = entries.find((e) => e.text === 'Automated reports.');
    expect(java && reports).toBeTruthy();

    const edited = await client.call<{ entry: ResumeEntryDTO }>(routes.entry.PATCH, `/api/resume-entries/${java!.id}`, {
      method: 'PATCH',
      id: java!.id,
      json: { text: 'Java 17' },
    });
    expect(edited.status, edited.text).toBe(200);
    expect(edited.body.entry.text).toBe('Java 17');

    const moved = await client.call<{ entry: ResumeEntryDTO }>(routes.entry.PATCH, `/api/resume-entries/${reports!.id}`, {
      method: 'PATCH',
      id: reports!.id,
      json: { section: 'OTHER' },
    });
    expect(moved.status, moved.text).toBe(200);
    expect(moved.body.entry.section).toBe('OTHER');

    const added = await client.call<{ entry: ResumeEntryDTO }>(routes.entries.POST, '/api/resume-entries', {
      method: 'POST',
      json: { section: 'EXPERIENCE', text: 'Peer Tutor, Café Ñandú Learning Center' },
    });
    expect(added.status, added.text).toBe(201);

    const dean = entries.find((e) => e.text === "Dean's List, 2024")!;
    const deleted = await client.call(routes.entry.DELETE, `/api/resume-entries/${dean.id}`, { method: 'DELETE', id: dean.id });
    expect([200, 204]).toContain(deleted.status);

    const resume = await acceptOneAndCreate(client);
    const kept = originalItems(resume);
    expect(kept).toContainEqual(['SKILLS', 'Java 17']);
    expect(kept).toContainEqual(['OTHER', 'Automated reports.']);
    expect(kept).toContainEqual(['EXPERIENCE', 'Peer Tutor, Café Ñandú Learning Center']);
    expect(kept.map(([, t]) => t)).not.toContain("Dean's List, 2024");
    expect(kept.map(([, t]) => t)).not.toContain('Java');
    // The uploaded original file is unchanged by edits.
    const original = await client.call<Buffer>(routes.resumeOriginal.GET, '/api/documents/resume/original');
    expect(original.status).toBe(200);
    expect(Buffer.compare(original.body, buffer)).toBe(0);
  });

  it('U3 every original line appears in both downloads', async () => {
    const { client, entries } = await setupRich(kind);
    await acceptOneAndCreate(client);
    const docx = await client.call<Buffer>(routes.docx.GET, '/api/updated-resume/docx');
    const pdf = await client.call<Buffer>(routes.pdf.GET, '/api/updated-resume/pdf');
    expect(docx.status).toBe(200);
    expect(pdf.status).toBe(200);
    const mammoth = (await import('mammoth')).default;
    const { extractText } = await import('unpdf');
    const collapse = (s: string) => s.replace(/\s+/g, ' ');
    const docxText = collapse((await mammoth.extractRawText({ buffer: docx.body })).value);
    const pdfText = collapse((await extractText(new Uint8Array(pdf.body), { mergePages: true })).text);
    for (const e of entries) {
      expect(docxText, `DOCX lacks "${e.text}"`).toContain(e.text);
      expect(pdfText, `PDF lacks "${e.text}"`).toContain(e.text);
    }
  });
});

describe('editing validation', () => {
  it('E1 an entry edited to blank or over 500 characters is refused and the entry is unchanged', async () => {
    const { client, entries } = await ingest(['Kai', 'Skills', 'Python'], 'pdf');
    const python = entries.find((e) => e.text === 'Python')!;
    const blank = await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, {
      method: 'PATCH',
      id: python.id,
      json: { text: '   ' },
    });
    expectError(blank, 400, 'VALIDATION');
    const long = await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, {
      method: 'PATCH',
      id: python.id,
      json: { text: 'x'.repeat(501) },
    });
    expectError(long, 400, 'VALIDATION');
    const list = await client.call<{ resumeEntries: ResumeEntryDTO[] }>(routes.extracted.GET, '/api/extracted');
    expect(list.body.resumeEntries.find((e) => e.id === python.id)?.text).toBe('Python');
  });

  it('E2 an entry from another session cannot be edited or deleted', async () => {
    const a = await ingest(['Kai', 'Skills', 'Python'], 'pdf');
    const b = await ingest(['Lee', 'Skills', 'Rust'], 'pdf');
    const target = a.entries.find((e) => e.text === 'Python')!;
    const patch = await b.client.call(routes.entry.PATCH, `/api/resume-entries/${target.id}`, {
      method: 'PATCH',
      id: target.id,
      json: { text: 'Hacked' },
    });
    expect(patch.status).toBe(404);
    const del = await b.client.call(routes.entry.DELETE, `/api/resume-entries/${target.id}`, { method: 'DELETE', id: target.id });
    expect(del.status).toBe(404);
  });
});
