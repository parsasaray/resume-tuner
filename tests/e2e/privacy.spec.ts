/** Privacy filtering (TC-011): transcript personal data never reaches a page, an API response or an export. */
import type { Response } from '@playwright/test';
import {
  PAGES,
  SLOW,
  acceptRecommendation,
  baselineAnalysis,
  docxText,
  downloadBytes,
  expect,
  openRecommendations,
  pdfText,
  recommendationCards,
  test,
} from './helpers';

const PERSONAL = ['123456789', '2002-01-02', '100 Example Street'];

function expectClean(where: string, text: string) {
  for (const value of PERSONAL) expect(text, `${value} found in ${where}`).not.toContain(value);
}

test('TC-011: student ID, birth date and address appear in no page, API response or export', async ({ page }) => {
  const pending: Promise<void>[] = [];
  const checked: string[] = [];
  page.on('response', (response: Response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/api/')) return;
    pending.push(
      response
        .body()
        .then((body) => {
          checked.push(url.pathname);
          expectClean(`${response.request().method()} ${url.pathname}`, body.toString('latin1'));
        })
        // Redirects and aborted requests have no body to check.
        .catch((error: Error) => {
          if (error.message.includes('not found') || error.message.includes('No resource')) return;
          if (/Target page, context or browser has been closed|Response body is unavailable/i.test(error.message)) return;
          throw error;
        }),
    );
  });

  await baselineAnalysis(page);
  await openRecommendations(page);
  await acceptRecommendation(recommendationCards(page).first());
  await page.goto('/review');
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });

  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: SLOW });
    await page.waitForLoadState('networkidle');
    if (path === '/') await expect(page.getByTestId('course-row')).toHaveCount(7);
    expectClean(`page ${path}`, await page.content());
    expectClean(`text of ${path}`, await page.locator('body').innerText());
  }

  // Exports.
  await page.goto('/resume');
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
  const docx = await downloadBytes(page, () => page.getByRole('button', { name: 'Download DOCX' }).click());
  expectClean('DOCX export', await docxText(docx.bytes));
  const pdf = await downloadBytes(page, () => page.getByRole('button', { name: 'Download PDF' }).click());
  expectClean('PDF export', await pdfText(pdf.bytes));

  await Promise.all(pending);
  // The responses that carry transcript-derived data were really checked.
  for (const path of ['/api/documents/transcript', '/api/session', '/api/analysis', '/api/updated-resume']) {
    expect(checked).toContain(path);
  }
});
