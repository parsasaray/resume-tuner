/** Delete My Data and the 24-hour cleanup (TC-055, TC-056). */
import type { Page } from '@playwright/test';
import {
  SLOW,
  acceptRecommendation,
  baselineAnalysis,
  control,
  deleteMyData,
  expect,
  openDocuments,
  openRecommendations,
  recommendationCards,
  test,
  uploadBaseline,
  uploadCard,
} from './helpers';

/** Every screen shows its empty state and the API holds nothing for this browser. */
async function expectEverythingGone(page: Page) {
  await openDocuments(page);
  for (const kind of ['resume', 'transcript', 'job-posting'] as const) {
    await expect(uploadCard(page, kind).getByText('Not uploaded yet.')).toBeVisible();
    await expect(uploadCard(page, kind).getByTestId('document-name')).toHaveCount(0);
  }
  await expect(page.getByTestId('resume-entry')).toHaveCount(0);
  await expect(page.getByTestId('course-row')).toHaveCount(0);
  await expect(page.getByTestId('requirement-row')).toHaveCount(0);
  await expect(page.getByTestId('analysis-note')).toHaveCount(0);

  await page.goto('/analysis');
  await expect(page.getByText('No analysis yet')).toBeVisible({ timeout: SLOW });
  await page.goto('/recommendations');
  await expect(page.getByText('No recommendations yet')).toBeVisible({ timeout: SLOW });
  await page.goto('/review');
  await expect(page.getByText('Nothing to review yet')).toBeVisible({ timeout: SLOW });
  await page.goto('/resume');
  await expect(page.getByText('No updated resume yet')).toBeVisible({ timeout: SLOW });

  // Nothing can be fetched any more.
  const analysis = await page.request.get('/api/analysis');
  if (analysis.ok()) expect((await analysis.json()).analysis).toBeNull();
  expect((await page.request.get('/api/documents/resume/original')).ok()).toBe(false);
  expect((await page.request.get('/api/updated-resume/docx')).ok()).toBe(false);
}

test('TC-055: Delete My Data removes uploads, extracted data and results, and they stay gone after a reload', async ({ page }) => {
  await baselineAnalysis(page);
  await openRecommendations(page);
  await acceptRecommendation(recommendationCards(page).first());
  await page.goto('/review');
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });

  // Cancel keeps everything.
  await page.getByRole('button', { name: 'Delete My Data' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete all of your data?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('resume-preview')).toBeVisible();

  await deleteMyData(page);
  await expectEverythingGone(page);
  await page.reload();
  await expectEverythingGone(page);
});

test('TC-056: data is kept at 23 h 59 min of inactivity and removed after 24 hours', async ({ page }) => {
  await uploadBaseline(page);
  const lastActivity = new Date();
  const at = (ms: number) => new Date(lastActivity.getTime() + ms).toISOString();
  const minute = 60_000;
  const hour = 60 * minute;

  // 23 h 59 min idle: kept.
  await control(page.request, { setLastActivityAt: lastActivity.toISOString(), runCleanupAt: at(23 * hour + 59 * minute) });
  await openDocuments(page);
  await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText('resume_A.pdf');
  await expect(page.getByTestId('course-row')).toHaveCount(7);

  // 24 h and a minute idle: removed.
  const result = await control(page.request, {
    setLastActivityAt: lastActivity.toISOString(),
    runCleanupAt: at(24 * hour + minute),
  });
  expect(result.cleaned).toBeTruthy();
  await page.reload();
  await expectEverythingGone(page);
});
