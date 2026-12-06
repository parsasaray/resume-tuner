/**
 * Browser tests for requirements that the unit, integration and component suites cannot prove on
 * their own: real uploads over HTTP, real polling, real cards, real downloads and real navigation.
 * Each test names the SPEC requirement (FR-n) or acceptance test (TC-nnn) it covers.
 */
import type { Locator, Page } from '@playwright/test';
import { makePaddedPdf, makeTextPdf } from '../fixtures/helpers';
import {
  AI_NOTICE,
  FIXTURE_TEXT,
  LAYOUT_NOTICE,
  NO_REQUIREMENTS_MESSAGE,
  PROJECT_LABEL,
  SLOW,
  STALE_MESSAGE,
  TRANSCRIPT_DISPLAY_NAME,
  acceptRecommendation,
  baselineAnalysis,
  completeProject,
  control,
  docxText,
  downloadBytes,
  editResumeEntry,
  expect,
  openDocuments,
  openRecommendations,
  pasteJob,
  pdfText,
  projectCards,
  projectTitle,
  recommendationCards,
  requirementRow,
  runAnalysis,
  runAnalysisButton,
  setProjectStatus,
  squash,
  test,
  uploadCard,
  uploadOk,
  uploadRejected,
} from './helpers';

const NOTHING_APPROVED_REASON = 'Accept at least one recommendation or mark one project idea as Completed first.';
const NOTHING_MISSING = 'Your resume already covers the relevant transcript content.';
const AI_FAILED = 'The analysis could not be completed because the AI service returned an error.';
const TIMED_OUT = 'The analysis took longer than 120 seconds and was stopped.';

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function courseRow(page: Page, code: string): Locator {
  return page.getByTestId('course-row').filter({ has: page.getByRole('cell', { name: code, exact: true }) });
}

function matchRow(page: Page, requirement: string): Locator {
  return page.getByTestId('match-result').filter({ has: page.getByText(requirement, { exact: true }) });
}

async function addRequirement(page: Page, text: string, priority: 'REQUIRED' | 'PREFERRED') {
  await page.getByRole('button', { name: 'Add requirement', exact: true }).click();
  const add = page.getByRole('form', { name: 'Add a requirement' });
  await add.getByLabel('Requirement', { exact: true }).fill(text);
  await add.getByLabel('Priority').selectOption(priority);
  await add.getByRole('button', { name: 'Add requirement' }).click();
  await expect(add).toHaveCount(0);
  await expect(requirementRow(page, text)).toContainText(priority === 'REQUIRED' ? 'Required' : 'Preferred');
}

async function addCourse(page: Page, course: { code: string; title: string; units: string; term: string; grade: string }) {
  await page.getByRole('button', { name: 'Add course', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add a course' });
  await form.getByLabel('Course code').fill(course.code);
  await form.getByLabel('Course title').fill(course.title);
  await form.getByLabel('Units').fill(course.units);
  await form.getByLabel('Term').fill(course.term);
  await form.getByLabel('Grade', { exact: true }).fill(course.grade);
  await form.getByRole('button', { name: 'Add course' }).click();
  await expect(form).toHaveCount(0);
  await expect(courseRow(page, course.code)).toBeVisible();
}

async function openReview(page: Page) {
  await page.goto('/review');
  await expect(page.getByTestId('create-resume-panel')).toBeVisible({ timeout: SLOW });
}

/** Accepts the first recommendation and creates the updated resume from Review. */
async function createResume(page: Page) {
  await baselineAnalysis(page);
  await openRecommendations(page);
  await acceptRecommendation(recommendationCards(page).first());
  await openReview(page);
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
}

/** The words of a text, for comparing a DOCX with a PDF regardless of line breaks. */
function words(text: string): string[] {
  return squash(text).split(' ').filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Uploads (FR-1, FR-2, FR-5)                                          */
/* ------------------------------------------------------------------ */

test('TC-005 / FR-5: in a fresh session transcript_A.pdf is shown as Uploaded (under a neutral name, FR-9) with 7 course rows', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  const card = uploadCard(page, 'transcript');
  await expect(card).toContainText('Uploaded');
  // FR-9: the transcript's own file name is never stored (it may hold the student ID).
  await expect(card.getByTestId('document-name')).toHaveText(TRANSCRIPT_DISPLAY_NAME);
  await expect(page.getByTestId('course-row')).toHaveCount(7);
});

test('FR-2: a rejected transcript marks only the transcript card; the resume and job cards keep their files', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'job-posting', 'job_A.txt');
  const notice = await uploadRejected(page, 'transcript', 'transcript_A.docx', null);
  await expect(notice).toHaveAttribute('role', 'alert');
  await expect(notice).not.toHaveText('');
  const transcript = uploadCard(page, 'transcript');
  await expect(transcript).toHaveClass(/border-red-700/);
  await expect(transcript).toHaveCSS('border-top-style', 'solid');

  for (const [kind, name] of [
    ['resume', 'resume_A.pdf'],
    ['job-posting', 'job_A.txt'],
  ] as const) {
    const card = uploadCard(page, kind);
    await expect(card.getByTestId('document-name')).toHaveText(name);
    await expect(card.getByTestId('error-notice')).toHaveCount(0);
    await expect(card).not.toHaveClass(/border-red-700/);
  }
});

