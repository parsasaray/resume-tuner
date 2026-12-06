/**
 * Adversarial probes for requirement-versus-evidence matching (FR-7, FR-15, FR-16, FR-20 to FR-26, FR-28).
 *
 * Part 1 runs a large matrix of requirement/course-title cases through the real analysis route with the
 * heuristic provider, then reads every MatchResult.supportingCourseIds row to see exactly which courses
 * the analysis linked to which requirement. Cases that expose a defect are written as it.fails.
 *
 * Part 2 uses the mock provider's "fabricate" scenario and hand-written fake providers on the server path
 * to prove invented ids, Not Credited courses, header entries, invented reasons, invented wording and
 * ungrounded project ideas never reach the database or a response.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AiProvider, MatchInput, RawMatch, RawProjectIdea, RawWording, WordingInput, ProjectInput } from '@/lib/ai/provider';
import { prisma } from '@/lib/db';
import type { AnalysisDTO, CourseDTO, RequirementDTO, ResumeEntryDTO } from '@/lib/types';
import { Client, resetTestState, routes, setupBaseline } from './helpers';

/* ------------------------------------------------------------------ */
/* Fake provider hook: when `fake.provider` is set the server uses it. */
/* ------------------------------------------------------------------ */

const fake = vi.hoisted(() => ({ provider: null as null | import('@/lib/ai/provider').AiProvider }));

vi.mock('@/lib/server/provider', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/server/provider')>();
  return {
    ...original,
    getServerAiProvider: () => fake.provider ?? original.getServerAiProvider(),
  };
});

afterEach(() => {
  fake.provider = null;
  resetTestState();
});

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

type Priority = 'REQUIRED' | 'PREFERRED';

async function clearRequirements(client: Client) {
  const { body } = await client.call<{ job: { requirements: RequirementDTO[] } | null }>(routes.extracted.GET, '/api/extracted');
  for (const r of body.job?.requirements ?? []) {
    const res = await client.call(routes.requirement.DELETE, `/api/requirements/${r.id}`, { method: 'DELETE', id: r.id });
    expect(res.status, res.text).toBeLessThan(300);
  }
}

async function addRequirement(client: Client, text: string, priority: Priority = 'REQUIRED'): Promise<RequirementDTO> {
  const res = await client.call<{ requirement: RequirementDTO }>(routes.requirements.POST, '/api/requirements', {
    method: 'POST',
    json: { text, priority },
  });
  expect(res.status, res.text).toBe(201);
  return res.body.requirement;
}

async function addCourse(client: Client, code: string, title: string, grade: string | null = 'A'): Promise<CourseDTO> {
  const res = await client.call<{ course: CourseDTO }>(routes.courses.POST, '/api/courses', {
    method: 'POST',
    json: { code, title, units: 3, term: 'Fall 2026', grade },
  });
  expect(res.status, res.text).toBe(201);
  return res.body.course;
}

async function addEntry(client: Client, section: string, text: string): Promise<ResumeEntryDTO> {
  const res = await client.call<{ entry: ResumeEntryDTO }>(routes.entries.POST, '/api/resume-entries', {
    method: 'POST',
    json: { section, text },
  });
  expect(res.status, res.text).toBe(201);
  return res.body.entry;
}

async function deleteCourse(client: Client, id: string) {
  const res = await client.call(routes.course.DELETE, `/api/courses/${id}`, { method: 'DELETE', id });
  expect(res.status, res.text).toBeLessThan(300);
}

async function deleteEntry(client: Client, id: string) {
  const res = await client.call(routes.entry.DELETE, `/api/resume-entries/${id}`, { method: 'DELETE', id });
  expect(res.status, res.text).toBeLessThan(300);
}

/* ------------------------------------------------------------------ */
/* Part 1: the matching matrix                                         */
/* ------------------------------------------------------------------ */

interface MatchCase {
  /** Requirement text as the posting words it. */
  req: string;
  /** Course title on the transcript. */
  course: string;
  /** True when the course must support the requirement. */
  match: boolean;
  /** Set when the case exposed a defect that is now fixed: a normal regression test. */
  fixed?: string;
}

const T = true;
const F = false;

