/**
 * Adversarial browser probes: every screen in every state (no session, new session, documents missing,
 * running, failed, complete, Out of Date, nothing missing, no project ideas, no updated resume, out of sync),
 * deep links, reloads, Back and Forward, two tabs on one session, double clicks, navigating away mid-edit and
 * overlapping uploads. Probes that once exposed defects are now ordinary regression tests.
 */
import type { Page, Request } from '@playwright/test';
import {
  FIXTURE_TEXT,
  PAGES,
  SLOW,
  STALE_MESSAGE,
  acceptRecommendation,
  chooseFile,
  control,
  editResumeEntry,
  expect,
  openDocuments,
  openRecommendations,
  pasteJob,
  projectCards,
  recommendationCards,
  runAnalysis,
  runAnalysisButton,
  test,
  uploadCard,
  uploadOk as uploadNamedOk,
  type CardKind,
} from './helpers';

/**
 * Uploads a file and waits until the card lists a saved document with no error. The transcript card shows a
 * fixed display name instead of the file name (the original transcript is not kept), so only the resume and
 * job cards are checked against the file name.
 */
async function uploadOk(page: Page, kind: CardKind, file: string) {
  if (kind !== 'transcript') return uploadNamedOk(page, kind, file);
  const card = uploadCard(page, kind);
  const before = await card.getByTestId('document-name').count();
  await chooseFile(page, kind, file);
  if (before > 0) await expect(card.getByText('Uploading', { exact: true })).toHaveCount(0, { timeout: SLOW });
  await expect(card.getByTestId('document-name')).toBeVisible({ timeout: SLOW });
  await expect(card.getByText('Uploading', { exact: true })).toHaveCount(0, { timeout: SLOW });
  await expect(card.getByTestId('error-notice')).toHaveCount(0);
}

async function uploadBaseline(page: Page) {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);
  await expect(runAnalysisButton(page)).toBeEnabled();
}

async function baselineAnalysis(page: Page) {
  await uploadBaseline(page);
  await runAnalysis(page);
}

const NOTHING_MISSING = 'Your resume already covers the relevant transcript content.';
const NOTHING_APPROVED_REASON = 'Accept at least one recommendation or mark one project idea as Completed first.';
const OUT_OF_SYNC_REASON =
  'Downloads and saving are paused because your approvals changed. Rebuild from current approvals first.';

const H1: Record<(typeof PAGES)[number], string> = {
  '/': 'Your documents',
  '/analysis': 'Analysis',
  '/recommendations': 'Recommendations',
  '/review': 'Review',
  '/resume': 'Updated resume',
};

/** What each screen shows for a session with no analysis (and no updated resume). */
const EMPTY_STATE: Record<(typeof PAGES)[number], string> = {
  '/': 'Not uploaded yet.',
  '/analysis': 'No analysis yet',
  '/recommendations': 'No recommendations yet',
  '/review': 'Nothing to review yet',
  '/resume': 'No updated resume yet',
};

/** Nothing on the page may look broken: no raw values, no framework error screens, exactly one h1. */
async function expectSane(page: Page, path: (typeof PAGES)[number]) {
  await expect(page.getByRole('heading', { level: 1, name: H1[path], exact: true })).toBeVisible({ timeout: SLOW });
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(/\bundefined\b|\[object Object\]|\bNaN\b|\bnull\b/);
  expect(text).not.toMatch(/Unhandled Runtime Error|Application error|Internal Server Error|This page could not be found/i);
  expect(text).not.toMatch(/\b(NO_SESSION|ANALYSIS_STALE|ANALYSIS_RUNNING|ANALYSIS_FAILED|UNEXPECTED)\b/);
}

/** Counts requests matching a method and path for the life of the page. */
function countRequests(page: Page, method: string, path: string | RegExp) {
  const seen: Request[] = [];
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    const match = typeof path === 'string' ? pathname === path : path.test(pathname);
    if (request.method() === method && match) seen.push(request);
  });
  return seen;
}