test('FR-1 / FR-5: a transcript PDF of exactly 10,485,760 bytes sent as real multipart over HTTP is accepted', async ({
  page,
}) => {
  await openDocuments(page);
  const buffer = await makePaddedPdf(10 * 1024 * 1024);
  expect(buffer.length).toBe(10_485_760);
  // page.request shares the page's cookie, so this is the same session; the body is a real
  // multipart request with a real Content-Length header, handled by the running dev server.
  const response = await page.request.post('/api/documents/transcript', {
    multipart: { file: { name: 'exact-10MiB.pdf', mimeType: 'application/pdf', buffer } },
    timeout: SLOW,
  });
  // The padded file is a valid PDF with no course rows; anything but a size refusal proves the limit
  // is inclusive. A size refusal would be 413 / FILE_TOO_LARGE.
  const body = await response.text();
  expect(body).not.toContain('FILE_TOO_LARGE');
  expect(response.status()).not.toBe(413);

  const over = await page.request.post('/api/documents/transcript', {
    multipart: { file: { name: 'over.pdf', mimeType: 'application/pdf', buffer: await makePaddedPdf(10 * 1024 * 1024 + 1) } },
    timeout: SLOW,
  });
  expect(over.status()).toBe(413);
  expect(await over.text()).toContain('FILE_TOO_LARGE');
});

/* ------------------------------------------------------------------ */
/* Extracted data (FR-7, FR-8, FR-11, FR-12)                           */
/* ------------------------------------------------------------------ */

test('TC-009 / FR-8: edit a course title, delete EE 90, add CMPE 150; the table shows it and it survives a reload', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'transcript', 'transcript_A.pdf');

  await page.getByRole('button', { name: 'Edit course CMPE 146', exact: true }).click();
  const edit = page.getByRole('form', { name: 'Edit course CMPE 146' });
  await edit.getByLabel('Course title').fill('Embedded Software');
  await edit.getByRole('button', { name: 'Save course' }).click();
  await expect(edit).toHaveCount(0);
  await expect(courseRow(page, 'CMPE 146')).toContainText('Embedded Software');

  await page.getByRole('button', { name: 'Delete course EE 90', exact: true }).click();
  await expect(courseRow(page, 'EE 90')).toHaveCount(0);

  await addCourse(page, { code: 'CMPE 150', title: 'Operating Systems', units: '3', term: 'Fall 2026', grade: 'B' });
  await expect(courseRow(page, 'CMPE 150')).toContainText('Completed');

  await page.reload();
  await expect(courseRow(page, 'CMPE 146')).toContainText('Embedded Software', { timeout: SLOW });
  await expect(courseRow(page, 'EE 90')).toHaveCount(0);
  await expect(courseRow(page, 'CMPE 150')).toContainText('Operating Systems');
  await expect(courseRow(page, 'CMPE 150')).toContainText('Completed');
  await expect(page.getByTestId('course-row')).toHaveCount(7);
});

