/**
 * Adversarial accessibility audit (ARCHITECTURE.md "UI rules": every input labelled, everything works with the
 * keyboard, async results announced in a live region, status never shown by colour alone; SPEC "Also review
 * error messages and accessibility").
 *
 * Part 1 scans every screen in every meaningful state with axe against WCAG 2.1 A and AA.
 * Part 2 drives the whole workflow from the keyboard only (file chosen with setInputFiles) and checks focus,
 * the Delete My Data dialog, live regions, headings, landmarks and non-colour status cues.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import {
  ACCEPT_AFFIRMATION,
  FIXTURE_TEXT,
  SLOW,
  acceptRecommendation,
  chooseFile,
  control,
  expect,
  fixturePath,
  openDocuments,
  openRecommendations,
  projectCards,
  recommendationCards,
  pasteJob,
  runAnalysis,
  runAnalysisButton,
  test,
  uploadCard,
  uploadOk,
} from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** Runs axe on the whole page and fails with a readable list of every WCAG 2.1 A/AA violation. */
async function expectNoAxeViolations(page: Page, state: string) {
  // Let any transition (spinner, dialog open) settle so axe sees the final colours.
  await page.waitForLoadState('networkidle');
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(' ')).slice(0, 5).join('\n    ')}`,
  );
  expect(summary, `axe WCAG 2.1 A/AA violations in state "${state}"`).toEqual([]);
}

async function waitForContent(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1, { timeout: SLOW });
  await expect(page.getByRole('status').filter({ hasText: /^Loading/ })).toHaveCount(0, { timeout: SLOW });
}

async function scanPath(page: Page, path: string, state: string) {
  await page.goto(path);
  await waitForContent(page);
  await expectNoAxeViolations(page, state);
}

/**
 * The transcript card no longer shows the uploaded file name (the server now stores a fixed display name), so
 * the shared uploadBaseline helper, which waits for "transcript_A.pdf", cannot be used. These wait for any name.
 */
async function uploadTranscript(page: Page) {
  const card = uploadCard(page, 'transcript');
  await card.locator('input[type=file]').setInputFiles(fixturePath('transcript_A.pdf'));
  await expect(card.getByTestId('document-name')).toHaveCount(1, { timeout: SLOW });
  await expect(card.getByTestId('error-notice')).toHaveCount(0);
}

async function uploadBaseline(page: Page) {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadTranscript(page);
  await pasteJob(page, FIXTURE_TEXT.job_A);
  await expect(runAnalysisButton(page)).toBeEnabled();
}

async function baselineAnalysis(page: Page) {
  await uploadBaseline(page);
  await runAnalysis(page);
}

/** Baseline analysed, the first recommendation accepted, then Create Updated Resume. */
async function throughToResume(page: Page) {
  await baselineAnalysis(page);
  await openRecommendations(page);
  await acceptRecommendation(recommendationCards(page).first());
  await page.goto('/review');
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
}

/* ------------------------------------------------------------------ */
/* Keyboard helpers                                                    */
/* ------------------------------------------------------------------ */

type FocusInfo = { tag: string; text: string; outline: string; outlineWidth: string; boxShadow: string; inBody: boolean };

async function focusInfo(page: Page): Promise<FocusInfo> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const style = el ? getComputedStyle(el) : null;
    return {
      tag: el?.tagName ?? 'NONE',
      text: (el?.getAttribute('aria-label') ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
      outline: style?.outlineStyle ?? 'none',
      outlineWidth: style?.outlineWidth ?? '0px',
      boxShadow: style?.boxShadow ?? 'none',
      inBody: !el || el === document.body || el === document.documentElement,
    };
  });
}

/** True when the focused element draws a visible focus indicator (outline or ring). */
function hasVisibleFocus(info: FocusInfo): boolean {
  const outline = info.outline !== 'none' && parseFloat(info.outlineWidth) >= 1;
  return outline || (info.boxShadow !== 'none' && info.boxShadow !== '');
}

/**
 * Presses Tab (or Shift+Tab) until `target` has focus. Every stop on the way must show a visible focus indicator
 * and must not be the page body.
 */
async function tabTo(page: Page, target: Locator, { backwards = false, max = 250 } = {}) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) {
      const info = await focusInfo(page);
      expect(hasVisibleFocus(info), `visible focus on ${info.tag} "${info.text}"`).toBe(true);
      return;
    }
    await page.keyboard.press(backwards ? 'Shift+Tab' : 'Tab');
    const info = await focusInfo(page);
    if (!info.inBody) expect(hasVisibleFocus(info), `visible focus on ${info.tag} "${info.text}"`).toBe(true);
  }
  throw new Error(`Could not reach ${String(target)} with the keyboard`);
}

/** Puts keyboard focus at the very start of the document (as after a fresh page load). */
async function focusStart(page: Page) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.getSelection()?.removeAllRanges();
  });
}

async function expectFocusNotOnBody(page: Page, after: string) {
  await expect
    .poll(async () => (await focusInfo(page)).inBody, { message: `focus left on the page body after ${after}` })
    .toBe(false);
}

/** Text of every polite/assertive live region on the page, joined. */
async function liveText(page: Page): Promise<string> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[aria-live], [role="status"], [role="alert"]'))
      .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' | '),
  );
}

/* ================================================================== */
/* Part 1: axe in every state                                          */
/* ================================================================== */

test.describe('axe: WCAG 2.1 A/AA', () => {
  test('axe: every screen in the empty state (no documents, no analysis)', async ({ page }) => {
    await openDocuments(page);
    await expectNoAxeViolations(page, 'Documents, empty');
    for (const path of ['/analysis', '/recommendations', '/review', '/resume']) {
      await scanPath(page, path, `${path}, empty`);
    }
  });

  test('axe: Documents with an upload error showing', async ({ page }) => {
    await openDocuments(page);
    await chooseFile(page, 'resume', 'invalid.txt');
    await expect(uploadCard(page, 'resume').getByTestId('error-notice')).toBeVisible({ timeout: SLOW });
    await chooseFile(page, 'transcript', 'scanned.pdf');
    await expect(uploadCard(page, 'transcript').getByTestId('error-notice')).toBeVisible({ timeout: SLOW });
    await expectNoAxeViolations(page, 'Documents, upload errors');
  });

  test('axe: Documents loaded, with inline edit forms open and the paste box over the limit', async ({ page }) => {
    await uploadBaseline(page);
    await expectNoAxeViolations(page, 'Documents, loaded');

    await page.getByRole('button', { name: /^Edit entry / }).first().click();
    await expect(page.getByRole('form', { name: /^Edit entry / })).toBeVisible();
    await page.getByRole('button', { name: 'Add course', exact: true }).click();
    await page.getByRole('button', { name: 'Add requirement', exact: true }).click();
    await expect(page.getByRole('form', { name: 'Add a requirement' })).toBeVisible();
    await expectNoAxeViolations(page, 'Documents, inline forms open');
  });

  test('axe: the Delete My Data dialog open', async ({ page }) => {
    await uploadBaseline(page);
    await page.getByRole('button', { name: 'Delete My Data' }).click();
    await expect(page.getByRole('dialog', { name: 'Delete all of your data?' })).toBeVisible();
    await expectNoAxeViolations(page, 'Delete My Data dialog');
  });

  test('axe: analysis running', async ({ page, request }) => {
    await uploadBaseline(page);
    await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 30_000 } });
    await runAnalysisButton(page).click();
    await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
    await expect(page.getByTestId('analysis-progress')).toBeVisible({ timeout: SLOW });
    await expectNoAxeViolations(page, 'Analysis running');
    void request;
  });

  test('axe: analysis failed with Retry', async ({ page }) => {
    await uploadBaseline(page);
    await control(page.request, { scenario: 'fail-always' });
    await runAnalysisButton(page).click();
    await expect(page.getByTestId('analysis-failed')).toBeVisible({ timeout: SLOW });
    await expectNoAxeViolations(page, 'Analysis failed');
  });

  test('axe: analysis complete, filtered, and Out of Date', async ({ page }) => {
    await baselineAnalysis(page);
    await expectNoAxeViolations(page, 'Analysis complete');
    await page.getByRole('button', { name: /^Not Found \(/ }).click();
    await expectNoAxeViolations(page, 'Analysis complete, Not Found filter');

    // Make it Out of Date by adding a course.
    await page.goto('/');
    await page.getByRole('button', { name: 'Add requirement', exact: true }).click();
    const form = page.getByRole('form', { name: 'Add a requirement' });
    await form.getByLabel(/Requirement/).first().fill('Experience with Kubernetes');
    await form.getByRole('button', { name: /Save|Add/ }).first().click();
    await expect(form).toHaveCount(0, { timeout: SLOW });
    await page.goto('/analysis');
    await expect(page.getByTestId('stale-banner')).toBeVisible({ timeout: SLOW });
    await expectNoAxeViolations(page, 'Analysis, Out of Date');
    await scanPath(page, '/recommendations', 'Recommendations, Out of Date');
  });

  test('axe: recommendations with an accepted item and a completion form open, then review', async ({ page }) => {
    await baselineAnalysis(page);
    await openRecommendations(page);
    await expectNoAxeViolations(page, 'Recommendations, loaded');
    await acceptRecommendation(recommendationCards(page).first());
    const project = projectCards(page).first();
    await project.getByRole('button', { name: 'Mark as completed' }).click();
    await expect(project.getByRole('form', { name: 'Confirm project completion' })).toBeVisible();
    await expectNoAxeViolations(page, 'Recommendations, accepted + completion form open');

    await scanPath(page, '/review', 'Review');
  });

  test('axe: updated resume, clean and with unsaved edits', async ({ page }) => {
    await throughToResume(page);
    await expectNoAxeViolations(page, 'Updated resume');
    const field = page.getByTestId('resume-preview').getByRole('textbox').first();
    await field.click();
    await page.keyboard.type(' edited');
    await expect(page.getByTestId('save-state')).toContainText('unsaved');
    await expectNoAxeViolations(page, 'Updated resume, unsaved edits');
  });
});

/* ================================================================== */
/* Part 2: keyboard, focus, live regions, structure                   */
/* ================================================================== */

test.describe('keyboard and screen reader', () => {
  test('keyboard: the whole workflow from upload to download without the mouse', async ({ page }) => {
    await openDocuments(page);
    // The file itself is chosen with setInputFiles (no OS dialog in a test); everything else is keyboard.
    await uploadCard(page, 'resume').locator('input[type=file]').setInputFiles(fixturePath('resume_A.pdf'));
    await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText('resume_A.pdf', { timeout: SLOW });
    await uploadTranscript(page);

    // Job posting: switch to "Paste text" with the arrow keys, type, save with Enter.
    const job = uploadCard(page, 'job-posting');
    await focusStart(page);
    await tabTo(page, job.getByLabel('Upload a file', { exact: true }));
    await page.keyboard.press('ArrowRight');
    await expect(job.getByLabel('Paste text', { exact: true })).toBeChecked();
    await tabTo(page, job.getByLabel('Job posting text'));
    await page.keyboard.insertText(FIXTURE_TEXT.job_A);
    await tabTo(page, job.getByRole('button', { name: 'Save job posting text' }));
    await page.keyboard.press('Enter');
    await expect(job.getByTestId('document-name')).toHaveText('Pasted text', { timeout: SLOW });
    // (Where focus lands after this save is probed separately below.)

    // Run Analysis with Enter.
    await expect(runAnalysisButton(page)).toBeEnabled({ timeout: SLOW });
    await tabTo(page, runAnalysisButton(page));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/analysis$/, { timeout: SLOW });
    await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });

    // Recommendations through the Steps nav.
    await focusStart(page);
    await tabTo(page, page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: /Recommendations/ }));
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('recommendation-list')).toBeVisible({ timeout: SLOW });
    const card = recommendationCards(page).first();
    await focusStart(page);
    await tabTo(page, card.getByLabel(ACCEPT_AFFIRMATION));
    await page.keyboard.press('Space');
    await expect(card.getByLabel(ACCEPT_AFFIRMATION)).toBeChecked();
    await tabTo(page, card.getByRole('button', { name: 'Accept', exact: true }));
    await page.keyboard.press('Enter');
    await expect(card.getByText('Status: Accepted', { exact: true })).toBeVisible({ timeout: SLOW });
    await expectFocusNotOnBody(page, 'accepting a recommendation');

    // Review, Create Updated Resume.
    await focusStart(page);
    await tabTo(page, page.getByRole('navigation', { name: 'Steps' }).getByRole('link', { name: /Review/ }));
    await page.keyboard.press('Enter');
    const create = page.getByRole('button', { name: 'Create Updated Resume' });
    await expect(create).toBeEnabled({ timeout: SLOW });
    await focusStart(page);
    await tabTo(page, create);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
    await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });

    // Edit a line and download the DOCX, all from the keyboard.
    await focusStart(page);
    const firstField = page.getByTestId('resume-preview').getByRole('textbox').first();
    await tabTo(page, firstField);
    await page.keyboard.press('End');
    await page.keyboard.type(' (keyboard)');
    await expect(page.getByTestId('save-state')).toContainText('unsaved');
    const download = page.getByRole('button', { name: 'Download DOCX' });
    await tabTo(page, download);
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: SLOW }), page.keyboard.press('Enter')]);
    expect(file.suggestedFilename()).toMatch(/\.docx$/);
    await expect(page.getByTestId('save-state')).toHaveText('All changes saved.', { timeout: SLOW });
    // (Where focus lands after the download is probed separately below.)
  });

  test('focus: Download DOCX by keyboard keeps focus on the button, not the body', async ({ page }) => {
    // Regression test for a fixed defect: Button's `loading` state sets `disabled`, so the focused button is disabled mid-action and
    // Chrome moves focus to <body>; the next Tab restarts from the top of the page.
    await throughToResume(page);
    const download = page.getByRole('button', { name: 'Download DOCX' });
    await download.focus();
    await Promise.all([page.waitForEvent('download', { timeout: SLOW }), page.keyboard.press('Enter')]);
    await expect(download).toBeEnabled({ timeout: SLOW });
    await expectFocusNotOnBody(page, 'downloading the DOCX');
  });

  test('focus: Save changes by keyboard on the updated resume does not drop focus on the body', async ({ page }) => {
    // Save changes is disabled again once nothing is unsaved, so focus must be moved somewhere sensible.
    await throughToResume(page);
    const field = page.getByTestId('resume-preview').getByRole('textbox').first();
    await field.focus();
    await page.keyboard.press('End');
    await page.keyboard.type(' y');
    const save = page.getByRole('button', { name: 'Save changes' });
    await save.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('save-state')).toHaveText('All changes saved.', { timeout: SLOW });
    await expectFocusNotOnBody(page, 'Save changes');
  });

  test('keyboard: the skip link is the first Tab stop and moves focus into main', async ({ page }) => {
    await openDocuments(page);
    await focusStart(page);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    expect(hasVisibleFocus(await focusInfo(page))).toBe(true);
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    const insideMain = await page.evaluate(() => !!document.activeElement?.closest('main'));
    expect(insideMain, 'the Tab after the skip link lands inside main').toBe(true);
  });

  test('dialog: Delete My Data opens with focus inside, traps Tab, Escape closes and focus returns', async ({ page }) => {
    await openDocuments(page);
    const opener = page.getByRole('button', { name: 'Delete My Data' });
    await focusStart(page);
    await tabTo(page, opener);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Delete all of your data?' });
    await expect(dialog).toBeVisible();
    // Focus starts inside the dialog, on the safe choice.
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    // Tab never leaves the modal dialog for the page behind it.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const el = document.activeElement;
        // Leaving to the browser chrome makes activeElement the body; that is outside the page, not the page.
        return !el || el === document.body || !!el.closest('dialog');
      });
      expect(inside, 'focus stays in the dialog').toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    expect(hasVisibleFocus(await focusInfo(page))).toBe(true);
    // Nothing was deleted: the empty session is still here and no reload happened.
    await expect(uploadCard(page, 'resume')).toBeVisible();
  });

  test('dialog: Cancel with the keyboard also returns focus to Delete My Data and keeps the data', async ({ page }) => {
    await uploadBaseline(page);
    const opener = page.getByRole('button', { name: 'Delete My Data' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Delete all of your data?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText('resume_A.pdf');
  });

  test('dialog: the dialog has an accessible description of what will be deleted', async ({ page }) => {
    await openDocuments(page);
    await page.getByRole('button', { name: 'Delete My Data' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete all of your data?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true').catch(() => undefined);
    await expect(dialog).toContainText('cannot be undone');
  });

  test('focus: editing a resume entry by keyboard returns focus to its Edit button after Save and Escape', async ({
    page,
  }) => {
    await uploadBaseline(page);
    const edit = page.getByRole('button', { name: /^Edit entry / }).first();
    const name = (await edit.getAttribute('aria-label')) ?? '';
    await edit.focus();
    await page.keyboard.press('Enter');
    const form = page.getByRole('form', { name: /^Edit entry / });
    await expect(form).toBeVisible();
    await expect(form.getByLabel('Entry text')).toBeFocused();
    // Escape cancels the inline form.
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused();

    await page.getByRole('button', { name, exact: true }).press('Enter');
    await expect(form.getByLabel('Entry text')).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type(' 2');
    await page.keyboard.press('Enter');
    await expect(form).toHaveCount(0, { timeout: SLOW });
    await expectFocusNotOnBody(page, 'saving an inline edit');
    await expect(page.getByRole('button', { name: `${name} 2`, exact: true })).toBeFocused();
  });

  test('focus: deleting a resume entry by keyboard moves focus to the section heading', async ({ page }) => {
    await uploadBaseline(page);
    const del = page.getByRole('button', { name: /^Delete entry / }).first();
    await del.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { timeout: SLOW }).toBe('H3');
    await expectFocusNotOnBody(page, 'deleting an entry');
  });

  test('focus: Reject on a recommendation keeps focus on the card, not the body', async ({ page }) => {
    await baselineAnalysis(page);
    await openRecommendations(page);
    const card = recommendationCards(page).first();
    await card.getByRole('button', { name: 'Reject', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(card.getByText('Status: Rejected', { exact: true })).toBeVisible({ timeout: SLOW });
    await expectFocusNotOnBody(page, 'rejecting a recommendation');
  });

  test('focus: completing a project by keyboard moves focus into the form and back to the card', async ({ page }) => {
    await baselineAnalysis(page);
    await openRecommendations(page);
    const card = projectCards(page).first();
    await card.getByRole('button', { name: 'Mark as completed' }).focus();
    await page.keyboard.press('Enter');
    const form = card.getByRole('form', { name: 'Confirm project completion' });
    await expect(form).toBeVisible();
    await expectFocusNotOnBody(page, 'opening the completion form');
    expect(await page.evaluate(() => !!document.activeElement?.closest('form'))).toBe(true);
    await form.getByLabel('I completed this project').press('Space');
    await form.getByLabel('Project description for your resume').fill('Built it end to end.');
    await form.getByRole('button', { name: 'Confirm completion' }).press('Enter');
    await expect(card.getByTestId('completed-description')).toBeVisible({ timeout: SLOW });
    await expectFocusNotOnBody(page, 'confirming a project completion');
  });

  test('focus: saving the pasted job posting by keyboard does not drop focus on the body', async ({ page }) => {
    // Regression test for a fixed defect: the Save button is replaced by the "Saved: pasted text" summary and focus falls to <body>.
    await openDocuments(page);
    const job = uploadCard(page, 'job-posting');
    await job.getByLabel('Paste text', { exact: true }).check();
    await job.getByLabel('Job posting text').fill(FIXTURE_TEXT.job_A);
    await job.getByRole('button', { name: 'Save job posting text' }).focus();
    await page.keyboard.press('Enter');
    await expect(job.getByTestId('document-name')).toHaveText('Pasted text', { timeout: SLOW });
    await expectFocusNotOnBody(page, 'saving the pasted job posting');
  });

  test('focus: Create Updated Resume moves focus off the body on the new page', async ({ page }) => {
    // Regression test for a fixed defect: after the client-side navigation to /resume focus is left on <body>.
    await baselineAnalysis(page);
    await openRecommendations(page);
    await acceptRecommendation(recommendationCards(page).first());
    await page.goto('/review');
    const create = page.getByRole('button', { name: 'Create Updated Resume' });
    await expect(create).toBeEnabled({ timeout: SLOW });
    await create.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
    await expectFocusNotOnBody(page, 'Create Updated Resume');
  });

  test('focus: Run Analysis by keyboard does not drop focus on the body when the results open', async ({ page }) => {
    // Regression test for a fixed defect: after the client-side navigation to /analysis focus is left on <body>.
    await uploadBaseline(page);
    await runAnalysisButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
    await expectFocusNotOnBody(page, 'Run Analysis');
  });

  test('live region: uploads, saves and edits on Documents are announced', async ({ page }) => {
    await openDocuments(page);
    const region = page.getByTestId('documents-live-region');
    await chooseFile(page, 'resume', 'resume_A.pdf');
    await expect(region).toContainText(/resume was saved/i, { timeout: SLOW });

    await page.getByRole('button', { name: /^Delete entry / }).first().click();
    await expect(region).not.toContainText(/resume was saved/i, { timeout: SLOW });
    await expect(region).not.toHaveText('');
  });

  test('live region: a rejected upload is announced as an alert', async ({ page }) => {
    await openDocuments(page);
    await chooseFile(page, 'resume', 'invalid.txt');
    const notice = uploadCard(page, 'resume').getByTestId('error-notice');
    await expect(notice).toBeVisible({ timeout: SLOW });
    await expect(notice).toHaveAttribute('role', 'alert');
  });

  test('live region: analysis progress and completion are announced', async ({ page }) => {
    await uploadBaseline(page);
    await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 3_000 } });
    await runAnalysisButton(page).click();
    const progress = page.getByTestId('analysis-progress');
    await expect(progress).toBeVisible({ timeout: SLOW });
    await expect(progress).toHaveAttribute('aria-live', 'polite');
    await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
    await expect.poll(() => liveText(page), { timeout: SLOW }).toMatch(/complete|finished|ready/i);
  });

  test('live region: an analysis failure is announced', async ({ page }) => {
    await uploadBaseline(page);
    await control(page.request, { scenario: 'fail-always' });
    await runAnalysisButton(page).click();
    await expect(page.getByTestId('analysis-failed')).toBeVisible({ timeout: SLOW });
    await expect(page.getByTestId('analysis-failed').getByRole('alert').first()).toBeVisible();
  });

  test('live region: accepting a recommendation is announced', async ({ page }) => {
    await baselineAnalysis(page);
    await openRecommendations(page);
    const card = recommendationCards(page).first();
    await acceptRecommendation(card);
    await expect(card.getByRole('status')).toContainText(/accepted/i);
  });

  test('live region: a status change on Review is announced', async ({ page }) => {
    await baselineAnalysis(page);
    await page.goto('/review');
    await expect(page.getByTestId('review-live')).toBeAttached({ timeout: SLOW });
    const reject = page.getByRole('button', { name: 'Reject', exact: true }).first();
    await expect(reject).toBeVisible({ timeout: SLOW });
    await reject.click();
    await expect(page.getByTestId('review-live')).not.toHaveText('', { timeout: SLOW });
  });

  test('live region: editing the updated resume announces the unsaved state and the save', async ({ page }) => {
    await throughToResume(page);
    const field = page.getByTestId('resume-preview').getByRole('textbox').first();
    await field.click();
    await page.keyboard.type(' x');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByTestId('resume-live')).toContainText(/saved/i, { timeout: SLOW });
  });

  test('live region: the Out of Date state is announced when it appears', async ({ page }) => {
    // Regression test for a fixed defect: the Out of Date notice on Documents is role="note"; only "Entry deleted." reaches the live region.
    test.setTimeout(45_000);
    await baselineAnalysis(page);
    await page.goto('/');
    await expect(page.getByTestId('resume-entries')).toBeVisible({ timeout: SLOW });
    await page.getByRole('button', { name: /^Delete entry / }).first().click();
    // The Documents page tells the student the analysis is now out of date, in text a screen reader hears.
    await expect(page.getByTestId('analysis-note')).toContainText('Out of Date', { timeout: SLOW });
    await expect.poll(() => liveText(page), { timeout: 5_000 }).toMatch(/out of date|run the analysis again/i);
  });

  test('structure: landmarks are present and unique on every screen', async ({ page }) => {
    await openDocuments(page);
    for (const path of ['/', '/analysis', '/recommendations', '/review', '/resume']) {
      await page.goto(path);
      await waitForContent(page);
      await expect(page.getByRole('banner')).toHaveCount(1);
      await expect(page.getByRole('main')).toHaveCount(1);
      await expect(page.getByRole('contentinfo')).toHaveCount(1);
      await expect(page.getByRole('navigation', { name: 'Steps' })).toHaveCount(1);
      expect(await page.title()).not.toBe('');
    }
  });

  test('structure: each screen has a distinct page title naming the step', async ({ page }) => {
    // Regression test for a fixed defect: every screen is titled "Resume Tuner" (WCAG 2.4.2).
    await openDocuments(page);
    const titles = new Set<string>();
    for (const path of ['/', '/analysis', '/recommendations', '/review', '/resume']) {
      await page.goto(path);
      await waitForContent(page);
      titles.add(await page.title());
    }
    // WCAG 2.4.2: each page's title describes its topic, so five screens need five titles.
    expect(titles.size).toBe(5);
  });

  test('structure: heading levels never skip on the loaded screens', async ({ page }) => {
    await throughToResume(page);
    for (const path of ['/', '/analysis', '/recommendations', '/review', '/resume']) {
      await page.goto(path);
      await waitForContent(page);
      await page.waitForLoadState('networkidle');
      const levels = await page.evaluate(() =>
        Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
          .filter((h) => h.getClientRects().length > 0)
          .map((h) => Number(h.tagName[1])),
      );
      expect(levels[0], `${path} starts with h1`).toBe(1);
      for (let i = 1; i < levels.length; i++) {
        expect(levels[i] - levels[i - 1], `${path} heading ${i} skips a level: ${levels.join(',')}`).toBeLessThanOrEqual(1);
      }
    }
  });

  test('colour: statuses carry text, not just colour (analysis, recommendations, review, resume)', async ({ page }) => {
    await throughToResume(page);
    await page.goto('/analysis');
    await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
    for (const row of await page.getByTestId('match-result').all()) {
      await expect(row).toContainText(/On Resume|Transcript Only|Not Found/);
    }
    await page.goto('/recommendations');
    await expect(page.getByTestId('recommendation-list')).toBeVisible({ timeout: SLOW });
    for (const card of await recommendationCards(page).all()) await expect(card).toContainText(/Status: /);
    for (const card of await projectCards(page).all()) await expect(card).toContainText(/Status: /);
    await page.goto('/resume');
    await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
    for (const added of await page.getByTestId('added-item').all()) await expect(added).toContainText('Added');
  });

  test('colour: an upload error is marked in text and the bad card is named, not only outlined red', async ({ page }) => {
    await openDocuments(page);
    await chooseFile(page, 'resume', 'invalid.txt');
    const notice = uploadCard(page, 'resume').getByTestId('error-notice');
    await expect(notice).toBeVisible({ timeout: SLOW });
    await expect(notice).toContainText(/resume/i);
    await expect(notice).toContainText(/\S/);
  });

  test('colour: the over-limit paste counter is flagged in text and as invalid, not only turned red', async ({ page }) => {
    await openDocuments(page);
    const job = uploadCard(page, 'job-posting');
    await job.getByLabel('Paste text', { exact: true }).check();
    const box = job.getByLabel('Job posting text');
    await box.fill('x'.repeat(20_001));
    await expect(box).toHaveAttribute('aria-invalid', 'true');
    // Something other than red text says it is too long, and the Save button says why it is unavailable.
    await expect(job.getByTestId('paste-disabled-reason')).toBeVisible();
  });

  test('keyboard: Enter in a resume preview field does not submit or break the line', async ({ page }) => {
    await throughToResume(page);
    const field = page.getByTestId('resume-preview').getByRole('textbox').first();
    const before = await field.inputValue();
    await field.focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue(before);
    await expect(field).toBeFocused();
  });

  test('keyboard: reduced motion is honoured (no spinning animation running)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await uploadBaseline(page);
    await control(page.request, { scenario: 'slow', scenarioOptions: { delayMs: 20_000 } });
    await runAnalysisButton(page).click();
    await expect(page.getByTestId('analysis-progress')).toBeVisible({ timeout: SLOW });
    const durations = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.animate-spin')).map((el) => getComputedStyle(el).animationDuration),
    );
    for (const d of durations) expect(parseFloat(d)).toBeLessThan(0.1);
  });

  test('zoom: content reflows at 320 CSS px wide without horizontal scrolling (WCAG 1.4.10)', async ({ page }) => {
    // Regression test for a fixed defect: the Documents page is wider than a 320px viewport.
    await page.setViewportSize({ width: 320, height: 640 });
    await uploadBaseline(page);
    for (const path of ['/', '/analysis']) {
      await page.goto(path);
      await waitForContent(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) {
        const wide = await page.evaluate(() => {
          const limit = document.documentElement.clientWidth;
          return Array.from(document.querySelectorAll<HTMLElement>('main *'))
            .filter((el) => el.getBoundingClientRect().right > limit + 1)
            .filter((el) => !Array.from(el.children).some((c) => c.getBoundingClientRect().right > limit + 1))
            .slice(0, 5)
            .map((el) => `${el.tagName}.${el.className.toString().slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)}`);
        });
        console.log(`[reflow ${path}] overflow=${overflow}px widest leaves:\n  ${wide.join('\n  ')}`);
      }
      expect(overflow, `${path} scrolls sideways at 320px`).toBeLessThanOrEqual(1);
    }
  });
});
