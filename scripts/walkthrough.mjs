// Captures a screen-by-screen walkthrough of the running app (http://localhost:3000 by default)
// using the sample files, then builds docs/walkthrough/Resume-Tuner-walkthrough.pdf.
//
//   npm run dev            (in one terminal)
//   node scripts/walkthrough.mjs
//
// It uses its own throwaway browser session and deletes that session's data when it finishes.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const BASE = process.env.WALKTHROUGH_URL ?? 'http://localhost:3000';
const OUT = process.env.WALK_OUT ?? path.resolve('docs/walkthrough');
const FIX = path.resolve('tests/fixtures');
mkdirSync(OUT, { recursive: true });

const shots = [];

const browser = await chromium.launch();
// WALK_VIDEO=<folder> also records the tour as a video, with a pause on each screen.
const VIDEO_DIR = process.env.WALK_VIDEO;
const context = await browser.newContext({
  viewport: { width: 1360, height: 850 },
  deviceScaleFactor: VIDEO_DIR ? 1 : 2,
  ...(VIDEO_DIR ? { recordVideo: { dir: VIDEO_DIR, size: { width: 1360, height: 850 } } } : {}),
});
const page = await context.newPage();
const api = context.request;

async function settle() {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400);
}

/** Scrolls so the heading sits near the top, then captures the viewport. */
async function shot(file, title, caption, heading) {
  if (heading) {
    const target = page.getByRole('heading', { name: heading }).first();
    await target
      .evaluate((el) => {
        el.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -28);
      })
      .catch(() => {});
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.waitForTimeout(VIDEO_DIR ? 3500 : 250);
  await page.screenshot({ path: path.join(OUT, file) });
  shots.push({ file, title, caption });
  console.log('captured', file);
}

async function send(method, url, data) {
  const response = await api.fetch(`${BASE}${url}`, { method, data });
  if (!response.ok()) throw new Error(`${method} ${url} -> ${response.status()} ${await response.text()}`);
  return response.json();
}

function upload(url, name, mimeType) {
  return api.post(`${BASE}${url}`, {
    multipart: { file: { name, mimeType, buffer: readFileSync(path.join(FIX, name)) } },
  });
}

// 1. Empty start
await page.goto(`${BASE}/`);
await settle();
await shot(
  '01-documents-start.png',
  '1. Documents: where a student starts',
  'All three uploads are on one page. The job posting can be uploaded or pasted. Nothing is stored beyond this browser session.',
);

// 2. A rejected upload: the error says why and what to do
await page.locator('input[type="file"]').nth(1).setInputFiles(path.join(FIX, 'image.png'));
await page.getByTestId('error-notice').first().waitFor({ timeout: 15000 }).catch(() => {});
await shot(
  '02-upload-error.png',
  '2. A rejected file',
  'Uploading a PNG as the transcript is refused. The message says what happened and what to do next, and nothing already uploaded is lost.',
);

// 3. Upload the sample documents
await upload('/api/documents/resume', 'resume_A.pdf', 'application/pdf');
await upload('/api/documents/transcript', 'transcript_A.pdf', 'application/pdf');
await send('POST', '/api/documents/job', { text: readFileSync(path.join(FIX, 'job_A.txt'), 'utf8') });
await page.goto(`${BASE}/`);
await settle();
await shot(
  '03-documents-uploaded.png',
  '3. Documents uploaded',
  'Resume and transcript are in, and the job posting was pasted. Each card shows its state and offers Replace file.',
);
await shot(
  '04-resume-entries.png',
  '4. What we read from the resume',
  'Entries are sorted into Education, Skills, Projects, Experience and Other. Each one can be fixed, deleted or added to. The uploaded file itself is never changed.',
  'Resume entries',
);
await shot(
  '05-courses.png',
  '5. Courses from the transcript',
  'Each course gets a status from its grade. F, W, WU and NC are Not Credited and are not used in the analysis. The student ID, birth date and address are never stored.',
  'Courses',
);
await shot(
  '06-requirements-and-run.png',
  '6. Job requirements and Run Analysis',
  'Requirements are marked Required or Preferred and can be edited. Run Analysis is available only when all three inputs are in place, and the reason is always shown next to it.',
  'Job requirements',
);

// 4. Analysis
await send('POST', '/api/analysis');
await page.goto(`${BASE}/analysis`);
await page.getByRole('heading', { name: 'Results by requirement' }).waitFor({ timeout: 60000 });
await settle();
await shot(
  '07-analysis-summary.png',
  '7. Analysis: summary and results',
  'Every requirement gets one status (On Resume, Transcript Only or Not Found) with its evidence and a one-sentence reason. Results can be filtered by status.',
);
await shot(
  '08-missing-items.png',
  '8. Missing from the resume, and gaps',
  'Courses and skills the transcript supports but the resume does not mention. Requirements with no support at all are listed separately as gaps and get no recommendation.',
  'Missing from your resume',
);

// 5. Recommendations
await page.goto(`${BASE}/recommendations`);
await page.getByTestId('recommendation-card').first().waitFor({ timeout: 30000 });
await settle();
await shot(
  '09-recommendations.png',
  '9. Recommendations',
  'One recommendation per missing item, Required ones first. Each shows its evidence and suggested wording. Accept stays off until the student ticks "This accurately represents my experience".',
);
await shot(
  '10-project-ideas.png',
  '10. Project ideas',
  'Three to five ideas, each based on a course the student took and a requirement in the posting, each labeled "Suggested - Not Completed". Marking one Completed needs a confirmation and a description.',
  'Project ideas',
);