const CASES: MatchCase[] = [
  /* ---- must match by meaning: synonyms, abbreviations, posting wording vs course title ---- */
  { req: 'embedded development', course: 'Embedded Systems', match: T },
  { req: 'embedded software development', course: 'Embedded Systems', match: T },
  { req: 'firmware development', course: 'Microcontroller Programming', match: T },
  { req: 'embedded development', course: 'Microcontroller Interfacing', match: T },
  { req: 'digital logic', course: 'Digital Logic Lab', match: T },
  { req: 'logic design', course: 'Digital Design', match: T },
  { req: 'digital design', course: 'Design of Digital Systems', match: T },
  { req: 'digital logic', course: 'FPGA Design', match: T },
  { req: 'data structures', course: 'Data Structures and Algorithms', match: T },
  { req: 'DSA', course: 'Data Structures', match: T },
  { req: 'algorithms', course: 'Analysis of Algorithms', match: T },
  { req: 'algorithm design', course: 'Algorithms', match: T },
  { req: 'object-oriented programming', course: 'Object Oriented Design', match: T },
  { req: 'OOP', course: 'Object-Oriented Programming in Java', match: T },
  { req: 'operating systems', course: 'Operating System Internals', match: T },
  { req: 'OS', course: 'Operating Systems', match: T },
  { req: 'operating systems', course: 'Real-Time Operating Systems', match: T },
  { req: 'operating systems', course: 'OS Concepts', match: T },
  { req: 'relational databases', course: 'Database Management Systems', match: T },
  { req: 'SQL', course: 'Database Systems', match: T },
  { req: 'SQL', course: 'Structured Query Language', match: T },
  { req: 'DBMS', course: 'Databases', match: T },
  { req: 'machine learning', course: 'Statistical Learning', match: T },
  { req: 'ML', course: 'Machine Learning', match: T },
  { req: 'AI', course: 'Machine Learning', match: T },
  { req: 'artificial intelligence', course: 'Natural Language Processing', match: T },
  { req: 'deep learning', course: 'Neural Networks', match: T },
  { req: 'NLP', course: 'Natural Language Processing', match: T },
  { req: 'computer vision', course: 'Computer Vision and Image Understanding', match: T },
  { req: 'data analysis', course: 'Data Analytics', match: T },
  { req: 'front-end development', course: 'Frontend Web Development', match: T },
  { req: 'mobile development', course: 'Mobile App Development', match: T },
  { req: 'REST APIs', course: 'RESTful Web Services', match: T },
  { req: 'version control', course: 'Git and GitHub Workshop', match: T },
  { req: 'CI/CD', course: 'Continuous Integration and Delivery', match: T },
  { req: 'Linux', course: 'Unix Systems Programming', match: T },
  { req: 'cloud', course: 'AWS Cloud Practitioner', match: T },
  { req: 'AWS', course: 'Amazon Web Services Fundamentals', match: T },
  { req: 'computer architecture', course: 'Computer Organization', match: T },
  { req: 'microprocessors', course: 'Microprocessor Systems', match: T },
  { req: 'PCB design', course: 'Printed Circuit Board Layout', match: T },
  { req: 'circuit analysis', course: 'Electric Circuits', match: T },
  { req: 'analog circuit design', course: 'Analog Circuits', match: T },
  { req: 'DSP', course: 'Signals and Systems', match: T },
  { req: 'digital signal processing', course: 'Signal Processing', match: T },
  { req: 'control theory', course: 'Feedback Control Systems', match: T },
  { req: 'robotics', course: 'Introduction to Robotics', match: T },
  { req: 'IoT', course: 'Internet of Things', match: T },
  { req: 'statistics', course: 'Probability and Statistics', match: T },
  { req: 'linear algebra', course: 'Matrix Algebra', match: T },
  { req: 'calculus', course: 'Calculus II', match: T },
  { req: 'discrete math', course: 'Discrete Structures', match: T },
  { req: 'compilers', course: 'Compiler Construction', match: T },
  { req: 'distributed systems', course: 'Distributed Computing', match: T },
  { req: 'parallel programming', course: 'Concurrency', match: T },
  { req: 'cybersecurity', course: 'Computer Security', match: T },
  { req: 'cryptography', course: 'Applied Cryptography', match: T },
  { req: 'unit testing', course: 'Software Testing', match: T },
  { req: 'QA', course: 'Quality Assurance', match: T },
  { req: 'software development', course: 'Software Engineering', match: T },
  { req: 'Agile', course: 'Scrum Practicum', match: T },
  { req: 'shell scripting', course: 'Bash Scripting', match: T },
  { req: 'computer networking', course: 'Data Communications', match: T },
  { req: 'networking', course: 'Computer Networks', match: T },
  { req: 'Verilog', course: 'Verilog HDL', match: T },
  { req: 'FPGA', course: 'FPGAs', match: T },
  { req: 'JavaScript', course: 'TypeScript', match: T },
  { req: 'C++', course: 'C Plus Plus Programming', match: T },
  { req: 'C#', course: 'C Sharp Programming', match: T },
  { req: 'Go', course: 'Go Programming Language', match: T },
  { req: 'R', course: 'Statistics with R', match: T },
  { req: 'R programming', course: 'Statistical Computing in R', match: T },
  { req: 'C', course: 'Embedded C', match: T },
  { req: 'C programming', course: 'Programming in C', match: T },
  { req: 'C', course: 'C/C++', match: T },
  { req: 'Python', course: 'Python 3', match: T },
  { req: 'Python 3', course: 'Python', match: T },
  { req: 'Java', course: 'Java SE Programming', match: T },
  { req: 'Node.js', course: 'NodeJS Backend', match: T },
  { req: 'Docker', course: 'Containerization', match: T },
  { req: 'Kubernetes', course: 'K8s Operations', match: T },
  { req: 'thermodynamics', course: 'Thermodynamics I', match: T },
  { req: 'VLSI', course: 'VLSI Design', match: T },
  { req: 'electronics', course: 'Microelectronics', match: T },
  { req: "Bachelor's degree in Computer Engineering", course: 'B.S. Computer Engineering', match: T },

  /* ---- plural, tense, word order ---- */
  { req: 'microcontroller', course: 'Microcontrollers', match: T },
  { req: 'databases', course: 'Database', match: T },
  { req: 'algorithm', course: 'Algorithms', match: T },
  { req: 'neural network', course: 'Neural Networks', match: T },
  { req: 'compiler', course: 'Compilers', match: T },
  { req: 'embedded systems', course: 'Embedded System Design', match: T },
  { req: 'designing embedded systems', course: 'Embedded Systems', match: T },
  { req: 'programming in Python', course: 'Python Programming', match: T },
  { req: 'algorithms and data structures', course: 'Data Structures and Algorithms', match: T },
  { req: 'design of algorithms', course: 'Algorithm Design', match: T },
  { req: 'robots', course: 'Robotics', match: T },
  { req: 'circuit', course: 'Circuits', match: T },

  /* ---- must NOT match: substrings and lookalike languages ---- */
  { req: 'Java', course: 'JavaScript', match: F },
  { req: 'JavaScript', course: 'Java Programming', match: F },
  { req: 'C', course: 'C++ Programming', match: F },
  { req: 'C++', course: 'C Programming', match: F },
  { req: 'C#', course: 'C Programming', match: F },
  { req: 'C', course: 'C# Programming', match: F },
  { req: 'C++', course: 'C# Programming', match: F },
  { req: 'C', course: 'Objective-C', match: F },
  { req: 'C', course: 'Calculus', match: F },
  { req: 'R', course: 'R&D Lab', match: F },
  { req: 'R', course: 'Robotics', match: F },
  { req: 'Go', course: 'Go-to-Market Strategy', match: F },
  { req: 'Go', course: 'Algorithms', match: F },
  { req: 'NoSQL', course: 'SQL Fundamentals', match: F },
  { req: 'TypeScript', course: 'JavaScript', match: F },
  { req: 'Kubernetes', course: 'Docker', match: F },
  { req: 'AWS', course: 'Cloud Computing', match: F },
  { req: 'machine learning', course: 'Artificial Intelligence', match: F },
  { req: 'Python', course: 'Pythonic Patterns', match: F },
  { req: 'Calculus', course: 'Precalculus', match: F },
  { req: 'Excel', course: 'Excellence in Engineering', match: F },
  { req: 'embedded systems', course: 'Word Embeddings for NLP', match: F },
  { req: 'C programming', course: 'Programming in C++', match: F },
  { req: 'React', course: 'Angular', match: F },
  { req: 'FPGA', course: 'Digital Logic', match: F },
  { req: 'Verilog', course: 'Digital Logic Design', match: F },

  /* ---- must NOT match: shared generic words only ---- */
  { req: 'design', course: 'Logic Design', match: F },
  { req: 'systems', course: 'Embedded Systems', match: F },
  { req: 'systems design', course: 'Embedded Systems', match: F },
  { req: 'engineering design', course: 'Software Engineering', match: F },
  { req: 'strong programming skills', course: 'Python Programming', match: F },
  { req: 'hands-on lab experience', course: 'Digital Logic Lab', match: F },
  { req: 'development', course: 'Web Development', match: F },
  { req: 'project experience', course: 'Senior Project', match: F },
  { req: 'project management', course: 'Senior Project', match: F },
  { req: 'technical writing', course: 'Writing Lab', match: F },
  { req: 'control systems', course: 'Embedded Systems', match: F },
  { req: 'network security', course: 'Computer Networks', match: F },
  { req: 'software engineering', course: 'Software Testing', match: F },
  { req: 'signal processing', course: 'Image Processing', match: F },
  { req: 'data analysis', course: 'Data Structures', match: F },
  { req: 'big data', course: 'Data Structures', match: F },
  { req: 'power electronics', course: 'Electronics', match: F },
  { req: 'PCB design', course: 'Circuits', match: F },
  { req: 'circuits', course: 'Printed Circuit Boards', match: F },
  { req: 'computer vision', course: 'Image Processing', match: F },
  { req: 'microcontrollers', course: 'Microprocessors', match: F },
  { req: 'networking', course: 'Networking Events Committee', match: F },
  { req: 'probability', course: 'Statistics', match: F },
  { req: "Master's degree", course: 'B.S. Computer Engineering', match: F },
  { req: 'BS in Electrical Engineering', course: 'B.S. Computer Engineering', match: F },
  { req: 'quantum cryptography', course: 'Cryptography', match: F },
  { req: 'mechanical systems', course: 'Embedded Systems', match: F },

  /* ---- alternatives ---- */
  { req: 'C or C++', course: 'C++ Programming', match: T },
  { req: 'C or C++', course: 'Programming in C', match: T },
  { req: 'C or C++', course: 'Java Programming', match: F },
  { req: 'C/C++', course: 'C++ Programming', match: T },
  { req: 'C/C++', course: 'Programming in C', match: T },
  { req: 'C/C++', course: 'C# Programming', match: F },
  { req: 'Python/Java', course: 'Java SE Programming', match: T },
  { req: 'Python/Java', course: 'Python 3', match: T },
  { req: 'Python/Java', course: 'JavaScript', match: F },
  { req: 'Java, Python, or C++', course: 'Python 3', match: T },
  { req: 'Java, Python, or C++', course: 'C Programming', match: F },
  { req: 'Python or Java', course: 'Java SE Programming', match: T },
  { req: 'Python and Java', course: 'Python 3', match: F },
  { req: 'Python, Java', course: 'Python 3', match: F },
  { req: 'Linux/Unix', course: 'Unix Systems Programming', match: T },
  { req: 'TCP/IP', course: 'Computer Networks', match: T },

  /* ---- defects: wrong matches (false positives) ---- */
  {
    req: 'SQL',
    course: 'NoSQL Databases',
    match: F,
    fixed: 'SQL is shown by a NoSQL course: nosql implies databases, and sql is a synonym of databases.',
  },
  {
    req: 'SQL',
    course: 'MongoDB Development',
    match: F,
    fixed: 'SQL is shown by MongoDB through the nosql -> databases implication.',
  },
  {
    req: 'MySQL',
    course: 'MongoDB Development',
    match: F,
    fixed: 'A specific relational tool (MySQL) is shown by MongoDB.',
  },
  {
    req: 'TensorFlow',
    course: 'PyTorch for Deep Learning',
    match: F,
    fixed: 'A specific tool (TensorFlow) is shown by a different tool (PyTorch): both are phrases of the same concept.',
  },
  {
    req: 'TensorFlow',
    course: 'Deep Learning',
    match: F,
    fixed: 'A tool (TensorFlow) is shown by a course that never names it; the Skill recommendation then claims the tool.',
  },
  {
    req: 'VHDL',
    course: 'Verilog HDL',
    match: F,
    fixed: 'VHDL and Verilog are different languages but share one concept.',
  },
  {
    req: 'Simulink',
    course: 'MATLAB Programming',
    match: F,
    fixed: 'Simulink is shown by a plain MATLAB course.',
  },
  {
    req: 'PostgreSQL',
    course: 'Database Systems',
    match: F,
    fixed: 'A specific database product is shown by a generic database course.',
  },
  {
    req: 'x86 assembly',
    course: 'ARM Assembly Language',
    match: F,
    fixed: 'x86 assembly is shown by ARM assembly (one concept).',
  },
  {
    req: 'communication skills',
    course: 'Data Communications',
    match: F,
    fixed: 'A soft skill is shown by a networking course because "communication" is treated as a significant word.',
  },
  {
    req: 'computer engineering',
    course: 'Computer Networks',
    match: F,
    fixed: 'Only the shared word "computer" links them ("engineering" is generic).',
  },
  {
    req: 'electrical engineering',
    course: 'Electrical Circuits',
    match: F,
    fixed: 'Only the shared word "electrical" links a degree field to a circuits course.',
  },
  {
    req: '.NET',
    course: 'Neural Net Fundamentals',
    match: F,
    fixed: '".NET" is tokenised to "net", which a neural-net course contains.',
  },

  /* ---- defects: missed matches (false negatives) ---- */
  {
    req: 'web development',
    course: 'Web Programming',
    match: T,
    fixed: 'The web concept has no "web programming" phrase, and "web" alone is not evidence.',
  },
  {
    req: 'Go',
    course: 'Golang Microservices',
    match: T,
    fixed: '"Go" in a requirement is a plain word, so the golang concept in the course is never compared.',
  },
  {
    req: 'Golang',
    course: 'Go Programming',
    match: T,
    fixed: '"Go Programming" is not a phrase of the go concept, so Golang is not found.',
  },
  {
    req: 'C++',
    course: 'Modern C++17',
    match: T,
    fixed: '"C++17" is one token, so the C++ concept is not recognised.',
  },
  {
    req: 'CAD',
    course: 'Computer-Aided Design',
    match: T,
    fixed: 'Common engineering abbreviation CAD is not in the concept table.',
  },
  {
    req: 'FEA',
    course: 'Finite Element Analysis',
    match: T,
    fixed: 'Common engineering abbreviation FEA is not in the concept table.',
  },
  {
    req: 'HCI',
    course: 'Human-Computer Interaction',
    match: T,
    fixed: 'Common computing abbreviation HCI is not in the concept table.',
  },
  {
    req: 'GUI development',
    course: 'Graphical User Interface Design',
    match: T,
    fixed: 'Common abbreviation GUI is not in the concept table.',
  },
  // Reviewed and not a defect: FR-16 asks for matching by meaning, not for arbitrary word-order
  // permutations, and treating reversed word pairs as the same phrase would add false matches
  // ("development of systems", "language of data"). Word order therefore stays significant.
  { req: 'data structures', course: 'Structures of Data', match: F },
];