test('TC-008 / FR-7: Not Credited courses support nothing, and stay visible as Not Credited', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);
  for (const text of ['Calculus', 'Circuits', 'Circuits II', 'Circuits III']) await addRequirement(page, text, 'REQUIRED');
  await runAnalysis(page);

  for (const text of ['Calculus', 'Circuits', 'Circuits II', 'Circuits III']) {
    const row = matchRow(page, text);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Not Found');
    await expect(row).toContainText('Evidence: None found in your documents');
  }

  await openDocuments(page);
  for (const code of ['MATH 30', 'EE 90', 'EE 91', 'EE 92']) {
    const row = courseRow(page, code);
    await expect(row).toBeVisible();
    await expect(row).toContainText('Not Credited');
    await expect(row).toContainText('Not used in the analysis');
  }
});

test('TC-014 / TC-015: the one-line posting gives Python Required, SQL, Linux and Git Preferred, title and company', async ({
  page,
}) => {
  await openDocuments(page);
  await pasteJob(page, FIXTURE_TEXT.job_oneLine);
  await expect(page.getByTestId('requirement-row')).toHaveCount(4);
  await expect(requirementRow(page, 'Python')).toContainText('Required');
  for (const text of ['SQL', 'Linux', 'Git']) await expect(requirementRow(page, text)).toContainText('Preferred');
  const editor = page.getByTestId('job-editor');
  await expect(editor.getByLabel('Job title')).toHaveValue('QA Intern');
  await expect(editor.getByLabel('Company')).toHaveValue('Example Co');
});

test('TC-017: after every requirement is deleted, replacing the posting with job_B.txt clears the warning', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);
  for (const text of ['Python', 'embedded development', 'digital logic', 'data structures', 'PCB design']) {
    await page.getByRole('button', { name: `Delete requirement ${text}`, exact: true }).click();
    await expect(requirementRow(page, text)).toHaveCount(0);
  }
  await expect(page.getByTestId('no-requirements')).toHaveText(NO_REQUIREMENTS_MESSAGE);
  await expect(runAnalysisButton(page)).toBeDisabled();

  await uploadOk(page, 'job-posting', 'job_B.txt');
  await expect(page.getByTestId('no-requirements')).toHaveCount(0);
  await expect(requirementRow(page, 'Python')).toContainText('Required');
  await expect(runAnalysisButton(page)).toBeEnabled();
  await expect(page.getByTestId('readiness-message')).toHaveText('Everything is in place. You can run the analysis.');
});

/* ------------------------------------------------------------------ */
/* Analysis (FR-17 to FR-20, FR-23)                                    */
/* ------------------------------------------------------------------ */

test('TC-023: the PCB design row says no evidence with its reason; embedded development cites CMPE 146', async ({ page }) => {
  await baselineAnalysis(page);
  const pcb = matchRow(page, 'PCB design');
  await expect(pcb).toContainText('Evidence: None found in your documents');
  await expect(pcb).toContainText('No resume entry or credited course shows this requirement.');
  await expect(matchRow(page, 'embedded development')).toContainText('Evidence: CMPE 146 Embedded Systems');
});

test('FR-18: a status filter with no results says "No requirements have this status."', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);
  // Python is the only requirement shown on the resume; without it nothing is On Resume.
  await page.getByRole('button', { name: 'Delete requirement Python', exact: true }).click();
  await expect(requirementRow(page, 'Python')).toHaveCount(0);
  await runAnalysis(page);

  const filter = page.getByRole('button', { name: 'On Resume (0)', exact: true });
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('match-result')).toHaveCount(0);
  await expect(page.getByText('No requirements have this status.', { exact: true })).toBeVisible();
});

test('TC-025 / FR-19: real polling shows the progress bar and an In progress stage, then opens the results by itself', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 1500 } });

  let loads = 0;
  page.on('load', () => loads++);
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  await expect(page.getByRole('progressbar', { name: 'Analysis progress' })).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('progress-row').first()).toBeVisible();
  await expect(page.getByTestId('progress-row').filter({ hasText: 'In progress' })).toHaveCount(1);
  // The results appear through polling, without any reload or navigation.
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByRole('progressbar', { name: 'Analysis progress' })).toHaveCount(0);
  expect(loads).toBe(0);
});