async function openPage(page: Page, path: (typeof PAGES)[number]) {
  await page.goto(path);
  await expectSane(page, path);
}

/** Accepts the first recommendation, creates the updated resume from Review and waits for the preview. */
async function createResumeFromFirstRecommendation(page: Page) {
  await openRecommendations(page);
  await acceptRecommendation(recommendationCards(page).first());
  await page.goto('/review');
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
}

/* ------------------------------------------------------------------ */
/* No session and a brand-new session                                  */
/* ------------------------------------------------------------------ */

for (const path of PAGES) {
  test(`no session: deep-linking to ${path} first shows its empty state, never an error`, async ({ page }) => {
    // Regression test for a fixed defect: Review and Updated resume showed "Your session was not found ... expired" for 5 to 11 s on a first
    // visit, because their data loads race the session creation and NO_SESSION is not ignored there.
    // Record every error notice that is ever rendered, even briefly, before the page settles.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __errorsSeen: string[] }).__errorsSeen = seen;
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('[data-testid="error-notice"]')) {
          const text = (el as HTMLElement).innerText;
          if (text && !seen.includes(text)) seen.push(text);
        }
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    const started = Date.now();
    await page.goto(path);
    const empty = page.getByText(EMPTY_STATE[path]).first();
    const error = page.getByTestId('error-notice');
    await expect(empty).toBeVisible({ timeout: SLOW });
    await expect(error).toHaveCount(0);
    await expectSane(page, path);
    const seen = await page.evaluate(() => (window as unknown as { __errorsSeen: string[] }).__errorsSeen);
    expect(seen, `error notices shown on the way (${Date.now() - started} ms)`).toEqual([]);
  });
}

test('brand-new session: every screen reloads into its empty state with a way back to Documents', async ({ page }) => {
  await openDocuments(page);
  for (const path of PAGES) {
    await openPage(page, path);
    await expect(page.getByText(EMPTY_STATE[path]).first()).toBeVisible();
    await page.reload();
    await expectSane(page, path);
    await expect(page.getByText(EMPTY_STATE[path]).first()).toBeVisible();
    await expect(page.getByTestId('error-notice')).toHaveCount(0);
  }
  // Documents: Run Analysis is off and says why.
  await openPage(page, '/');
  await expect(runAnalysisButton(page)).toBeDisabled();
  await expect(page.getByTestId('readiness-message')).toContainText(/resume.*transcript.*job posting/i);
});

test('documents missing: in any upload order the readiness message names exactly what is still missing', async ({ page }) => {
  await openDocuments(page);
  const message = page.getByTestId('readiness-message');

  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await expect(runAnalysisButton(page)).toBeDisabled();
  await expect(message).toContainText(/resume/i);
  await expect(message).toContainText(/job posting/i);
  await expect(message).not.toContainText(/transcript/i);

  await pasteJob(page, FIXTURE_TEXT.job_A);
  await expect(runAnalysisButton(page)).toBeDisabled();
  await expect(message).toContainText(/resume/i);
  await expect(message).not.toContainText(/transcript|job posting/i);

  // Reload keeps the same state.
  await page.reload();
  await expect(message).toContainText(/resume/i, { timeout: SLOW });
  await expect(runAnalysisButton(page)).toBeDisabled();

  await uploadOk(page, 'resume', 'resume_A.pdf');
  await expect(runAnalysisButton(page)).toBeEnabled();
  await expect(message).toHaveText('Everything is in place. You can run the analysis.');
});

/* ------------------------------------------------------------------ */
/* Running, failed                                                     */
/* ------------------------------------------------------------------ */

