/**
 * Adversarial probes of the job posting pipeline through the route handlers:
 * paste / TXT / PDF / DOCX (FR-10, FR-11), the no-requirements path (FR-13, FR-14)
 * and requirement edit, priority switch, delete and add (FR-12, FR-41).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { makeTextDocx, makeTextPdf } from '../fixtures/helpers';
import { prisma } from '@/lib/db';
import { MAX_JOB_TEXT_CHARS, MAX_REQUIREMENT_CHARS, NO_REQUIREMENTS_MESSAGE, type JobDTO, type RequirementDTO, type WorkspaceDTO } from '@/lib/types';
import { Client, byText, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

type JobUpload = { job: JobDTO };

const GOOGLE_STYLE = [
  'Software Engineering Intern',
  'Company: Globex',
  'Minimum qualifications:',
  '- Experience with Python.',
  '- Experience with SQL.',
  '',
  'Preferred qualifications:',
  '- Familiarity with Linux.',
  '- Docker is a plus.',
  '',
  'Responsibilities:',
  '- Write unit tests.',
  '- Review code.',
  '',
  'Globex is an equal opportunity employer.',
].join('\n');

const EXPECTED: [string, string][] = [
  ['Experience with Python', 'REQUIRED'],
  ['Experience with SQL', 'REQUIRED'],
  ['Familiarity with Linux', 'PREFERRED'],
  ['Docker', 'PREFERRED'],
];

const pairs = (job: JobDTO) => job.requirements.map((r) => [r.text, r.priority]);

async function freshClient(): Promise<Client> {
  const client = new Client();
  await client.start();
  return client;
}

function patchRequirement(client: Client, id: string, json: unknown) {
  return client.call<{ requirement: RequirementDTO }>(routes.requirement.PATCH, `/api/requirements/${id}`, { method: 'PATCH', json, id });
}
function deleteRequirement(client: Client, id: string) {
  return client.call<{ deleted: boolean }>(routes.requirement.DELETE, `/api/requirements/${id}`, { method: 'DELETE', id });
}
function addRequirement(client: Client, json: unknown) {
  return client.call<{ requirement: RequirementDTO }>(routes.requirements.POST, '/api/requirements', { method: 'POST', json });
}

describe('the same posting as paste, TXT, PDF and DOCX', () => {
  it('paste', async () => {
    const client = await freshClient();
    const res = await client.paste(GOOGLE_STYLE);
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Software Engineering Intern');
    expect(res.body.job.company).toBe('Globex');
    expect(pairs(res.body.job)).toEqual(EXPECTED);
  });

  it('TXT with Windows line endings', async () => {
    const client = await freshClient();
    const res = await client.upload<JobUpload>('job', 'posting.txt', Buffer.from(GOOGLE_STYLE.replace(/\n/g, '\r\n'), 'utf8'), 'text/plain');
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Software Engineering Intern');
    expect(pairs(res.body.job)).toEqual(EXPECTED);
  });

  it('TXT with a UTF-8 byte order mark', async () => {
    const client = await freshClient();
    const buffer = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(GOOGLE_STYLE, 'utf8')]);
    const res = await client.upload<JobUpload>('job', 'posting.txt', buffer, 'text/plain');
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Software Engineering Intern');
    expect(pairs(res.body.job)).toEqual(EXPECTED);
  });

  it('PDF', async () => {
    const client = await freshClient();
    const res = await client.upload<JobUpload>('job', 'posting.pdf', await makeTextPdf(GOOGLE_STYLE), 'application/pdf');
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Software Engineering Intern');
    expect(res.body.job.company).toBe('Globex');
    expect(pairs(res.body.job)).toEqual(EXPECTED);
  });

  it('DOCX', async () => {
    const client = await freshClient();
    const res = await client.upload<JobUpload>('job', 'posting.docx', await makeTextDocx(GOOGLE_STYLE));
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Software Engineering Intern');
    expect(res.body.job.company).toBe('Globex');
    expect(pairs(res.body.job)).toEqual(EXPECTED);
  });

  it('DOCX with non-English text keeps the characters', async () => {
    const client = await freshClient();
    const text = 'Job title: Développeur Stagiaire\nCompany: Société Générale Café\nRequirements:\n- Français courant\n- C#\n- Node.js';
    const res = await client.upload<JobUpload>('job', 'poste.docx', await makeTextDocx(text));
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Développeur Stagiaire');
    expect(res.body.job.company).toBe('Société Générale Café');
    expect(res.body.job.requirements.map((r) => r.text)).toEqual(['Français courant', 'C#', 'Node.js']);
  });

  it('TXT with "Bonus points" and "Nice to have" headings and duplicates in different cases', async () => {
    const client = await freshClient();
    const text = 'Title: Backend Intern\nCompany: Contoso\nRequirements:\n- Go\n- go\n- PostgreSQL\nBonus points:\n- Kubernetes\nNice to have:\n- KUBERNETES\n- Terraform';
    const res = await client.upload<JobUpload>('job', 'job.txt', Buffer.from(text), 'text/plain');
    expect(res.status, res.text).toBe(200);
    expect(pairs(res.body.job)).toEqual([
      ['Go', 'REQUIRED'],
      ['PostgreSQL', 'REQUIRED'],
      ['Kubernetes', 'PREFERRED'],
      ['Terraform', 'PREFERRED'],
    ]);
  });
});

describe('length limits', () => {
  it('a 20,000 character posting is accepted with its requirements; 20,001 is rejected and the old one stays', async () => {
    const client = await freshClient();
    const head = 'Job title: Platform Intern\nCompany: Contoso Health\nRequirements:\n- Python\n- Kubernetes\n\n';
    const text = head + 'x'.repeat(MAX_JOB_TEXT_CHARS - head.length);
    expect(text.length).toBe(MAX_JOB_TEXT_CHARS);
    const ok = await client.paste(text);
    expect(ok.status, ok.text.slice(0, 300)).toBe(200);
    expect(ok.body.job.requirements.map((r) => r.text)).toEqual(['Python', 'Kubernetes']);

    const tooLong = await client.paste(text + 'y');
    expectError(tooLong, 400, 'JOB_TEXT_TOO_LONG');
    const ws = await client.workspace();
    expect(ws.body.job?.requirements.map((r) => r.text)).toEqual(['Python', 'Kubernetes']);
  });

  it('whitespace-only paste is rejected', async () => {
    const client = await freshClient();
    expectError(await client.paste(' \r\n\t '), 400, 'JOB_TEXT_EMPTY');
  });
});

describe('no requirements and Run Analysis availability (FR-13, FR-14)', () => {
  it('a posting with no requirements: warning, Run Analysis off; adding one turns it on', async () => {
    const { client } = await setupBaseline();
    const res = await client.paste("Job title: Barista\nCompany: Coho Winery\nWe're a fun team. Come work with us!");
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.requirements).toEqual([]);
    let ws = await client.workspace();
    expect(ws.body.readiness.canRun).toBe(false);
    expect(ws.body.readiness.missing).toEqual(['REQUIREMENTS']);
    expect(ws.body.readiness.message).toBe(NO_REQUIREMENTS_MESSAGE);
    expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');

    const added = await addRequirement(client, { text: 'Python', priority: 'REQUIRED' });
    expect(added.status, added.text).toBe(201);
    ws = await client.workspace();
    expect(ws.body.readiness.canRun).toBe(true);
  });

  it('a TXT posting whose only lists are responsibilities and boilerplate has no requirements', async () => {
    const { client } = await setupBaseline();
    const text = "Job title: Intern\nCompany: Fabrikam\nResponsibilities:\n- Answer tickets\n- Write docs\n\nFabrikam is an equal opportunity employer.";
    const res = await client.upload<JobUpload>('job', 'job.txt', Buffer.from(text), 'text/plain');
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.requirements).toEqual([]);
    expect((await client.workspace()).body.readiness.canRun).toBe(false);
  });

  it('deleting every requirement turns Run Analysis off; replacing the posting turns it back on', async () => {
    const { client, job } = await setupBaseline();
    for (const r of job.requirements) {
      const del = await deleteRequirement(client, r.id);
      expect(del.status, del.text).toBe(200);
    }
    let ws = await client.workspace();
    expect(ws.body.job?.requirements).toEqual([]);
    expect(ws.body.readiness.missing).toEqual(['REQUIREMENTS']);
    await client.paste('Job title: X\nCompany: Y\nRequired: Python.');
    ws = await client.workspace();
    expect(ws.body.readiness.canRun).toBe(true);
  });

  it('DEFECT: a "What you\'ll bring" posting is reported as having no requirements', async () => {
    const client = await freshClient();
    const res = await client.paste("Job title: Data Analyst Intern\nCompany: Northwind\n\nWhat you'll bring\n- SQL\n- Excel\n\nWhat you'll do\n- Build dashboards");
    expect(res.body.job.requirements.map((r) => r.text)).toEqual(['SQL', 'Excel']);
  });

  it('emoji-bulleted requirements still match the transcript', async () => {
    const { client } = await setupBaseline();
    const res = await client.paste('Job title: Embedded Intern\nCompany: Acme Devices\nRequirements:\n✅ data structures\n🔹 embedded development');
    expect(res.status, res.text).toBe(200);
    const analysis = await client.runAnalysis();
    expect(analysis.matches.map((m) => m.status)).toEqual(['TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY']);
  });

  it('DEFECT: an emoji bullet ends up in the missing-skill name that goes onto the resume', async () => {
    const { client } = await setupBaseline();
    await client.paste('Job title: Embedded Intern\nCompany: Acme Devices\nRequirements:\n✅ data structures');
    const analysis = await client.runAnalysis();
    const skill = analysis.missingItems.find((m) => m.type === 'SKILL');
    expect(skill?.name).toBe('data structures');
  });

  it('DEFECT: duties under "Key Responsibilities" are stored as Required requirements', async () => {
    const client = await freshClient();
    const res = await client.paste('Job title: Ops Intern\nCompany: Relecloud\nRequirements\n- Excel\nKey Responsibilities\n- Prepare weekly reports');
    expect(res.body.job.requirements.map((r) => r.text)).toEqual(['Excel']);
  });
});

describe('requirement edit, priority switch, delete and add (FR-12)', () => {
  it('edit text, switch priority both ways, and each change marks a finished analysis Out of Date', async () => {
    const { client, job } = await setupBaseline();
    await client.runAnalysis();
    const python = byText(job.requirements, 'Python');

    const edited = await patchRequirement(client, python.id, { text: '  Python 3  ' });
    expect(edited.status, edited.text).toBe(200);
    expect(edited.body.requirement.text).toBe('Python 3');
    expect(edited.body.requirement.priority).toBe('REQUIRED');
    expect((await client.analysis()).body.analysis?.stale).toBe(true);

    await client.runAnalysis();
    const toPreferred = await patchRequirement(client, python.id, { priority: 'PREFERRED' });
    expect(toPreferred.body.requirement.priority).toBe('PREFERRED');
    expect(toPreferred.body.requirement.text).toBe('Python 3');
    expect((await client.analysis()).body.analysis?.stale).toBe(true);

    const back = await patchRequirement(client, python.id, { priority: 'REQUIRED' });
    expect(back.body.requirement.priority).toBe('REQUIRED');
    const ws = await client.workspace();
    expect(byText(ws.body.job!.requirements, 'Python 3').priority).toBe('REQUIRED');
    // Order is preserved after edits.
    expect(ws.body.job!.requirements.map((r) => r.id)).toEqual(job.requirements.map((r) => r.id));
  });

  it('an unchanged patch does not mark the analysis Out of Date', async () => {
    const { client, job } = await setupBaseline();
    await client.runAnalysis();
    const python = byText(job.requirements, 'Python');
    const same = await patchRequirement(client, python.id, { text: 'Python', priority: 'REQUIRED' });
    expect(same.status).toBe(200);
    expect((await client.analysis()).body.analysis?.stale).toBe(false);
  });

  it('rejects blank text, over-long text, unknown priority and an empty patch, leaving the requirement unchanged', async () => {
    const { client, job } = await setupBaseline();
    const python = byText(job.requirements, 'Python');
    expectError(await patchRequirement(client, python.id, { text: '   ' }), 400, 'VALIDATION');
    expectError(await patchRequirement(client, python.id, { text: 'a'.repeat(MAX_REQUIREMENT_CHARS + 1) }), 400, 'VALIDATION');
    expectError(await patchRequirement(client, python.id, { priority: 'OPTIONAL' }), 400, 'VALIDATION');
    expectError(await patchRequirement(client, python.id, {}), 400, 'VALIDATION');
    const row = await prisma.requirement.findUnique({ where: { id: python.id } });
    expect(row).toMatchObject({ text: 'Python', priority: 'REQUIRED' });
    const ok = await patchRequirement(client, python.id, { text: 'b'.repeat(MAX_REQUIREMENT_CHARS) });
    expect(ok.status).toBe(200);
  });

  it('add appends a USER requirement at the end with emoji and non-English text intact', async () => {
    const { client, job } = await setupBaseline();
    const added = await addRequirement(client, { text: 'Rust 🦀 und Mandarin 普通话', priority: 'PREFERRED' });
    expect(added.status, added.text).toBe(201);
    expect(added.body.requirement).toMatchObject({ text: 'Rust 🦀 und Mandarin 普通话', priority: 'PREFERRED', origin: 'USER' });
    const ws = await client.workspace();
    const list = ws.body.job!.requirements;
    expect(list).toHaveLength(job.requirements.length + 1);
    expect(list[list.length - 1].id).toBe(added.body.requirement.id);
  });

  it('add rejects a missing priority and blank text', async () => {
    const { client } = await setupBaseline();
    expectError(await addRequirement(client, { text: 'Go' }), 400, 'VALIDATION');
    expectError(await addRequirement(client, { text: '', priority: 'REQUIRED' }), 400, 'VALIDATION');
  });

  it('add without a job posting explains what to do', async () => {
    const client = await freshClient();
    const err = expectError(await addRequirement(client, { text: 'Go', priority: 'REQUIRED' }), 400, 'VALIDATION');
    expect(err.action).toMatch(/job posting/i);
  });

  it('delete twice gives NOT_FOUND the second time; another session cannot edit or delete', async () => {
    const { client, job } = await setupBaseline();
    const other = await freshClient();
    const target = job.requirements[0];
    expectError(await patchRequirement(other, target.id, { text: 'hijack' }), 404, 'NOT_FOUND');
    expectError(await deleteRequirement(other, target.id), 404, 'NOT_FOUND');
    expect((await deleteRequirement(client, target.id)).status).toBe(200);
    expectError(await deleteRequirement(client, target.id), 404, 'NOT_FOUND');
    expectError(await patchRequirement(client, target.id, { priority: 'PREFERRED' }), 404, 'NOT_FOUND');
  });

  it('replacing the posting drops edited and user-added requirements of the old one', async () => {
    const { client } = await setupBaseline();
    await addRequirement(client, { text: 'Haskell', priority: 'REQUIRED' });
    const res = await client.paste('Job title: Python Intern\nCompany: Acme Devices\nRequired: Python.');
    expect(res.body.job.requirements.map((r) => r.text)).toEqual(['Python']);
    const ws = await client.call<WorkspaceDTO>(routes.session.GET, '/api/session');
    expect(ws.body.job!.requirements.map((r) => r.text)).toEqual(['Python']);
  });

  it('job title and company can be edited and cleared', async () => {
    const { client } = await setupBaseline();
    const res = await client.call<{ job: JobDTO }>(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { title: '  Firmware Intern ', company: '' } });
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Firmware Intern');
    expect(res.body.job.company).toBeNull();
  });
});