async function expectBaselineDocumentsKept(page: Page) {
  await openDocuments(page);
  await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText('resume_A.pdf');
  await expect(uploadCard(page, 'transcript').getByTestId('document-name')).toHaveText(TRANSCRIPT_DISPLAY_NAME);
  await expect(uploadCard(page, 'job-posting').getByTestId('document-name')).toHaveText('job_A.txt');
}

async function uploadBaselineFiles(page: Page) {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await uploadOk(page, 'job-posting', 'job_A.txt');
  await expect(runAnalysisButton(page)).toBeEnabled();
}

test('TC-026 / FR-19: an AI failure shows the exact alert, the Failed stage next to Retry, and Retry needs no re-upload', async ({
  page,
}) => {
  await uploadBaselineFiles(page);
  await control(page.request, { scenario: 'fail-always' });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });

  const failed = page.getByTestId('analysis-failed');
  await expect(failed).toBeVisible({ timeout: SLOW });
  const alert = failed.getByRole('alert').filter({ hasText: AI_FAILED });
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText(/Retry|try again/i);
  const retry = failed.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  // UI design (FR-19): the stage that failed is shown, marked Failed, on the same screen as Retry.
  const stages = page.getByTestId('analysis-stages');
  await expect(stages).toBeVisible();
  await expect(stages.getByTestId('progress-row').filter({ hasText: 'Failed' })).toHaveCount(1);

  await control(page.request, { scenario: 'normal' });
  await retry.click();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expectBaselineDocumentsKept(page);
});

test('TC-026 / FR-19: a timeout shows the exact 120-second message and Retry completes afterwards', async ({ page }) => {
  await uploadBaselineFiles(page);
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 2000 }, analysisTimeoutMs: 200 });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });

  const failed = page.getByTestId('analysis-failed');
  await expect(failed).toBeVisible({ timeout: SLOW });
  await expect(failed.getByRole('alert').filter({ hasText: TIMED_OUT })).toHaveCount(1);

  await control(page.request, { scenario: 'normal', analysisTimeoutMs: null });
  await failed.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expectBaselineDocumentsKept(page);
});

test('TC-031 / FR-23: when the resume already covers everything, Analysis and Recommendations say so and list nothing', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_full.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await uploadOk(page, 'job-posting', 'job_B.txt');
  await runAnalysis(page);
  await expect(page.getByTestId('nothing-missing')).toHaveText(NOTHING_MISSING);
  await expect(page.getByTestId('missing-item')).toHaveCount(0);

  await page.goto('/recommendations');
  await expect(page.getByTestId('no-recommendations')).toHaveText(NOTHING_MISSING, { timeout: SLOW });
  await expect(recommendationCards(page)).toHaveCount(0);
});

test('TC-028 / FR-20: with resume_full and job_A nothing is missing and PCB design is still the only gap', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_full.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await uploadOk(page, 'job-posting', 'job_A.txt');
  await runAnalysis(page);
  await expect(page.getByTestId('missing-item')).toHaveCount(0);
  await expect(page.getByTestId('gap-item')).toHaveCount(1);
  await expect(page.getByTestId('gap-item')).toContainText('PCB design');
});

/* ------------------------------------------------------------------ */
/* Recommendations and project ideas (FR-27, FR-29, FR-30)             */
/* ------------------------------------------------------------------ */