// 6. Approvals
const { analysis } = await send('GET', '/api/analysis');
const recs = analysis.recommendations;
const ideas = analysis.projectIdeas;
await send('PATCH', `/api/recommendations/${recs[0].id}`, { status: 'ACCEPTED', affirmed: true });
await send('PATCH', `/api/recommendations/${recs[2].id}`, { status: 'ACCEPTED', affirmed: true });
await send('PATCH', `/api/recommendations/${recs[4].id}`, { status: 'REJECTED' });
await send('PATCH', `/api/projects/${ideas[0].id}`, {
  status: 'COMPLETED',
  confirmed: true,
  description: 'Built a Python sensor logger.',
});
await send('PATCH', `/api/projects/${ideas[1].id}`, { status: 'PLANNED' });

await page.goto(`${BASE}/review`);
await page.getByTestId('count-rec-accepted').waitFor({ timeout: 30000 });
await settle();
await shot(
  '11-review.png',
  '11. Review',
  'Counts for every status. Here two recommendations are Accepted and one Rejected; one project is Completed and one Planned. Any status can still be changed.',
);
await shot(
  '12-create-resume.png',
  '12. Create Updated Resume',
  'Available only when at least one recommendation is Accepted or one project is Completed. It says what will be included and what will not.',
  'Create your updated resume',
);

// 7. Updated resume
await send('POST', '/api/updated-resume');
await page.goto(`${BASE}/resume`);
await page.getByTestId('resume-preview').waitFor({ timeout: 30000 });
await settle();
await shot(
  '13-updated-resume.png',
  '13. Updated resume: preview and download',
  'Added lines are highlighted and listed under List of changes. Every line can be edited before downloading as DOCX or PDF. Rejected, pending and planned items are left out.',
);
const pdf = await api.get(`${BASE}/api/updated-resume/pdf`);
if (pdf.ok()) writeFileSync(path.join(OUT, 'sample-updated-resume.pdf'), await pdf.body());
const docx = await api.get(`${BASE}/api/updated-resume/docx`);
if (docx.ok()) writeFileSync(path.join(OUT, 'sample-updated-resume.docx'), await docx.body());

// 8. Out of Date
const workspace = await send('GET', '/api/session');
const python = workspace.resumeEntries.find((entry) => entry.text === 'Python');
if (python) await send('PATCH', `/api/resume-entries/${python.id}`, { text: 'Java' });
await page.goto(`${BASE}/analysis`);
await page.getByTestId('stale-banner').waitFor({ timeout: 30000 }).catch(() => {});
await settle();
await shot(
  '14-out-of-date.png',
  '14. Out of Date',
  'After any change to the resume, transcript, posting or extracted data, the results are marked Out of Date and cannot be used until the analysis is run again.',
);

// Clean up this throwaway session (same as pressing Delete My Data).
await api.delete(`${BASE}/api/session`);

// Build one PDF: a cover page, then one landscape page per screen.
const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const pages = shots
  .map((s) => {
    const data = readFileSync(path.join(OUT, s.file)).toString('base64');
    return `<section><h2>${esc(s.title)}</h2><p>${esc(s.caption)}</p><img src="data:image/png;base64,${data}" /></section>`;
  })
  .join('\n');
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: 11in 8.5in; margin: 0.45in; }
  body { font-family: -apple-system, 'Helvetica Neue', Arial, sans-serif; color: #1b2535; margin: 0; }
  section { page-break-after: always; }
  h1 { font-size: 34pt; margin: 2.2in 0 0.15in; color: #17263b; }
  h2 { font-size: 16pt; margin: 0 0 4pt; color: #17263b; }
  p { font-size: 10.5pt; margin: 0 0 8pt; color: #4a5567; max-width: 9.6in; line-height: 1.35; }
  img { width: 100%; max-height: 6.35in; object-fit: contain; object-position: top left; border: 1px solid #d9d5cb; border-radius: 6px; }
  .cover p { font-size: 13pt; max-width: 7.5in; }
  .cover li { font-size: 12pt; margin: 4pt 0; color: #4a5567; }
</style></head><body>
<section class="cover">
  <h1>Resume Tuner</h1>
  <p>A screen-by-screen walkthrough of the working app, captured with the sample resume, transcript and job posting from our test plan.</p>
  <ul>
    <li>Sample input: Alex Chen's resume, a transcript with seven courses, and an Embedded Software Intern posting.</li>
    <li>Expected result: Python is On Resume; embedded development, digital logic and data structures are Transcript Only; PCB design is Not Found.</li>
    <li>The last page of the flow is the updated resume, also attached as sample-updated-resume.pdf and .docx.</li>
  </ul>
  <p>Please look at the design and the flow and say what you would change.</p>
</section>
${pages}
</body></html>`;
const printer = await context.newPage();
await printer.setContent(html, { waitUntil: 'load' });
await printer.pdf({ path: path.join(OUT, 'Resume-Tuner-walkthrough.pdf'), preferCSSPageSize: true, printBackground: true });
await browser.close();
console.log(`done: ${shots.length} screens in ${OUT}`);
