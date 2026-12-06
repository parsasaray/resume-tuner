/** Recommendations and project ideas (TC-032, TC-033, TC-036, TC-038, TC-039, TC-041 to TC-044, TC-052). */
import {
  ACCEPT_AFFIRMATION,
  SLOW,
  AI_NOTICE,
  COMPLETE_AFFIRMATION,
  PROJECT_LABEL,
  acceptRecommendation,
  baselineAnalysis,
  expect,
  openRecommendations,
  projectCards,
  projectTitle,
  recommendationCards,
  setProjectStatus,
  test,
} from './helpers';
import type { Locator, Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await baselineAnalysis(page);
  await openRecommendations(page);
});

test('TC-032, TC-033, TC-052: the exact AI notice and six evidence-backed recommendations with no invented claims', async ({
  page,
}) => {
  await expect(page.getByTestId('ai-notice')).toHaveText(AI_NOTICE);
  const cards = recommendationCards(page);
  await expect(cards).toHaveCount(6);

  const names: string[] = [];
  for (const card of await cards.all()) {
    names.push((await card.getByRole('heading', { level: 3 }).innerText()).trim());
    await expect(card.getByTestId('evidence')).toContainText(/CMPE (146|126|140)/);
    await expect(card).toContainText(/Goes under: (Relevant Coursework|Skills|Projects)/);
    const wording = await card.getByLabel('Wording for your resume').inputValue();
    expect(wording.trim().length).toBeGreaterThan(0);
    expect(wording).not.toContain('\n');
    for (const text of [await card.innerText(), wording]) {
      for (const banned of ['50%', 'C++', 'AWS']) expect(text).not.toContain(banned);
      expect(text.toLowerCase()).not.toContain('led a team');
    }
  }
  expect(names.sort()).toEqual(
    [
      'CMPE 126 Data Structures',
      'CMPE 140 Digital Logic Lab',
      'CMPE 146 Embedded Systems',
      'data structures',
      'digital logic',
      'embedded development',
    ].sort(),
  );

  // FR-27: Required-covering recommendations come first.
  const groups = await cards.evaluateAll((els) =>
    els.map((el) => (el.querySelector('header > p span')?.textContent ?? '').trim()),
  );
  const firstPreferred = groups.indexOf('Preferred');
  expect(firstPreferred).toBeGreaterThan(0);
  expect(groups.slice(firstPreferred).every((g) => g === 'Preferred')).toBe(true);
});

test('TC-041: Accept is blocked until the affirmation is ticked', async ({ page }) => {
  const card = recommendationCards(page).first();
  const accept = card.getByRole('button', { name: 'Accept', exact: true });
  await expect(accept).toBeDisabled();
  await expect(card.getByTestId('accept-reason')).toHaveText(`To accept, check the box “${ACCEPT_AFFIRMATION}”.`);

  await card.getByLabel(ACCEPT_AFFIRMATION).check();
  await expect(accept).toBeEnabled();
  await expect(card.getByTestId('accept-reason')).toHaveCount(0);
  await accept.click();
  await expect(card.getByText('Status: Accepted', { exact: true })).toBeVisible();

  await page.reload();
  await expect(recommendationCards(page).first().getByText('Status: Accepted', { exact: true })).toBeVisible();
});

test('TC-042: wording of 300 characters saves and is used in the updated resume; 301 is blocked', async ({ page }) => {
  const card = recommendationCards(page).first();
  const box = card.getByLabel('Wording for your resume');
  const save = card.getByRole('button', { name: 'Save wording' });
  const original = await box.inputValue();
  const wording300 = `${original} ${'a'.repeat(300)}`.slice(0, 300);
  expect(wording300).toHaveLength(300);

  await box.fill(`${wording300}b`);
  await expect(card.getByTestId('char-count')).toHaveText('301 / 300 characters');
  await expect(save).toBeDisabled();
  await expect(card.getByTestId('wording-reason')).toHaveText(
    'The wording must be 300 characters or fewer. Remove 1 character.',
  );

  await box.fill(wording300);
  await expect(card.getByTestId('char-count')).toHaveText('300 / 300 characters');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(card.getByTestId('wording-reason')).toHaveText('Edit the wording to save a change.');

  await page.reload();
  const reloaded = recommendationCards(page).first();
  await expect(reloaded.getByLabel('Wording for your resume')).toHaveValue(wording300);

  // Used in the updated resume.
  await acceptRecommendation(reloaded);
  await page.goto('/review');
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  const added = page.getByTestId('added-item').locator('textarea');
  await expect(added).toHaveCount(1);
  await expect(added).toHaveValue(wording300);
});

async function titles(page: Page): Promise<string[]> {
  const result: string[] = [];
  for (const card of await projectCards(page).all()) result.push(await projectTitle(card));
  return result;
}

function cardByTitle(page: Page, title: string): Locator {
  return projectCards(page).filter({ has: page.getByRole('heading', { name: title, exact: true }) });
}