test('TC-035 / FR-27: Required-covering cards come first and coverage never rises within a group', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);
  await addCourse(page, { code: 'CMPE 150', title: 'Operating Systems', units: '3', term: 'Fall 2026', grade: 'B' });
  await addRequirement(page, 'operating systems', 'PREFERRED');
  await runAnalysis(page);
  await openRecommendations(page);

  const meta = await recommendationCards(page).evaluateAll((cards) =>
    cards.map((card) => {
      const text = (card.querySelector('header')?.textContent ?? '').replace(/\s+/g, ' ');
      const group = /Required ·/.test(text) ? 'Required' : /Preferred ·/.test(text) ? 'Preferred' : '?';
      const covers = Number(/covers (\d+) requirement/.exec(text)?.[1] ?? NaN);
      return { group, covers };
    }),
  );
  expect(meta.length).toBeGreaterThan(6);
  expect(meta.every((m) => m.group !== '?' && Number.isFinite(m.covers))).toBe(true);
  const firstPreferred = meta.findIndex((m) => m.group === 'Preferred');
  expect(firstPreferred).toBeGreaterThan(0);
  expect(meta.slice(firstPreferred).every((m) => m.group === 'Preferred')).toBe(true);
  for (const group of [meta.slice(0, firstPreferred), meta.slice(firstPreferred)]) {
    for (let i = 1; i < group.length; i++) expect(group[i].covers).toBeLessThanOrEqual(group[i - 1].covers);
  }
  // The new course is recommended too, under the Preferred group.
  await expect(recommendationCards(page).filter({ hasText: 'CMPE 150 Operating Systems' }).first()).toContainText('Preferred ·');
});

test('TC-037 / FR-29: with no related credited course there are no project ideas and the note says why', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', {
    name: 'history.pdf',
    mimeType: 'application/pdf',
    buffer: await makeTextPdf('HIST 10 | World History | 3 units | Fall 2025 | A'),
  });
  await expect(page.getByTestId('course-row')).toHaveCount(1);
  await pasteJob(page, 'Required: PCB design.');
  await runAnalysis(page);
  await page.goto('/recommendations');
  await expect(page.getByTestId('project-note')).toHaveText(
    'No project ideas could be suggested because none of your credited courses relate to this posting.',
    { timeout: SLOW },
  );
  await expect(projectCards(page)).toHaveCount(0);
});

test('FR-30: a Completed idea survives "New project ideas" with its description and without the suggestion badge', async ({
  page,
}) => {
  await baselineAnalysis(page);
  await openRecommendations(page);
  const first = projectCards(page).first();
  const title = await projectTitle(first);
  await completeProject(first, 'Built a Python sensor logger.');

  await page.getByRole('button', { name: 'New project ideas' }).click();
  await expect(page.getByTestId('project-card').first()).toBeVisible({ timeout: SLOW });
  const completed = projectCards(page).filter({ has: page.getByRole('heading', { name: title, exact: true, level: 3 }) });
  await expect(completed).toHaveCount(1, { timeout: SLOW });
  await expect(completed.getByTestId('completed-description')).toContainText('Built a Python sensor logger.');
  await expect(completed.getByText(PROJECT_LABEL, { exact: true })).toHaveCount(0);
  await expect(completed.getByText('Status: Completed', { exact: true })).toBeVisible();
  // The other ideas are still labelled as suggestions.
  for (const card of await projectCards(page).all()) {
    if ((await projectTitle(card)) === title) continue;
    await expect(card.getByText(PROJECT_LABEL, { exact: true })).toBeVisible();
  }
});

/* ------------------------------------------------------------------ */
/* Review and the updated resume (FR-31, FR-36, FR-38 to FR-40)        */
/* ------------------------------------------------------------------ */

test('FR-36 / TC-046: with everything Planned Create is disabled with the reason; accepting one enables it without a reload', async ({
  page,
}) => {
  await baselineAnalysis(page);
  await openReview(page);
  const projects = projectCards(page);
  const projectCount = await projects.count();
  for (let i = 0; i < projectCount; i++) await setProjectStatus(projects.nth(i), 'Plan');
  const create = page.getByRole('button', { name: 'Create Updated Resume' });
  await expect(create).toBeDisabled();
  await expect(page.getByTestId('create-resume-reason')).toHaveText(NOTHING_APPROVED_REASON);

  let loads = 0;
  page.on('load', () => loads++);
  // Through the step links: client-side navigation, no reload.
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: /Recommendations/ }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(page.getByTestId('recommendation-list')).toBeVisible({ timeout: SLOW });
  await acceptRecommendation(recommendationCards(page).first());
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: /Review/ }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(create).toBeEnabled({ timeout: SLOW });
  await expect(page.getByTestId('create-resume-reason')).toHaveCount(0);
  expect(loads).toBe(0);
});

