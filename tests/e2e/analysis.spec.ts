/** Baseline analysis through the UI (TC-020 to TC-030). */
import { SLOW, control, expect, openRecommendations, recommendationCards, runAnalysisButton, test, uploadBaseline } from './helpers';

test('TC-020 to TC-030: progress, then summary, filters, evidence, missing items and the PCB design gap', async ({ page }) => {
  await uploadBaseline(page);

  // TC-025: slow the matcher a little so the progress view is certainly on screen.
  await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 2500 } });
  await runAnalysisButton(page).click();
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  const progressBar = page.getByRole('progressbar', { name: 'Analysis progress' });
  await expect(progressBar).toBeVisible({ timeout: SLOW });
  await expect(page.getByTestId('progress-row').first()).toBeVisible();
  await expect(page.getByTestId('analysis-progress')).toContainText(/In progress|Done|Waiting/);
  // Results open on their own.
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  await expect(progressBar).toHaveCount(0);

  // TC-024: summary counts.
  const required = page.getByTestId('summary-required');
  const preferred = page.getByTestId('summary-preferred');
  await expect(required.getByTestId('count-ON_RESUME')).toHaveText('1');
  await expect(required.getByTestId('count-TRANSCRIPT_ONLY')).toHaveText('2');
  await expect(required.getByTestId('count-NOT_FOUND')).toHaveText('0');
  await expect(preferred.getByTestId('count-ON_RESUME')).toHaveText('0');
  await expect(preferred.getByTestId('count-TRANSCRIPT_ONLY')).toHaveText('1');
  await expect(preferred.getByTestId('count-NOT_FOUND')).toHaveText('1');

  // TC-020, TC-022, TC-023: one result per requirement, with status, evidence and a reason.
  const results = page.getByTestId('match-result');
  await expect(results).toHaveCount(5);
  const expectations: [string, string, string, string][] = [
    ['Python', 'Required', 'On Resume', 'Evidence: Python'],
    ['embedded development', 'Required', 'Transcript Only', 'Evidence: CMPE 146 Embedded Systems'],
    ['digital logic', 'Required', 'Transcript Only', 'Evidence: CMPE 140 Digital Logic Lab'],
    ['data structures', 'Preferred', 'Transcript Only', 'Evidence: CMPE 126 Data Structures'],
    ['PCB design', 'Preferred', 'Not Found', 'Evidence: None found in your documents'],
  ];
  for (const [requirement, priority, status, evidence] of expectations) {
    const row = results.filter({ has: page.getByText(requirement, { exact: true }) });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(priority);
    await expect(row).toContainText(status);
    await expect(row).toContainText(evidence);
    // A one-sentence reason.
    const reason = (await row.locator('p').last().innerText()).trim();
    expect(reason.length).toBeGreaterThan(10);
    expect(reason.replace(/\.$/, '')).not.toMatch(/[.!?]\s+[A-Z]/);
  }
  await expect(results.filter({ hasText: 'PCB design' })).toContainText(/no resume entry or credited course|no supporting evidence/i);

  // TC-024: each filter shows only its status.
  const filters: [string, number][] = [
    ['On Resume (1)', 1],
    ['Transcript Only (3)', 3],
    ['Not Found (1)', 1],
  ];
  for (const [name, count] of filters) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(results).toHaveCount(count);
    const status = name.replace(/ \(\d+\)$/, '');
    for (let i = 0; i < count; i++) await expect(results.nth(i)).toContainText(status);
    for (const other of ['On Resume', 'Transcript Only', 'Not Found'].filter((s) => s !== status)) {
      await expect(page.getByTestId('match-results').getByText(other, { exact: true })).toHaveCount(0);
    }
  }
  await page.getByRole('button', { name: 'All (5)', exact: true }).click();
  await expect(results).toHaveCount(5);

  // TC-027, TC-029: missing items with their types, supporting course and requirements.
  const missing = page.getByTestId('missing-item');
  await expect(missing).toHaveCount(6);
  const missingExpected: [string, string, string, string][] = [
    ['CMPE 146 Embedded Systems', 'Course', 'CMPE 146 Embedded Systems', 'embedded development'],
    ['CMPE 126 Data Structures', 'Course', 'CMPE 126 Data Structures', 'data structures'],
    ['CMPE 140 Digital Logic Lab', 'Lab or Project Course', 'CMPE 140 Digital Logic Lab', 'digital logic'],
    ['embedded development', 'Skill', 'CMPE 146 Embedded Systems', 'embedded development'],
    ['digital logic', 'Skill', 'CMPE 140 Digital Logic Lab', 'digital logic'],
    ['data structures', 'Skill', 'CMPE 126 Data Structures', 'data structures'],
  ];
  for (const [name, type, course, requirement] of missingExpected) {
    const item = missing.filter({ has: page.locator('span.font-semibold', { hasText: new RegExp(`^${name}$`) }) });
    await expect(item).toHaveCount(1);
    await expect(item.getByText(type, { exact: true })).toBeVisible();
    await expect(item).toContainText(`Supporting course: ${course}`);
    await expect(item).toContainText(requirement);
  }
  // Not Credited courses never appear as missing.
  for (const code of ['MATH 30', 'EE 90', 'EE 91', 'EE 92']) await expect(page.getByTestId('analysis-results')).not.toContainText(code);

  // TC-030: PCB design is a gap with no recommendation.
  await expect(page.getByTestId('gap-item')).toHaveCount(1);
  await expect(page.getByTestId('gap-item')).toContainText('PCB design');
  await expect(page.getByTestId('gaps-note')).toContainText('makes no recommendations');

  await openRecommendations(page);
  await expect(recommendationCards(page)).toHaveCount(6);
  for (const card of await recommendationCards(page).all()) await expect(card).not.toContainText('PCB');
});