test('TC-036, TC-038: 3 to 5 grounded project ideas, all labeled Suggested - Not Completed, none a Weather Dashboard', async ({
  page,
}) => {
  const cards = projectCards(page);
  await expect(cards.first()).toBeVisible();
  const count = await cards.count();
  expect(count).toBeGreaterThanOrEqual(3);
  expect(count).toBeLessThanOrEqual(5);
  for (const card of await cards.all()) {
    await expect(card.getByText(PROJECT_LABEL, { exact: true })).toBeVisible();
    expect((await projectTitle(card)).toLowerCase()).not.toContain('weather');
    await expect(card).toContainText('Courses used');
    await expect(card).toContainText(/CMPE (146|126|140)/);
    await expect(card).toContainText('Requirements covered');
    await expect(card).toContainText(/Under 1 week|1 to 4 weeks|Over 4 weeks/i);
    await expect(card).not.toContainText(/MATH 30|EE 9\d|PCB/);
  }
});

test('TC-043, TC-044: completing a project needs the checkbox and a description of at most 300 characters', async ({ page }) => {
  const card = projectCards(page).first();
  await card.getByRole('button', { name: 'Mark as completed' }).click();
  const form = card.getByRole('form', { name: 'Confirm project completion' });
  const confirm = form.getByRole('button', { name: 'Confirm completion' });
  const description = form.getByLabel('Project description for your resume');
  const reasons = form.getByTestId('complete-reasons');

  // Without the checkbox: blocked, and the reason says so.
  await expect(confirm).toBeDisabled();
  await expect(reasons).toContainText(`Check the box "${COMPLETE_AFFIRMATION}".`);

  // Checkbox but no description: still blocked.
  await form.getByLabel(COMPLETE_AFFIRMATION).check();
  await description.fill('');
  await expect(confirm).toBeDisabled();
  await expect(reasons).toContainText('Enter a description of the project.');

  // TC-044: 301 characters refused, 300 accepted.
  const base = 'Built a Python sensor logger. ';
  const text300 = (base + 'x'.repeat(300)).slice(0, 300);
  await description.fill(`${text300}y`);
  await expect(confirm).toBeDisabled();
  await expect(reasons).toContainText('The description must be 300 characters or fewer. Remove 1 character.');
  await description.fill(text300);
  await expect(confirm).toBeEnabled();

  // TC-043: the exact description from the test case.
  await description.fill('Built a Python sensor logger.');
  await expect(reasons).toHaveCount(0);
  await confirm.click();
  await expect(card.getByTestId('completed-description')).toContainText('Built a Python sensor logger.');
  await expect(card.getByText('Status: Completed', { exact: true })).toBeVisible();
  // A completed project is no longer labelled as not completed.
  await expect(card.getByText(PROJECT_LABEL, { exact: true })).toHaveCount(0);

  // A 300-character description also works on another idea.
  const second = projectCards(page).nth(1);
  await second.getByRole('button', { name: 'Mark as completed' }).click();
  const form2 = second.getByRole('form', { name: 'Confirm project completion' });
  await form2.getByLabel(COMPLETE_AFFIRMATION).check();
  await form2.getByLabel('Project description for your resume').fill(text300);
  await form2.getByRole('button', { name: 'Confirm completion' }).click();
  await expect(second.getByTestId('completed-description')).toContainText(text300);
});

test('TC-039: new ideas replace only Pending ones; the rejected title never returns; the planned one stays', async ({ page }) => {
  const before = await titles(page);
  expect(before.length).toBeGreaterThanOrEqual(3);
  const [rejected, pendingTitle, planned] = before;

  await setProjectStatus(cardByTitle(page, rejected), 'Reject');
  await setProjectStatus(cardByTitle(page, planned), 'Plan');
  const pendingBefore = before.filter((t) => t !== rejected && t !== planned);
  expect(pendingBefore).toContain(pendingTitle);

  const seen = new Set(before);
  for (let round = 1; round <= 3; round++) {
    await page.getByRole('button', { name: 'New project ideas' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'New project ideas are ready.' })).toBeAttached();
    // Wait until the old pending titles are gone.
    for (const title of pendingBefore) await expect(cardByTitle(page, title)).toHaveCount(0);

    const after = await titles(page);
    // The rejected idea is kept once, still Rejected, and never offered again as a new idea.
    expect(after.filter((t) => t === rejected)).toHaveLength(1);
    await expect(cardByTitle(page, rejected).getByText('Status: Rejected', { exact: true })).toBeVisible();
    // The planned idea stays Planned.
    await expect(cardByTitle(page, planned).getByText('Status: Planned', { exact: true })).toBeVisible();
    // Every Pending idea is new.
    const pendingNow = after.filter((t) => t !== rejected && t !== planned);
    expect(pendingNow.length).toBeGreaterThan(0);
    for (const title of pendingNow) {
      expect(seen.has(title)).toBe(false);
      await expect(cardByTitle(page, title).getByText('Status: Pending', { exact: true })).toBeVisible();
    }
    for (const title of pendingNow) seen.add(title);
    pendingBefore.splice(0, pendingBefore.length, ...pendingNow);
  }

  await page.reload();
  const final = await titles(page);
  expect(final).toContain(planned);
  expect(final.filter((t) => t === rejected)).toHaveLength(1);
});