test('FR-31 / TC-040: status changes through the real cards on Review update the count tiles at once and are announced', async ({
  page,
}) => {
  await baselineAnalysis(page);
  await openReview(page);
  const tile = (id: string) => page.getByTestId(id).locator('dd');
  const projectCount = await projectCards(page).count();
  await expect(tile('count-proj-pending')).toHaveText(String(projectCount));
  await expect(tile('count-proj-planned')).toHaveText('0');

  await setProjectStatus(projectCards(page).first(), 'Plan');
  await expect(tile('count-proj-planned')).toHaveText('1');
  await expect(tile('count-proj-pending')).toHaveText(String(projectCount - 1));
  await expect(page.getByTestId('review-live')).toContainText('Project idea updated.');

  await setProjectStatus(projectCards(page).nth(1), 'Reject');
  await expect(tile('count-proj-rejected')).toHaveText('1');

  await acceptRecommendation(recommendationCards(page).first());
  await expect(tile('count-rec-accepted')).toHaveText('1');
  await expect(tile('count-rec-pending')).toHaveText('5');
  await expect(page.getByTestId('review-live')).toContainText(/Recommendation updated\./);
});

test('FR-40 / TC-052: the AI notice and the layout notice keep their exact text after a reload', async ({ page }) => {
  await createResume(page);
  await page.reload();
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('ai-notice')).toHaveText(AI_NOTICE);
  await expect(page.getByTestId('layout-notice')).toHaveText(LAYOUT_NOTICE);

  await openRecommendations(page);
  await page.reload();
  await expect(page.getByTestId('recommendation-list')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('ai-notice')).toHaveText(AI_NOTICE);
});

test('FR-38: added items are highlighted with a different background and the visible word Added', async ({ page }) => {
  await createResume(page);
  const added = page.getByTestId('added-item');
  await expect(added).toHaveCount(1);
  const addedBackground = await added.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  // An original item's row: the parent of any preview textarea that is not inside an added item.
  const originalBackground = await page
    .getByTestId('resume-preview')
    .locator('textarea')
    .evaluateAll((els) => {
      const original = els.find((el) => !el.closest('[data-testid="added-item"]') && el.closest('li'));
      return original ? getComputedStyle(original.parentElement as Element).backgroundColor : null;
    });
  expect(originalBackground).not.toBeNull();
  expect(addedBackground).not.toBe(originalBackground);
  expect(addedBackground).not.toBe('rgba(0, 0, 0, 0)');
  await expect(added.first().getByText('Added', { exact: true })).toBeVisible();
});

test('FR-38 / TC-049: an unsaved edit to an added item is saved before the PDF download and is in the file', async ({ page }) => {
  await createResume(page);
  const field = page.getByTestId('added-item').first().locator('textarea');
  const edited = `${await field.inputValue()} (edited before download)`;
  await field.fill(edited);
  await expect(page.getByTestId('save-state')).toContainText('unsaved changes');
  const pdf = await downloadBytes(page, () => page.getByRole('button', { name: 'Download PDF' }).click());
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved.');
  expect(squash(await pdfText(pdf.bytes))).toContain(squash(edited));
  await page.reload();
  await expect(page.getByTestId('added-item').first().locator('textarea')).toHaveValue(edited, { timeout: SLOW });
});

test('FR-39 / TC-050: both downloads have the right names, open, and hold the same words', async ({ page }) => {
  await createResume(page);
  const docx = await downloadBytes(page, () => page.getByRole('button', { name: 'Download DOCX' }).click());
  const pdf = await downloadBytes(page, () => page.getByRole('button', { name: 'Download PDF' }).click());
  expect(docx.download.suggestedFilename()).toBe('resume-tuner-updated-resume.docx');
  expect(pdf.download.suggestedFilename()).toBe('resume-tuner-updated-resume.pdf');
  const docxWords = words(await docxText(docx.bytes));
  const pdfWords = words(await pdfText(pdf.bytes));
  expect(docxWords.length).toBeGreaterThan(10);
  // The PDF prints a "-" bullet before each item; apart from that both files carry the same words in order.
  expect(pdfWords.filter((w) => w !== '-')).toEqual(docxWords.filter((w) => w !== '-'));
});