test('running: every screen says the analysis is running (also after a reload), then shows the results', async ({ page }) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 15_000 } });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  await expect(page.getByRole('progressbar', { name: 'Analysis progress' })).toBeVisible({ timeout: SLOW });

  await openPage(page, '/recommendations');
  await expect(page.getByText('The analysis is still running')).toBeVisible();
  await page.reload();
  await expect(page.getByText('The analysis is still running')).toBeVisible({ timeout: SLOW });

  await openPage(page, '/review');
  await expect(page.getByText('The analysis is still running.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'See progress' })).toBeVisible();

  await openPage(page, '/resume');
  await expect(page.getByText('No updated resume yet')).toBeVisible();

  await openPage(page, '/');
  await expect(page.getByTestId('analysis-note')).toContainText('An analysis is running now.');

  await page.getByRole('link', { name: 'View progress' }).click();
  await expect(page).toHaveURL(/\/analysis$/);
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expectSane(page, '/analysis');
});

test('running: clicking Run Analysis again on Documents mid-run does not start a second run or duplicate results', async ({
  page,
}) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 6000 } });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  await openDocuments(page);
  await expect(page.getByTestId('analysis-note')).toContainText('running now');
  if (await runAnalysisButton(page).isEnabled()) {
    await runAnalysisButton(page).click();
    await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  }
  await page.goto('/analysis');
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('match-result')).toHaveCount(5);
  await openRecommendations(page);
  await expect(recommendationCards(page)).toHaveCount(6);
});

test('running: editing a resume entry mid-run makes the finished results Out of Date, not current', async ({ page }) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 6000 } });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  await openDocuments(page);
  await editResumeEntry(page, 'skills', 'Python', 'Java');
  await page.goto('/analysis');
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('stale-banner')).toContainText(STALE_MESSAGE);
  await openRecommendations(page);
  await expect(recommendationCards(page).first().getByTestId('disabled-reason')).toHaveText(STALE_MESSAGE);
});

test('failed: every screen explains the failure in plain words and points to Retry; reload keeps it', async ({ page }) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'fail-always' });
  await runAnalysisButton(page).click();
  await expect(page.getByTestId('analysis-failed')).toBeVisible({ timeout: SLOW });
  await page.reload();
  await expect(page.getByTestId('analysis-failed')).toBeVisible({ timeout: SLOW });
  await expectSane(page, '/analysis');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeEnabled();

  await openPage(page, '/recommendations');
  await expect(page.getByTestId('error-notice')).toContainText('Retry');
  await expect(page.getByRole('link', { name: 'Go to Analysis' })).toBeVisible();

  await openPage(page, '/review');
  await expect(page.getByTestId('error-notice')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to Analysis' })).toBeVisible();

  await openPage(page, '/resume');
  await expect(page.getByText('No updated resume yet')).toBeVisible();

  await openPage(page, '/');
  await expect(page.getByTestId('analysis-note')).toContainText('did not finish');
  await expect(runAnalysisButton(page)).toBeEnabled();
});

test('failed: double-clicking Retry starts one new run and ends in results', async ({ page }) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'fail-always' });
  await runAnalysisButton(page).click();
  const failed = page.getByTestId('analysis-failed');
  await expect(failed).toBeVisible({ timeout: SLOW });
  await control(page.request, { scenario: 'normal' });
  const starts = countRequests(page, 'POST', '/api/analysis');
  await failed.getByRole('button', { name: 'Retry' }).dblclick();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  expect(starts).toHaveLength(1);
  await expect(page.getByTestId('match-result')).toHaveCount(5);
});

/* ------------------------------------------------------------------ */
/* Complete: navigation, Out of Date, double clicks, two tabs          */
/* ------------------------------------------------------------------ */

