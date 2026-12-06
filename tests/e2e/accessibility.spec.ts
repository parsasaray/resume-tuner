/** Accessibility smoke checks on the five screens. */
import type { Page } from '@playwright/test';
import {
  PAGES,
  SLOW,
  acceptRecommendation,
  baselineAnalysis,
  expect,
  openRecommendations,
  recommendationCards,
  runAnalysisButton,
  test,
  uploadBaseline,
} from './helpers';

const STEP_LABELS: Record<(typeof PAGES)[number], string> = {
  '/': 'Documents',
  '/analysis': 'Analysis',
  '/recommendations': 'Recommendations',
  '/review': 'Review',
  '/resume': 'Updated resume',
};

/** Controls (inputs, selects, textareas, buttons) on screen that have no accessible name. */
async function unnamedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const nameOf = (el: HTMLElement): string => {
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const name = labelledBy
          .split(/\s+/)
          .map((id) => text(document.getElementById(id)))
          .join(' ')
          .trim();
        if (name) return name;
      }
      const aria = el.getAttribute('aria-label')?.trim();
      if (aria) return aria;
      const labels = (el as HTMLInputElement).labels;
      if (labels && labels.length > 0) {
        const name = Array.from(labels).map(text).join(' ').trim();
        if (name) return name;
      }
      if (el.tagName === 'BUTTON') return text(el);
      return el.getAttribute('title')?.trim() ?? '';
    };
    const visible = (el: HTMLElement) => {
      const style = getComputedStyle(el);
      return el.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    return Array.from(document.querySelectorAll<HTMLElement>('input, select, textarea, button'))
      .filter((el) => (el as HTMLInputElement).type !== 'hidden' && visible(el))
      .filter((el) => nameOf(el) === '')
      .map((el) => el.outerHTML.slice(0, 160));
  });
}

test('every screen has one h1, named controls and the current step marked', async ({ page }) => {
  await baselineAnalysis(page);
  await openRecommendations(page);
  await acceptRecommendation(recommendationCards(page).first());
  await page.goto('/review');
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });

  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1, { timeout: SLOW });
    await page.waitForLoadState('networkidle');
    // Content loaded (not just the spinner) before checking the controls.
    await expect(page.getByRole('status').filter({ hasText: /^Loading/ })).toHaveCount(0, { timeout: SLOW });
    await expect(page.locator('h1')).toHaveCount(1);

    expect(await unnamedControls(page), `unnamed controls on ${path}`).toEqual([]);

    const nav = page.getByRole('navigation', { name: 'Steps' });
    const current = nav.locator('[aria-current="step"]');
    await expect(current).toHaveCount(1);
    await expect(current).toContainText(STEP_LABELS[path]);
    await expect(nav.getByRole('link')).toHaveCount(5);
  }

  // The edit forms on the Documents page are labelled too.
  await page.goto('/');
  await expect(page.getByTestId('resume-entries')).toBeVisible({ timeout: SLOW });
  await page.getByRole('button', { name: 'Add entry to Skills', exact: true }).click();
  await page.getByRole('button', { name: 'Add course', exact: true }).click();
  await page.getByRole('button', { name: 'Add requirement', exact: true }).click();
  await expect(page.getByRole('form', { name: 'Add a requirement' })).toBeVisible();
  expect(await unnamedControls(page), 'unnamed controls in the Documents forms').toEqual([]);
});

test('the Documents workflow works from the keyboard: Tab to Run Analysis and press Enter', async ({ page }) => {
  await uploadBaseline(page);
  await page.reload();
  await expect(runAnalysisButton(page)).toBeEnabled({ timeout: SLOW });

  // Start from the top of the page and Tab forward until Run Analysis has focus.
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  let reached = false;
  for (let i = 0; i < 200 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'run-analysis');
  }
  expect(reached, 'Run Analysis is reachable with Tab').toBe(true);
  await expect(runAnalysisButton(page)).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
  await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });

  // Results filters work from the keyboard too.
  const filter = page.getByRole('button', { name: 'Not Found (1)', exact: true });
  await filter.focus();
  await page.keyboard.press('Enter');
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('match-result')).toHaveCount(1);
});