test('FR-39 / TC-050: the PDF is single-column: one line per baseline and body lines share one left margin', async ({ page }) => {
  await createResume(page);
  const pdf = await downloadBytes(page, () => page.getByRole('button', { name: 'Download PDF' }).click());
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(pdf.bytes));
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    const items = (content.items as { str: string; transform: number[] }[])
      .filter((item) => item.str.trim() !== '')
      .map((item) => ({ text: item.str.trim(), x: Math.round(item.transform[4]), y: Math.round(item.transform[5]) }));
    const byLine = new Map<number, typeof items>();
    for (const item of items) byLine.set(item.y, [...(byLine.get(item.y) ?? []), item]);
    // Never two pieces of text side by side: at most a "-" bullet and its line share a baseline.
    for (const line of byLine.values()) expect(line.filter((i) => i.text !== '-').length, JSON.stringify(line)).toBe(1);
    // Body lines (everything but the centred name and contact lines at the top of page 1) start at one of
    // two positions: the page margin (headings) or the bullet indent (items). No second column exists.
    const lines = [...byLine.entries()].sort((a, b) => b[0] - a[0]).map(([, line]) => line.find((i) => i.text !== '-')!);
    const body = p === 1 ? lines.slice(lines.findIndex((l) => l.text === 'Education')) : lines;
    const starts = new Set(body.map((l) => l.x));
    expect(starts.size, JSON.stringify([...starts])).toBeLessThanOrEqual(2);
    const minX = Math.min(...starts);
    for (const x of starts) expect(x - minX).toBeLessThan(30);
  }
});

/* ------------------------------------------------------------------ */
/* Out of Date, errors, deletion (FR-41 to FR-43, TC-059)              */
/* ------------------------------------------------------------------ */

test('FR-41: after a Documents edit every results page shows Out of Date, blocks its actions with the reason; rerun clears it', async ({
  page,
}) => {
  await createResume(page);
  await openDocuments(page);
  await editResumeEntry(page, 'skills', 'Python', 'Python 3');

  for (const path of ['/analysis', '/recommendations', '/review', '/resume']) {
    await page.goto(path);
    const banner = page.getByTestId('stale-banner');
    await expect(banner).toBeVisible({ timeout: SLOW });
    await expect(banner).toContainText('Out of Date');
    await expect(banner).toContainText(STALE_MESSAGE);
  }
  // /resume: downloads and saving are blocked with the reason shown next to them.
  for (const name of ['Download DOCX', 'Download PDF', 'Save changes']) {
    await expect(page.getByRole('button', { name })).toBeDisabled();
  }
  await expect(page.getByTestId('stale-reason')).toHaveText(STALE_MESSAGE);
  await expect(page.getByTestId('resume-preview').locator('textarea').first()).toHaveAttribute('readonly', '');

  await page.goto('/recommendations');
  await expect(page.getByTestId('stale-banner')).toBeVisible({ timeout: SLOW });
  // Every control on every card (Pending and the Accepted one) is disabled, with the reason shown.
  for (const card of await recommendationCards(page).all()) {
    await expect(card.getByTestId('disabled-reason')).toHaveText(STALE_MESSAGE);
    for (const control of await card.locator('button, input, textarea').all()) await expect(control).toBeDisabled();
  }
  for (const card of await projectCards(page).all()) {
    await expect(card.getByTestId('disabled-reason')).toHaveText(STALE_MESSAGE);
    for (const control of await card.getByRole('button').all()) await expect(control).toBeDisabled();
  }
  await expect(page.getByRole('button', { name: 'New project ideas' })).toBeDisabled();

  await openReview(page);
  await expect(page.getByRole('button', { name: 'Create Updated Resume' })).toBeDisabled();
  await expect(page.getByTestId('create-resume-reason')).toHaveText(STALE_MESSAGE);

  await page.goto('/analysis');
  await page.getByRole('button', { name: 'Run analysis again' }).click();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('stale-banner')).toHaveCount(0);
  for (const path of ['/recommendations', '/review']) {
    await page.goto(path);
    await expect(page.locator('main h1')).toBeVisible({ timeout: SLOW });
    await expect(page.getByTestId('stale-banner')).toHaveCount(0);
  }
});