test('complete: deep link and reload each screen, then walk Back and Forward through the whole flow', async ({ page }) => {
  await baselineAnalysis(page);
  for (const path of PAGES) {
    await openPage(page, path);
    await page.reload();
    await expectSane(page, path);
    await expect(page.getByTestId('stale-banner')).toHaveCount(0);
  }

  await openPage(page, '/');
  const nav = page.getByRole('navigation', { name: 'Steps' });
  for (const label of ['Analysis', 'Recommendations', 'Review', 'Updated resume'] as const) {
    await nav.getByRole('link', { name: label }).click();
    const path = PAGES[['Documents', 'Analysis', 'Recommendations', 'Review', 'Updated resume'].indexOf(label)];
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expectSane(page, path);
  }
  for (const path of ['/review', '/recommendations', '/analysis', '/'] as const) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${path === '/' ? '/' : path}$`));
    await expectSane(page, path);
  }
  await expect(runAnalysisButton(page)).toBeEnabled();
  for (const path of ['/analysis', '/recommendations', '/review', '/resume'] as const) {
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expectSane(page, path);
  }
  await expect(page.getByText('No updated resume yet')).toBeVisible();
});

test('Out of Date: every screen except Documents shows the banner; every blocked control shows the reason', async ({ page }) => {
  await baselineAnalysis(page);
  await openDocuments(page);
  await editResumeEntry(page, 'skills', 'Python', 'Java');

  for (const path of ['/analysis', '/recommendations', '/review', '/resume'] as const) {
    await openPage(page, path);
    await expect(page.getByTestId('stale-banner')).toContainText(STALE_MESSAGE);
    await page.reload();
    await expect(page.getByTestId('stale-banner')).toContainText(STALE_MESSAGE, { timeout: SLOW });
  }

  await openPage(page, '/recommendations');
  const card = recommendationCards(page).first();
  await expect(card.getByLabel('Wording for your resume')).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Save wording' })).toBeDisabled();
  await expect(card.getByTestId('disabled-reason')).toHaveText(STALE_MESSAGE);
  const project = projectCards(page).first();
  for (const name of ['Plan', 'Reject', 'Mark as completed']) {
    await expect(project.getByRole('button', { name, exact: true })).toBeDisabled();
  }
  await expect(project.getByTestId('disabled-reason')).toHaveText(STALE_MESSAGE);

  await openPage(page, '/');
  await expect(page.getByTestId('analysis-note')).toContainText('Out of Date');
  await expect(page.getByTestId('stale-banner')).toHaveCount(0);
});

test('Out of Date: double-clicking "Run analysis again" starts one run and clears the banner', async ({ page }) => {
  await baselineAnalysis(page);
  await openDocuments(page);
  await editResumeEntry(page, 'skills', 'Python', 'Java');
  await page.goto('/analysis');
  const rerun = page.getByRole('button', { name: 'Run analysis again' });
  await expect(rerun).toBeVisible({ timeout: SLOW });
  const starts = countRequests(page, 'POST', '/api/analysis');
  await rerun.dblclick();
  await expect(page.getByTestId('stale-banner')).toHaveCount(0, { timeout: SLOW });
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  expect(starts).toHaveLength(1);
});

test('double clicks: Accept, Reject and "New project ideas" each send one request', async ({ page }) => {
  await baselineAnalysis(page);
  await openRecommendations(page);
  const patches = countRequests(page, 'PATCH', /^\/api\/recommendations\//);
  const regenerations = countRequests(page, 'POST', '/api/projects/regenerate');

  const first = recommendationCards(page).nth(0);
  await first.getByLabel('This accurately represents my experience').check();
  await first.getByRole('button', { name: 'Accept', exact: true }).dblclick();
  await expect(first.getByText('Status: Accepted', { exact: true })).toBeVisible();
  expect(patches).toHaveLength(1);

  const second = recommendationCards(page).nth(1);
  await second.getByRole('button', { name: 'Reject', exact: true }).dblclick();
  await expect(second.getByText('Status: Rejected', { exact: true })).toBeVisible();
  expect(patches).toHaveLength(2);

  await page.getByRole('button', { name: 'New project ideas' }).dblclick();
  await expect(page.getByRole('button', { name: 'New project ideas' })).toBeEnabled({ timeout: SLOW });
  await expect(projectCards(page).first()).toBeVisible();
  expect(regenerations).toHaveLength(1);
});

test('rapid clicks on different cards: every status change sticks on screen and in the review counts', async ({ page }) => {
  await baselineAnalysis(page);
  await openRecommendations(page);
  const cards = recommendationCards(page);
  // Three Reject clicks in quick succession on three different cards.
  await Promise.all([0, 1, 2].map((i) => cards.nth(i).getByRole('button', { name: 'Reject', exact: true }).click()));
  for (const i of [0, 1, 2]) await expect(cards.nth(i).getByText('Status: Rejected', { exact: true })).toBeVisible();
  await page.reload();
  await expect(recommendationCards(page).first()).toBeVisible({ timeout: SLOW });
  for (const i of [0, 1, 2]) {
    await expect(recommendationCards(page).nth(i).getByText('Status: Rejected', { exact: true })).toBeVisible();
  }
  await page.goto('/review');
  await expect(page.getByTestId('count-rec-rejected').locator('dd')).toHaveText('3', { timeout: SLOW });
});

test('two tabs: when the other tab makes the results Out of Date, coming back to this tab shows Out of Date', async ({
  page,
  context,
}) => {
  await baselineAnalysis(page);
  await openRecommendations(page);
  await expect(page.getByTestId('stale-banner')).toHaveCount(0);

  const other = await context.newPage();
  await openDocuments(other);
  await editResumeEntry(other, 'skills', 'Python', 'Java');

  await page.bringToFront();
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByTestId('stale-banner')).toBeVisible({ timeout: 5000 });
});

test('two tabs: acting on results the other tab made Out of Date is refused and the page then shows Out of Date', async ({
  page,
  context,
}) => {
  await baselineAnalysis(page);
  await openRecommendations(page);

  const other = await context.newPage();
  await openDocuments(other);
  await editResumeEntry(other, 'skills', 'Python', 'Java');

  await page.bringToFront();
  const card = recommendationCards(page).first();
  await card.getByLabel('This accurately represents my experience').check();
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(card.getByTestId('error-notice')).toContainText(STALE_MESSAGE);
  await expect(card.getByText('Status: Pending', { exact: true })).toBeVisible();
  await expect(page.getByTestId('stale-banner')).toBeVisible({ timeout: 5000 });
});

test('two tabs: after Delete My Data in one tab, an action in the other explains the session is gone', async ({
  page,
  context,
}) => {
  await baselineAnalysis(page);
  await openRecommendations(page);

  const other = await context.newPage();
  await other.goto('/');
  await expect(uploadCard(other, 'resume').getByTestId('document-name')).toBeVisible({ timeout: SLOW });
  await other.getByRole('button', { name: 'Delete My Data' }).click();
  const reloaded = other.waitForEvent('load', { timeout: SLOW });
  await other.getByRole('dialog', { name: 'Delete all of your data?' }).getByRole('button', { name: 'Delete everything' }).click();
  await reloaded;
  await expect(uploadCard(other, 'resume').getByText('Not uploaded yet.')).toBeVisible({ timeout: SLOW });

  await page.bringToFront();
  const card = recommendationCards(page).first();
  await card.getByRole('button', { name: 'Reject', exact: true }).click();
  const notice = card.getByTestId('error-notice');
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText(/undefined|\[object Object\]|NO_SESSION/);
  await expect(card.getByText('Status: Rejected', { exact: true })).toHaveCount(0);
});

/* ------------------------------------------------------------------ */
/* Nothing missing, no project ideas possible                          */
/* ------------------------------------------------------------------ */

test('nothing missing: Recommendations says the resume already covers it; Review and Updated resume stay coherent', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_full.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_B);
  await runAnalysis(page);
  await expect(page.getByTestId('nothing-missing')).toContainText(NOTHING_MISSING);
  await expectSane(page, '/analysis');

  await openPage(page, '/recommendations');
  await expect(page.getByTestId('no-recommendations')).toHaveText(NOTHING_MISSING);
  await page.reload();
  await expect(page.getByTestId('no-recommendations')).toHaveText(NOTHING_MISSING, { timeout: SLOW });

  await openPage(page, '/review');
  await expect(page.getByText(/nothing to review/i).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create Updated Resume' })).toHaveCount(0);

  await openPage(page, '/resume');
  await expect(page.getByText('No updated resume yet')).toBeVisible();
});

test('no project ideas possible: the screen says so; "New project ideas" reports a result and invents nothing', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, 'Job title: Hardware Intern\nCompany: Example Co.\nRequired: PCB design.');
  await runAnalysis(page);

  await openPage(page, '/recommendations');
  await expect(page.getByTestId('no-recommendations')).toBeVisible();
  await expect(projectCards(page)).toHaveCount(0);
  await expect(page.getByTestId('project-note')).toBeVisible();

  const regenerations = countRequests(page, 'POST', '/api/projects/regenerate');
  await page.getByRole('button', { name: 'New project ideas' }).click();
  await expect(page.getByRole('button', { name: 'New project ideas' })).toBeEnabled({ timeout: SLOW });
  expect(regenerations).toHaveLength(1);
  await expect(projectCards(page)).toHaveCount(0);
  await expect(page.getByTestId('project-note')).toBeVisible();
  await expectSane(page, '/recommendations');

  await openPage(page, '/review');
  await expect(page.getByText(/nothing to review/i).first()).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Updated resume: missing, out of sync, replaced by a new run         */
/* ------------------------------------------------------------------ */

test('updated resume: double-clicking Create sends one request; out of sync blocks downloads with the reason', async ({
  page,
}) => {
  await baselineAnalysis(page);
  await openPage(page, '/resume');
  await expect(page.getByText('No updated resume yet')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to Review' })).toBeVisible();

  await openRecommendations(page);
  await acceptRecommendation(recommendationCards(page).first());
  await page.goto('/review');
  const creates = countRequests(page, 'POST', '/api/updated-resume');
  await page.getByRole('button', { name: 'Create Updated Resume' }).dblclick();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
  expect(creates).toHaveLength(1);

  // Nothing approved any more: out of sync, every download and Rebuild off, with the reason.
  await page.goto('/recommendations');
  const first = recommendationCards(page).first();
  await first.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(first.getByText('Status: Rejected', { exact: true })).toBeVisible();
  await openPage(page, '/resume');
  await expect(page.getByTestId('out-of-sync')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download DOCX' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
  await expect(page.getByTestId('stale-reason')).toHaveText(NOTHING_APPROVED_REASON);
  await expect(page.getByRole('button', { name: 'Rebuild from current approvals' })).toBeDisabled();
  await expect(page.getByTestId('out-of-sync')).toContainText(NOTHING_APPROVED_REASON);

  // A different approval: still out of sync, Rebuild on, downloads paused with their own reason.
  await page.goto('/recommendations');
  await acceptRecommendation(recommendationCards(page).nth(1));
  await openPage(page, '/resume');
  await expect(page.getByTestId('stale-reason')).toHaveText(OUT_OF_SYNC_REASON);
  await expect(page.getByRole('button', { name: 'Download DOCX' })).toBeDisabled();
  const rebuild = page.getByRole('button', { name: 'Rebuild from current approvals' });
  await expect(rebuild).toBeEnabled();
  await rebuild.click();
  await page.getByRole('dialog', { name: 'Rebuild the updated resume?' }).getByRole('button', { name: 'Rebuild' }).click();
  await expect(page.getByTestId('out-of-sync')).toHaveCount(0, { timeout: SLOW });
  await expect(page.getByRole('button', { name: 'Download DOCX' })).toBeEnabled();
  await expect(page.getByTestId('resume-live')).toContainText('rebuilt');
});

test('updated resume: a new analysis run replaces it, so the old resume is never offered as current', async ({ page }) => {
  await baselineAnalysis(page);
  await createResumeFromFirstRecommendation(page);
  await openDocuments(page);
  await runAnalysis(page);
  await openPage(page, '/resume');
  await expect(page.getByText('No updated resume yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download DOCX' })).toHaveCount(0);
});

test('updated resume: typing in the preview and leaving through the step nav does not silently lose the edit', async ({
  page,
}) => {
  await baselineAnalysis(page);
  await createResumeFromFirstRecommendation(page);
  await page.getByTestId('resume-preview').locator('textarea').first().fill('Alex Chen (edited)');
  await expect(page.getByTestId('save-state')).toContainText('unsaved changes');

  let asked = false;
  page.on('dialog', async (dialog) => {
    asked = true;
    await dialog.dismiss();
  });
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: 'Review' }).click();
  if (!asked && !(await page.getByRole('dialog').isVisible())) {
    await expect(page).toHaveURL(/\/review$/);
    await page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: 'Updated resume' }).click();
    await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
  }
  const values = await page
    .getByTestId('resume-preview')
    .locator('textarea')
    .evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
  expect(values).toContain('Alex Chen (edited)');
});

/* ------------------------------------------------------------------ */
/* Overlapping uploads, typing then navigating away                    */
/* ------------------------------------------------------------------ */

test('uploads: while a resume upload is in flight the card shows progress, blocks a second pick, and other cards still work', async ({
  page,
}) => {
  await openDocuments(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/documents/resume', async (route) => {
    if (route.request().method() === 'POST') await gate;
    await route.continue();
  });

  await chooseFile(page, 'resume', 'resume_A.pdf');
  const resumeCard = uploadCard(page, 'resume');
  await expect(resumeCard.getByText('Uploading', { exact: true })).toBeVisible();
  await expect(resumeCard.getByText('resume_A.pdf')).toBeVisible();
  await expect(resumeCard.locator('input[type=file]')).toBeDisabled();

  // Another card uploads at the same time.
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await expect(resumeCard.getByText('Uploading', { exact: true })).toBeVisible();

  release();
  await expect(resumeCard.getByTestId('document-name')).toHaveText('resume_A.pdf', { timeout: SLOW });
  await expect(resumeCard.locator('input[type=file]')).toBeEnabled();
  await expect(uploadCard(page, 'transcript').getByTestId('document-name')).toBeVisible();
  await page.unroute('**/api/documents/resume');

  // Replace with the DOCX straight after: the card and the server agree on the last file.
  await uploadOk(page, 'resume', 'resume_A.docx');
  await page.reload();
  await expect(resumeCard.getByTestId('document-name')).toHaveText('resume_A.docx', { timeout: SLOW });
});

test('uploads: navigating away mid-upload and coming back shows the saved file, not a stuck Uploading state', async ({
  page,
}) => {
  await openDocuments(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/documents/resume', async (route) => {
    if (route.request().method() === 'POST') await gate;
    await route.continue();
  });
  await chooseFile(page, 'resume', 'resume_A.pdf');
  await expect(uploadCard(page, 'resume').getByText('Uploading', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: 'Analysis' }).click();
  await expectSane(page, '/analysis');
  release();
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: 'Documents' }).click();
  await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText('resume_A.pdf', { timeout: SLOW });
  await expect(uploadCard(page, 'resume').getByText('Uploading', { exact: true })).toHaveCount(0);
});

test('typing then navigating away: an unsaved pasted posting or entry never reaches the server or crashes the page', async ({
  page,
}) => {
  await openDocuments(page);
  const card = uploadCard(page, 'job-posting');
  await card.getByLabel('Paste text', { exact: true }).check();
  await card.getByLabel('Job posting text').fill(FIXTURE_TEXT.job_A);
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: 'Recommendations' }).click();
  await expectSane(page, '/recommendations');
  await page.goBack();
  await expectSane(page, '/');
  await expect(card.getByText('Not uploaded yet.')).toBeVisible();
  await expect(page.getByTestId('readiness-message')).toContainText(/job posting/i);
});
