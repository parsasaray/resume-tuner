/** Stale analysis, failure and retry, double-click and reload (TC-026, TC-053, TC-059). */
import {
  SLOW,
  STALE_MESSAGE,
  baselineAnalysis,
  control,
  editResumeEntry,
  expect,
  openDocuments,
  openRecommendations,
  recommendationCards,
  runAnalysisButton,
  TRANSCRIPT_DISPLAY_NAME,
  test,
  uploadBaseline,
  uploadCard,
} from './helpers';
import type { Page } from '@playwright/test';

test('TC-053: editing Python to Java marks the results Out of Date; running again clears it and uses Java', async ({ page }) => {
  await baselineAnalysis(page);
  await expect(page.getByTestId('stale-banner')).toHaveCount(0);

  await openDocuments(page);
  await editResumeEntry(page, 'skills', 'Python', 'Java');
  await expect(page.getByTestId('analysis-note')).toContainText('Out of Date');
  await expect(page.getByTestId('analysis-note')).toContainText(STALE_MESSAGE);

  // Analysis: still viewable, clearly Out of Date.
  await page.goto('/analysis');
  const banner = page.getByTestId('stale-banner');
  await expect(banner).toBeVisible({ timeout: SLOW });
  await expect(banner).toContainText('Out of Date');
  await expect(banner).toContainText(STALE_MESSAGE);
  await expect(page.getByTestId('analysis-results')).toBeVisible();

  // Recommendations: accepting is unavailable, with the reason.
  await openRecommendations(page);
  await expect(page.getByTestId('stale-banner')).toBeVisible();
  const card = recommendationCards(page).first();
  await expect(card.getByTestId('disabled-reason')).toHaveText(STALE_MESSAGE);
  await expect(card.getByRole('checkbox')).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Accept', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'New project ideas' })).toBeDisabled();

  // Review: creating the resume is unavailable, with the reason.
  await page.goto('/review');
  await expect(page.getByTestId('create-resume-panel')).toBeVisible({ timeout: SLOW });
  await expect(page.getByRole('button', { name: 'Create Updated Resume' })).toBeDisabled();
  await expect(page.getByTestId('create-resume-reason')).toHaveText(STALE_MESSAGE);

  // Run again from the Analysis page.
  await page.goto('/analysis');
  await page.getByRole('button', { name: 'Run analysis again' }).click();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('stale-banner')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run analysis again' })).toHaveCount(0);

  // The new run used Java: the Skills entry "Python" is gone, so the only Python evidence left is the project line.
  const python = page.getByTestId('match-result').filter({ has: page.getByText('Python', { exact: true }) });
  await expect(python).toContainText('Evidence: Weather Dashboard - Built a Python dashboard.');
  await expect(python).not.toContainText('under Skills');

  await openRecommendations(page);
  await expect(recommendationCards(page).first().getByTestId('disabled-reason')).toHaveCount(0);
  await expect(recommendationCards(page).first().getByRole('checkbox')).toBeEnabled();
});

async function expectUploadsKept(page: Page) {
  await openDocuments(page);
  await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText('resume_A.pdf');
  await expect(uploadCard(page, 'transcript').getByTestId('document-name')).toHaveText(TRANSCRIPT_DISPLAY_NAME);
  await expect(uploadCard(page, 'job-posting').getByTestId('document-name')).toHaveText('Pasted text');
}

test('TC-026: an AI failure shows a plain-language error with what to do next; Retry works with the uploads kept', async ({
  page,
}) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'fail-always' });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });

  const failed = page.getByTestId('analysis-failed');
  await expect(failed).toBeVisible({ timeout: SLOW });
  const notice = failed.getByTestId('error-notice').first();
  const message = (await notice.locator('p.font-semibold').innerText()).trim();
  expect(message.length).toBeGreaterThan(10);
  // Plain language: no stack traces, codes or raw exception text.
  expect(message).not.toMatch(/Error:|Exception|stack|undefined|null|mock|AiServiceError|\bat\s+\w+\s*\(/i);
  await expect(notice).toContainText(/try again|retry/i);
  await expect(failed).toContainText('Your uploaded documents are still here');

  await control(page.request, { scenario: 'normal' });
  await failed.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('match-result')).toHaveCount(5);
  await expectUploadsKept(page);
});

test('TC-026: an analysis over the time limit shows a timeout error; Retry works with the uploads kept', async ({ page }) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 4000 }, analysisTimeoutMs: 1000 });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });

  const failed = page.getByTestId('analysis-failed');
  await expect(failed).toBeVisible({ timeout: SLOW });
  const notice = failed.getByTestId('error-notice').first();
  await expect(notice).toContainText(/took too long|time limit|seconds|timed out/i);
  await expect(notice).toContainText(/try again|retry/i);

  await control(page.request, { scenario: 'normal', analysisTimeoutMs: null });
  await failed.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('match-result')).toHaveCount(5);
  await expectUploadsKept(page);
  await page.goto('/analysis');
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
});

test('TC-059: double-clicking Run Analysis starts one analysis with no duplicate recommendations', async ({ page }) => {
  await uploadBaseline(page);
  const starts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/analysis') starts.push(request.url());
  });
  await runAnalysisButton(page).dblclick();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  expect(starts).toHaveLength(1);
  await expect(page.getByTestId('missing-item')).toHaveCount(6);

  await openRecommendations(page);
  await expect(recommendationCards(page)).toHaveCount(6);
  const names = await recommendationCards(page).locator('h3').allInnerTexts();
  expect(new Set(names).size).toBe(6);
});

test('TC-059: reloading during a slow run returns to the progress view, then the results', async ({ page }) => {
  await uploadBaseline(page);
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 5000 } });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  const progress = page.getByRole('progressbar', { name: 'Analysis progress' });
  await expect(progress).toBeVisible({ timeout: SLOW });

  await page.reload();
  await expect(progress).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('progress-row').first()).toBeVisible();
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('match-result')).toHaveCount(5);

  await openRecommendations(page);
  await expect(recommendationCards(page)).toHaveCount(6);
});