test('TC-059: a failed network request shows "We couldn\'t reach Resume Tuner." with its next step; trying again works', async ({
  page,
}) => {
  await uploadBaselineFiles(page);
  await page.route('**/api/analysis', (route) =>
    route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue(),
  );
  await runAnalysisButton(page).click();
  const notice = page.getByTestId('run-analysis-panel').getByRole('alert');
  await expect(notice).toContainText("We couldn't reach Resume Tuner.");
  await expect(notice).toContainText('Check your connection and try again. Nothing you uploaded was lost.');
  await expect(page).toHaveURL(/\/$/);

  await page.unroute('**/api/analysis');
  await runAnalysis(page);
  await expectBaselineDocumentsKept(page);
});

test('FR-42: the Delete My Data dialog works from the keyboard: Escape cancels, Enter on "Delete everything" deletes', async ({
  page,
}) => {
  await uploadBaselineFiles(page);
  const open = page.getByRole('button', { name: 'Delete My Data' });
  const dialog = page.getByRole('dialog', { name: 'Delete all of your data?' });

  await open.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText('resume_A.pdf');

  await open.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Delete everything' });
  await confirm.focus();
  const reloaded = page.waitForEvent('load', { timeout: SLOW });
  await page.keyboard.press('Enter');
  await reloaded;
  await expect(page).toHaveURL(/\/$/);
  for (const kind of ['resume', 'transcript', 'job-posting'] as const) {
    await expect(uploadCard(page, kind).getByText('Not uploaded yet.')).toBeVisible({ timeout: SLOW });
  }
  for (const [path, empty] of [
    ['/analysis', 'No analysis yet'],
    ['/recommendations', 'No recommendations yet'],
    ['/review', 'Nothing to review yet'],
    ['/resume', 'No updated resume yet'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByText(empty)).toBeVisible({ timeout: SLOW });
  }
});

test('FR-43 / TC-057: wrong type, unreadable file, empty posting and timeout each show an alert with message and next step', async ({
  page,
}) => {
  await uploadBaselineFiles(page);

  const alertIn = (card: Locator) => card.getByTestId('error-notice');
  const expectPlainAlert = async (notice: Locator) => {
    await expect(notice).toHaveAttribute('role', 'alert');
    const message = (await notice.locator('p.font-semibold').innerText()).trim();
    const full = (await notice.innerText()).trim();
    expect(message.length).toBeGreaterThan(10);
    // The next action is shown under the message.
    expect(full.length).toBeGreaterThan(message.length + 10);
    expect(full).not.toMatch(/Error:|Exception|undefined|\[object/);
  };

  // Wrong file type for the resume: the earlier resume stays.
  await expectPlainAlert(await uploadRejected(page, 'resume', 'image.png', 'resume_A.pdf'));
  // Unreadable file: the earlier transcript stays.
  await expectPlainAlert(await uploadRejected(page, 'transcript', 'corrupt.pdf', 'transcript_A.pdf'));
  // Empty posting: the earlier posting stays.
  const job = uploadCard(page, 'job-posting');
  await job.getByLabel('Paste text', { exact: true }).check();
  await job.getByLabel('Job posting text').fill('   ');
  const save = job.getByRole('button', { name: 'Save job posting text' });
  if (await save.isEnabled()) {
    await save.click();
    await expectPlainAlert(alertIn(job));
  } else {
    // Blank text cannot even be sent; the reason is shown next to the button instead.
    await expect(job.getByTestId('paste-disabled-reason')).not.toHaveText('');
  }
  await expect(job.getByTestId('document-name')).toHaveText('job_A.txt');

  // Timeout: an alert with the message and Retry.
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 2000 }, analysisTimeoutMs: 200 });
  await runAnalysisButton(page).click();
  const failed = page.getByTestId('analysis-failed');
  await expect(failed).toBeVisible({ timeout: SLOW });
  const timeout = failed.getByRole('alert').filter({ hasText: TIMED_OUT });
  await expectPlainAlert(timeout);
  await expect(timeout).toContainText('Select Retry to run it again. Your uploaded documents are still here.');
});