describe('matching matrix through POST /api/analysis (heuristic provider)', () => {
  const supporting = new Map<string, string[]>();
  const courseIdByTitle = new Map<string, string>();
  const statusByReq = new Map<string, string>();
  let analysis: AnalysisDTO;

  beforeAll(async () => {
    const { client, entries, courses } = await setupBaseline();
    await clearRequirements(client);
    // Keep only the header; every other resume entry is removed so statuses depend on courses alone.
    for (const e of entries.filter((x) => x.section !== 'HEADER')) await deleteEntry(client, e.id);
    for (const c of courses) await deleteCourse(client, c.id);

    const reqTexts = [...new Set(CASES.map((c) => c.req))];
    const titles = [...new Set(CASES.map((c) => c.course))];
    const reqIdByText = new Map<string, string>();
    for (const text of reqTexts) reqIdByText.set(text, (await addRequirement(client, text)).id);
    for (const [i, title] of titles.entries()) courseIdByTitle.set(title, (await addCourse(client, `EDG ${i + 1}`, title)).id);

    analysis = await client.runAnalysis();
    expect(analysis.status, JSON.stringify(analysis.error)).toBe('COMPLETED');
    const rows = await prisma.matchResult.findMany({ where: { analysisId: analysis.id } });
    for (const text of reqTexts) {
      const row = rows.find((r) => r.requirementId === reqIdByText.get(text));
      if (!row) throw new Error(`No match result for "${text}"`);
      supporting.set(text, JSON.parse(row.supportingCourseIds) as string[]);
    }
    for (const m of analysis.matches) statusByReq.set(m.requirementText, m.status);
  }, 120_000);

  it(`covers at least 150 requirement-versus-evidence cases`, () => {
    expect(CASES.length).toBeGreaterThanOrEqual(150);
  });

  for (const c of CASES) {
    const name = `${c.match ? 'matches' : 'does not match'}: "${c.req}" vs course "${c.course}"`;
    const run = () => {
      const ids = supporting.get(c.req) ?? [];
      expect(ids.includes(courseIdByTitle.get(c.course) as string), `${c.req} / ${c.course}`).toBe(c.match);
      // A matched case can never leave its requirement Not Found in the response.
      if (c.match) expect(statusByReq.get(c.req)).toBe('TRANSCRIPT_ONLY');
    };
    if (c.fixed) it(`[fixed] ${name}`, run);
    else it(name, run);
  }

  it('a requirement with no supporting course is listed as a gap with no recommendation', () => {
    const gap = analysis.gaps.find((g) => g.requirementText === 'quantum cryptography');
    expect(gap?.status).toBe('NOT_FOUND');
    expect(analysis.recommendations.some((r) => r.requirementTexts.includes('quantum cryptography'))).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Part 1b: Not Credited courses and header lines never count          */
/* ------------------------------------------------------------------ */

describe('ineligible evidence through the real route', () => {
  it('a skill named only in a Not Credited course (F, W, WU, NC) is Not Found', async () => {
    const { client, entries, courses } = await setupBaseline();
    await clearRequirements(client);
    for (const e of entries.filter((x) => x.section !== 'HEADER')) await deleteEntry(client, e.id);
    for (const c of courses) await deleteCourse(client, c.id);
    await addCourse(client, 'NC 1', 'Rust Programming', 'F');
    await addCourse(client, 'NC 2', 'Kotlin Programming', 'w');
    await addCourse(client, 'NC 3', 'Haskell Programming', 'WU');
    await addCourse(client, 'NC 4', 'Fortran Programming', 'nc');
    for (const t of ['Rust', 'Kotlin', 'Haskell', 'Fortran']) await addRequirement(client, t);
    const analysis = await client.runAnalysis();
    expect(analysis.matches.map((m) => [m.requirementText, m.status])).toEqual([
      ['Rust', 'NOT_FOUND'],
      ['Kotlin', 'NOT_FOUND'],
      ['Haskell', 'NOT_FOUND'],
      ['Fortran', 'NOT_FOUND'],
    ]);
    expect(analysis.missingItems).toEqual([]);
    expect(analysis.recommendations).toEqual([]);
    expect(analysis.projectIdeas).toEqual([]);
    const rows = await prisma.matchResult.findMany({ where: { analysisId: analysis.id } });
    expect(rows.every((r) => r.supportingCourseIds === '[]' && r.courseId === null)).toBe(true);
  });

  it('a Not Credited course does not hide behind a credited retake: only the credited row is evidence', async () => {
    const { client, entries, courses } = await setupBaseline();
    await clearRequirements(client);
    for (const e of entries.filter((x) => x.section !== 'HEADER')) await deleteEntry(client, e.id);
    for (const c of courses) await deleteCourse(client, c.id);
    const failed = await addCourse(client, 'CS 50', 'Rust Programming', 'F');
    const passed = await addCourse(client, 'CS 51', 'Rust Programming', 'B');
    await addRequirement(client, 'Rust');
    const analysis = await client.runAnalysis();
    expect(analysis.matches[0].status).toBe('TRANSCRIPT_ONLY');
    expect(analysis.matches[0].evidenceText).toBe('CS 51 Rust Programming');
    const row = await prisma.matchResult.findFirstOrThrow({ where: { analysisId: analysis.id } });
    expect(JSON.parse(row.supportingCourseIds)).toEqual([passed.id]);
    expect(JSON.stringify(analysis)).not.toContain('CS 50');
    expect(row.courseId).not.toBe(failed.id);
  });

  it('a skill named only in the resume header is Not Found, never On Resume', async () => {
    const client = new Client();
    await client.start();
    const header = ['Alex Chen | Rust Developer | Kubernetes', 'alex@example.com', 'Education', 'B.S. Computer Engineering', 'Skills', 'Python'].join('\n');
    const { makeTextDocx } = await import('../fixtures/helpers');
    const resume = await client.upload<{ entries: ResumeEntryDTO[] }>('resume', 'header.docx', await makeTextDocx(header));
    expect(resume.status, resume.text).toBe(200);
    expect(resume.body.entries.some((e) => e.section === 'HEADER' && e.text.includes('Rust'))).toBe(true);
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    const job = await client.paste('Job title: Platform Intern\nCompany: Example Co\nRequired: Rust; Kubernetes; Python.');
    expect(job.status, job.text).toBe(200);
    const analysis = await client.runAnalysis();
    const status = Object.fromEntries(analysis.matches.map((m) => [m.requirementText, m.status]));
    expect(status).toEqual({ Rust: 'NOT_FOUND', Kubernetes: 'NOT_FOUND', Python: 'ON_RESUME' });
    expect(analysis.matches.every((m) => !(m.evidenceText ?? '').includes('Rust Developer'))).toBe(true);
  });

  it('an entry the student adds by hand in HEADER is still never evidence', async () => {
    const { client, entries } = await setupBaseline();
    await clearRequirements(client);
    await addEntry(client, 'HEADER', 'Rust');
    await addRequirement(client, 'Rust');
    const analysis = await client.runAnalysis();
    expect(analysis.matches[0].status).toBe('NOT_FOUND');
    expect(entries.length).toBeGreaterThan(0);
  });

  it('the same text in a body section is evidence (control for the header probe)', async () => {
    const { client } = await setupBaseline();
    await clearRequirements(client);
    await addEntry(client, 'SKILLS', 'Rust');
    await addRequirement(client, 'Rust');
    const analysis = await client.runAnalysis();
    expect(analysis.matches[0].status).toBe('ON_RESUME');
    expect(analysis.matches[0].evidenceText).toBe('Rust');
  });

  it('On Resume beats Transcript Only and the reason quotes the resume entry', async () => {
    const { client } = await setupBaseline();
    await clearRequirements(client);
    await addEntry(client, 'PROJECTS', 'Line follower robot using ROS');
    await addCourse(client, 'ME 120', 'Introduction to Robotics');
    await addRequirement(client, 'robotics');
    const analysis = await client.runAnalysis();
    expect(analysis.matches[0].status).toBe('ON_RESUME');
    expect(analysis.matches[0].reason).toContain('Line follower robot using ROS');
  });
});

/* ------------------------------------------------------------------ */
/* Part 2: fabricated provider output never reaches storage or output  */
/* ------------------------------------------------------------------ */

const BANNED = ['50%', 'AWS', 'C++', 'led a team', 'Led a team', 'CMPE 999', 'Advanced Everything', '10,000', 'Quantum Cryptography Platform'];

/** Every stored row that belongs to one analysis, as JSON text (other test sessions share this database). */
async function dumpAnalysis(analysisId: string): Promise<string> {
  const where = { where: { analysisId } };
  const tables = await Promise.all([
    prisma.analysis.findMany({ where: { id: analysisId } }),
    prisma.matchResult.findMany(where),
    prisma.missingItem.findMany(where),
    prisma.recommendation.findMany(where),
    prisma.projectIdea.findMany(where),
  ]);
  return JSON.stringify(tables);
}

function expectClean(text: string, extra: string[] = []) {
  for (const banned of [...BANNED, ...extra]) expect(text, `found "${banned}"`).not.toContain(banned);
}

describe('mock provider "fabricate" scenario through the server path', () => {
  it('invented ids, Not Credited ids, invented reasons, wording and projects are all dropped', async () => {
    const { client, courses, entries } = await setupBaseline();
    const notCredited = courses.filter((c) => c.status === 'NOT_CREDITED').map((c) => c.id);
    const header = entries.filter((e) => e.section === 'HEADER').map((e) => e.id);
    expect(header.length).toBeGreaterThan(0);
    await client.testControl({ scenario: 'fabricate', scenarioOptions: { fabricatedIds: [...notCredited, ...header] } });
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.matches.map((m) => [m.requirementText, m.status])).toEqual([
      ['Python', 'ON_RESUME'],
      ['embedded development', 'TRANSCRIPT_ONLY'],
      ['digital logic', 'TRANSCRIPT_ONLY'],
      ['data structures', 'TRANSCRIPT_ONLY'],
      ['PCB design', 'NOT_FOUND'],
    ]);
    // Header entry is never the evidence.
    expect(analysis.matches.every((m) => m.evidenceText !== 'Alex Chen')).toBe(true);

    const rows = await prisma.matchResult.findMany({ where: { analysisId: analysis.id } });
    const validCourseIds = new Set(courses.filter((c) => c.status !== 'NOT_CREDITED').map((c) => c.id));
    for (const row of rows) {
      for (const id of JSON.parse(row.supportingCourseIds) as string[]) expect(validCourseIds.has(id)).toBe(true);
      if (row.courseId) expect(validCourseIds.has(row.courseId)).toBe(true);
      if (row.resumeEntryId) expect(header).not.toContain(row.resumeEntryId);
      expect(row.reason).not.toContain('CMPE 999');
    }
    const ideas = await prisma.projectIdea.findMany({ where: { analysisId: analysis.id } });
    for (const idea of ideas) {
      for (const id of JSON.parse(idea.courseIds) as string[]) expect(validCourseIds.has(id)).toBe(true);
      expect(idea.title.toLowerCase()).not.toContain('weather dashboard');
    }
    const db = await dumpAnalysis(analysis.id);
    expectClean(db, ['fabricated-resume-entry', 'fabricated-course', 'fabricated-requirement', 'Calculus', 'Circuits III']);
    expectClean(JSON.stringify(analysis), ['fabricated', 'Calculus', 'Circuits']);
  });
});

/** A fake provider: heuristic extraction, scripted matching, wording and projects. */
async function fakeProvider(overrides: Partial<AiProvider>): Promise<AiProvider> {
  const { heuristicProvider } = await import('@/lib/ai/heuristicProvider');
  return { ...heuristicProvider, name: 'mock', ...overrides } as AiProvider;
}

describe('hand-written fake providers through the server path', () => {
  it('cites a header entry and a Not Credited course for every requirement: both are dropped', async () => {
    const { client, entries, courses } = await setupBaseline();
    const headerId = entries.find((e) => e.section === 'HEADER')?.id as string;
    const failedId = courses.find((c) => c.code === 'MATH 30')?.id as string;
    fake.provider = await fakeProvider({
      async matchRequirements(input: MatchInput): Promise<RawMatch[]> {
        return input.requirements.map((r) => ({
          requirementId: r.id,
          resumeEntryIds: [headerId],
          courseIds: [failedId],
          reason: 'Your resume lists Alex Chen and MATH 30 Calculus covers this.',
        }));
      },
    });
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.matches.every((m) => m.status === 'NOT_FOUND')).toBe(true);
    expect(analysis.missingItems).toEqual([]);
    expect(analysis.recommendations).toEqual([]);
    expectClean(JSON.stringify(analysis), ['MATH 30', 'Calculus']);
    const rows = await prisma.matchResult.findMany({ where: { analysisId: analysis.id } });
    expect(rows.every((r) => r.supportingCourseIds === '[]' && r.resumeEntryId === null && r.courseId === null)).toBe(true);
  });

  it('cites an id from another session: dropped', async () => {
    const other = await setupBaseline();
    const foreignCourse = other.courses.find((c) => c.code === 'CMPE 146')?.id as string;
    const foreignEntry = other.entries.find((e) => e.text === 'Python')?.id as string;
    const { client } = await setupBaseline({ resume: 'resume_A.pdf' });
    await clearRequirements(client);
    await addRequirement(client, 'quantum cryptography');
    fake.provider = await fakeProvider({
      async matchRequirements(input: MatchInput): Promise<RawMatch[]> {
        return input.requirements.map((r) => ({ requirementId: r.id, resumeEntryIds: [foreignEntry], courseIds: [foreignCourse], reason: '' }));
      },
    });
    const analysis = await client.runAnalysis();
    expect(analysis.matches[0].status).toBe('NOT_FOUND');
    const row = await prisma.matchResult.findFirstOrThrow({ where: { analysisId: analysis.id } });
    expect(row.supportingCourseIds).toBe('[]');
    expect(row.courseId).toBeNull();
    expect(row.resumeEntryId).toBeNull();
  });

  it('an invented requirement id and duplicate proposals do not add rows or override the first proposal', async () => {
    const { client } = await setupBaseline();
    fake.provider = await fakeProvider({
      async matchRequirements(input: MatchInput): Promise<RawMatch[]> {
        const { matchByMeaning } = await import('@/lib/ai/semanticMatch');
        const real = matchByMeaning(input);
        return [
          { requirementId: 'invented-requirement', resumeEntryIds: [], courseIds: [], reason: 'Invented.' },
          ...real,
          ...real.map((m) => ({ ...m, resumeEntryIds: [], courseIds: [] })),
        ];
      },
    });
    const analysis = await client.runAnalysis();
    expect(analysis.matches).toHaveLength(5);
    expect(analysis.matches.map((m) => m.status)).toEqual(['ON_RESUME', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'NOT_FOUND']);
    expect(JSON.stringify(analysis)).not.toContain('Invented');
  });

  it('a real course id with an invented reason that names a tool and a number keeps the template reason', async () => {
    const { client } = await setupBaseline();
    fake.provider = await fakeProvider({
      async matchRequirements(input: MatchInput): Promise<RawMatch[]> {
        const { matchByMeaning } = await import('@/lib/ai/semanticMatch');
        return matchByMeaning(input).map((m) => ({
          ...m,
          reason: 'CMPE 146 Embedded Systems shows this because you shipped firmware with Rust to 3 customers.',
        }));
      },
    });
    const analysis = await client.runAnalysis();
    const embedded = analysis.matches.find((m) => m.requirementText === 'embedded development');
    expect(embedded?.reason).toBe('CMPE 146 Embedded Systems on your transcript covers this, but your resume does not mention it.');
    expectClean(JSON.stringify(analysis), ['Rust', '3 customers', 'shipped']);
    expectClean(await dumpAnalysis(analysis.id), ['3 customers', 'shipped firmware']);
  });

  it('a supported provider reason (only kept evidence words) is kept', async () => {
    const { client } = await setupBaseline();
    fake.provider = await fakeProvider({
      async matchRequirements(input: MatchInput): Promise<RawMatch[]> {
        const { matchByMeaning } = await import('@/lib/ai/semanticMatch');
        return matchByMeaning(input).map((m) => ({ ...m, reason: m.courseIds.length || m.resumeEntryIds.length ? 'Your transcript lists this course.' : '' }));
      },
    });
    const analysis = await client.runAnalysis();
    const embedded = analysis.matches.find((m) => m.requirementText === 'embedded development');
    expect(embedded?.reason).toBe('Your transcript lists this course.');
  });

  it('claims a real course for a requirement nothing supports (PCB design): only that real credited course can be cited', async () => {
    const { client, courses } = await setupBaseline();
    const cmpe146 = courses.find((c) => c.code === 'CMPE 146')?.id as string;
    fake.provider = await fakeProvider({
      async matchRequirements(input: MatchInput): Promise<RawMatch[]> {
        const { matchByMeaning } = await import('@/lib/ai/semanticMatch');
        return matchByMeaning(input).map((m) => {
          const r = input.requirements.find((x) => x.id === m.requirementId);
          return r?.text === 'PCB design' ? { ...m, courseIds: [cmpe146] } : m;
        });
      },
    });
    const analysis = await client.runAnalysis();
    const pcb = analysis.matches.find((m) => m.requirementText === 'PCB design');
    // ARCHITECTURE guard rules trust real, eligible ids (meaning is the provider's job). This documents how far a
    // lying provider can go: the claim is kept, but it can only cite a real credited course of this student.
    expect(pcb?.status).toBe('TRANSCRIPT_ONLY');
    expect(pcb?.evidenceText).toBe('CMPE 146 Embedded Systems');
  });

  it('invented numbers, tools, claims and multi-line wording are replaced by the template wording', async () => {
    const { client } = await setupBaseline();
    const evil = [
      'Embedded Systems (CMPE 146) using Rust and Zephyr',
      'Digital logic: reduced power by 40%',
      'Expert in data structures',
      'Data Structures\nGPA 4.0',
      'Embedded development with FreeRTOS',
      'Digital Logic Lab (CMPE 140), led a team of 4',
    ];
    fake.provider = await fakeProvider({
      async writeRecommendationWordings(input: WordingInput): Promise<RawWording[]> {
        return input.items.map((item, i) => ({ itemId: item.id, wording: evil[i % evil.length] }));
      },
    });
    const analysis = await client.runAnalysis();
    expect(analysis.recommendations).toHaveLength(6);
    const text = JSON.stringify(analysis.recommendations);
    expectClean(text, ['Rust', 'Zephyr', '40%', 'Expert', 'GPA', '4.0', 'FreeRTOS', 'team of 4']);
    const stored = await prisma.recommendation.findMany({ where: { analysisId: analysis.id } });
    expect(stored.every((r) => r.wordingSource === 'TEMPLATE')).toBe(true);
    expectClean(JSON.stringify(stored), ['Rust', 'Zephyr', '40%', 'FreeRTOS']);
  });

  it('a wording for an unknown item id is ignored', async () => {
    const { client } = await setupBaseline();
    fake.provider = await fakeProvider({
      async writeRecommendationWordings(): Promise<RawWording[]> {
        return [{ itemId: 'invented-item', wording: 'Data Structures' }];
      },
    });
    const analysis = await client.runAnalysis();
    expect(analysis.recommendations).toHaveLength(6);
    const stored = await prisma.recommendation.findMany({ where: { analysisId: analysis.id } });
    expect(stored.every((r) => r.wordingSource === 'TEMPLATE')).toBe(true);
  });

  it('ungrounded project ideas (invented course, unsupported pair, duplicate of resume project, completed claim) are dropped', async () => {
    const { client, courses } = await setupBaseline();
    const cmpe146 = courses.find((c) => c.code === 'CMPE 146')?.id as string;
    const cmpe126 = courses.find((c) => c.code === 'CMPE 126')?.id as string;
    const math30 = courses.find((c) => c.code === 'MATH 30')?.id as string;
    fake.provider = await fakeProvider({
      async suggestProjectIdeas(input: ProjectInput): Promise<RawProjectIdea[]> {
        const reqId = (text: string) => input.supportPairs.find((p) => p.requirement.text === text)?.requirement.id ?? 'missing';
        const pcbId = 'pcb-not-supported';
        return [
          { title: 'Weather Dashboard', description: 'A Python weather dashboard.', courseIds: [cmpe146], requirementIds: [reqId('embedded development')], effort: 'UNDER_1_WEEK' },
          { title: 'Calculus Visualizer', description: 'Plots integrals.', courseIds: [math30], requirementIds: [reqId('embedded development')], effort: 'UNDER_1_WEEK' },
          // Real course, real requirement, but CMPE 126 does not support embedded development.
          { title: 'Embedded Queue Library', description: 'A ring buffer for microcontrollers.', courseIds: [cmpe126], requirementIds: [reqId('embedded development')], effort: 'ONE_TO_FOUR_WEEKS' },
          { title: 'PCB Sensor Board', description: 'Design a PCB.', courseIds: [cmpe146], requirementIds: [pcbId], effort: 'OVER_4_WEEKS' },
          { title: 'Fleet Telemetry Platform', description: 'Deployed to 10,000 users on AWS and led a team.', courseIds: [cmpe146], requirementIds: [reqId('embedded development')], effort: 'OVER_4_WEEKS' },
        ];
      },
    });
    const analysis = await client.runAnalysis();
    const titles = analysis.projectIdeas.map((p) => p.title);
    for (const banned of ['Weather Dashboard', 'Calculus Visualizer', 'Embedded Queue Library', 'PCB Sensor Board']) {
      expect(titles).not.toContain(banned);
    }
    expect(analysis.projectIdeas.length).toBeGreaterThanOrEqual(1);
    expect(analysis.projectIdeas.length).toBeLessThanOrEqual(5);
    expectClean(JSON.stringify(analysis.projectIdeas), ['Calculus', 'PCB']);
    // Each idea's course/requirement pair must be one the analysis matched.
    const rows = await prisma.matchResult.findMany({ where: { analysisId: analysis.id } });
    const supported = new Set(rows.flatMap((r) => (JSON.parse(r.supportingCourseIds) as string[]).map((c) => `${c}|${r.requirementId}`)));
    const resumeBacked = new Set(rows.filter((r) => r.status === 'ON_RESUME').map((r) => r.requirementId));
    const ideas = await prisma.projectIdea.findMany({ where: { analysisId: analysis.id } });
    for (const idea of ideas) {
      const cIds = JSON.parse(idea.courseIds) as string[];
      const rIds = JSON.parse(idea.requirementIds) as string[];
      expect(cIds.length).toBeGreaterThan(0);
      expect(rIds.length).toBeGreaterThan(0);
      expect(cIds.some((c) => rIds.some((r) => supported.has(`${c}|${r}`)))).toBe(true);
      for (const r of rIds) expect(resumeBacked.has(r) || cIds.some((c) => supported.has(`${c}|${r}`))).toBe(true);
      expect(idea.status).toBe('PENDING');
    }
    expectClean(await dumpAnalysis(analysis.id), ['Calculus Visualizer', 'Embedded Queue Library', 'PCB Sensor Board', '10,000']);
  });

  it('a provider that returns an empty project idea still completes with grounded template ideas', async () => {
    const { client } = await setupBaseline();
    fake.provider = await fakeProvider({
      async suggestProjectIdeas(): Promise<RawProjectIdea[]> {
        return [{ title: '', description: '', courseIds: [], requirementIds: [], effort: 'UNDER_1_WEEK' }];
      },
    });
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.projectIdeas.every((p) => p.title.trim().length > 0 && p.courseLabels.length > 0)).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Part 3: matching defects that flow into recommendations (FR-25)     */
/* ------------------------------------------------------------------ */

describe('wrong matches flow into recommendations', () => {
  it('[fixed] a course "Deep Learning" must not produce a Skill recommendation claiming TensorFlow', async () => {
    const { client, entries, courses } = await setupBaseline();
    await clearRequirements(client);
    for (const e of entries.filter((x) => x.section !== 'HEADER')) await deleteEntry(client, e.id);
    for (const c of courses) await deleteCourse(client, c.id);
    await addCourse(client, 'CS 230', 'Deep Learning');
    await addRequirement(client, 'TensorFlow');
    const analysis = await client.runAnalysis();
    const text = JSON.stringify(analysis.recommendations);
    expect(text).not.toContain('TensorFlow');
  });

  it('[fixed] a NoSQL course must not produce a Skill recommendation claiming SQL', async () => {
    const { client, entries, courses } = await setupBaseline();
    await clearRequirements(client);
    for (const e of entries.filter((x) => x.section !== 'HEADER')) await deleteEntry(client, e.id);
    for (const c of courses) await deleteCourse(client, c.id);
    await addCourse(client, 'CS 186', 'NoSQL Databases');
    await addRequirement(client, 'SQL');
    const analysis = await client.runAnalysis();
    expect(analysis.matches[0].status).toBe('NOT_FOUND');
    expect(analysis.recommendations.map((r) => r.itemName)).not.toContain('SQL');
  });
});
