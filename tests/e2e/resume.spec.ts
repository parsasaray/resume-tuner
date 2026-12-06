/** Review counts, Create Updated Resume, preview, downloads (TC-045 to TC-047, TC-049, TC-050, TC-052). */
import type { Page } from '@playwright/test';
import {
  AI_NOTICE,
  LAYOUT_NOTICE,
  SLOW,
  acceptRecommendation,
  baselineAnalysis,
  completeProject,
  docxText,
  downloadBytes,
  expect,
  openRecommendations,
  pdfText,
  projectCards,
  projectTitle,
  recommendationCards,
  rejectRecommendation,
  setProjectStatus,
  squash,
  test,
} from './helpers';

const NOTHING_APPROVED_REASON = 'Accept at least one recommendation or mark one project idea as Completed first.';

async function openReview(page: Page) {
  await page.goto('/review');
  await expect(page.getByTestId('create-resume-panel')).toBeVisible({ timeout: SLOW });
}

async function count(page: Page, testId: string): Promise<string> {
  return (await page.getByTestId(testId).locator('dd').innerText()).trim();
}

/** Every line of the editable preview (header, headings and items) in order. */
async function previewLines(page: Page): Promise<string[]> {
  return page.getByTestId('resume-preview').locator('textarea').evaluateAll((els) =>
    els.map((el) => (el as HTMLTextAreaElement).value),
  );
}

test('TC-045, TC-046: review counts match the chosen statuses; Create Updated Resume needs an approval', async ({ page }) => {
  await baselineAnalysis(page);
  await openReview(page);

  // TC-046: everything Pending, projects Planned: unavailable, with the reason.
  const create = page.getByRole('button', { name: 'Create Updated Resume' });
  await expect(create).toBeDisabled();
  await expect(page.getByTestId('create-resume-reason')).toHaveText(NOTHING_APPROVED_REASON);
  const projects = projectCards(page);
  const projectCount = await projects.count();
  for (let i = 0; i < projectCount; i++) await setProjectStatus(projects.nth(i), 'Plan');
  await expect(page.getByTestId('count-proj-planned').locator('dd')).toHaveText(String(projectCount));
  await expect(create).toBeDisabled();
  await expect(page.getByTestId('create-resume-reason')).toHaveText(NOTHING_APPROVED_REASON);

  const recs = recommendationCards(page);
  await acceptRecommendation(recs.nth(0));
  await expect(create).toBeEnabled();
  await expect(page.getByTestId('create-resume-reason')).toHaveCount(0);

  // TC-045: two Accepted, one Rejected; one project Planned, one Completed (the rest back to Pending).
  await acceptRecommendation(recs.nth(1));
  await rejectRecommendation(recs.nth(2));
  await completeProject(projects.nth(0), 'Built a Python sensor logger.');
  for (let i = 2; i < projectCount; i++) {
    await projects.nth(i).getByRole('button', { name: 'Move back to Pending' }).click();
    await expect(projects.nth(i).getByText('Status: Pending', { exact: true })).toBeVisible();
  }

  const expected: Record<string, string> = {
    'count-rec-pending': '3',
    'count-rec-accepted': '2',
    'count-rec-rejected': '1',
    'count-proj-pending': String(projectCount - 2),
    'count-proj-planned': '1',
    'count-proj-rejected': '0',
    'count-proj-completed': '1',
  };
  for (const [testId, value] of Object.entries(expected)) {
    await expect(page.getByTestId(testId).locator('dd')).toHaveText(value);
  }
  // The counts survive a reload.
  await page.reload();
  await expect(page.getByTestId('create-resume-panel')).toBeVisible();
  for (const [testId, value] of Object.entries(expected)) expect(await count(page, testId)).toBe(value);
});

test('TC-047, TC-049, TC-050, TC-052: the updated resume, its preview edit and both downloads', async ({ page }) => {
  await baselineAnalysis(page);
  await openRecommendations(page);

  const recs = recommendationCards(page);
  const acceptedWording = await recs.nth(0).getByLabel('Wording for your resume').inputValue();
  const rejectedWording = await recs.nth(1).getByLabel('Wording for your resume').inputValue();
  const pendingWordings: string[] = [];
  for (let i = 2; i < (await recs.count()); i++) {
    pendingWordings.push(await recs.nth(i).getByLabel('Wording for your resume').inputValue());
  }
  await acceptRecommendation(recs.nth(0));
  await rejectRecommendation(recs.nth(1));

  const projects = projectCards(page);
  const completedTitle = await projectTitle(projects.nth(0));
  const plannedTitle = await projectTitle(projects.nth(1));
  const pendingProjectTitle = await projectTitle(projects.nth(2));
  await completeProject(projects.nth(0), 'Built a Python sensor logger.');
  await setProjectStatus(projects.nth(1), 'Plan');
  const completedLine = `${completedTitle}: Built a Python sensor logger.`;

  await openReview(page);
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });
  await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });

  // TC-052: both exact notices.
  await expect(page.getByTestId('ai-notice')).toHaveText(AI_NOTICE);
  await expect(page.getByTestId('layout-notice')).toHaveText(LAYOUT_NOTICE);

  // TC-047: original entries unchanged and in place.
  const lines = await previewLines(page);
  for (const original of [
    'Alex Chen',
    'Education',
    'B.S. Computer Engineering',
    'Skills',
    'Python',
    'Projects',
    'Weather Dashboard - Built a Python dashboard.',
    'Experience',
    'Test Intern - Automated reports.',
    'Other',
    'IEEE Member',
  ]) {
    expect(lines).toContain(original);
  }
  // Accepted and completed items are present and highlighted; nothing else was added.
  const added = page.getByTestId('added-item');
  await expect(added).toHaveCount(2);
  const addedTexts = await added.locator('textarea').evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
  expect(addedTexts.sort()).toEqual([acceptedWording, completedLine].sort());
  for (const item of await added.all()) await expect(item.getByText('Added', { exact: true })).toBeVisible();
  // The completed project is under Projects.
  expect(lines.indexOf(completedLine)).toBeGreaterThan(lines.indexOf('Projects'));
  expect(lines.indexOf(completedLine)).toBeLessThan(lines.indexOf('Experience'));
  // Rejected, pending and planned items are absent.
  for (const absent of [rejectedWording, ...pendingWordings]) expect(lines).not.toContain(absent);
  const joined = lines.join('\n');
  expect(joined).not.toContain(plannedTitle);
  expect(joined).not.toContain(pendingProjectTitle);

  // FR-38: the list of changes.
  const changes = page.getByTestId('change-list');
  await expect(changes.getByRole('listitem')).toHaveCount(2);
  await expect(changes).toContainText(acceptedWording);
  await expect(changes).toContainText(`Added to Projects: ${completedLine}`);

  // TC-049: rename the Skills heading in the preview.
  await page.getByLabel('Skills section heading', { exact: true }).fill('Technical Skills');
  await expect(page.getByTestId('save-state')).toContainText('unsaved changes');

  // TC-050: both downloads contain the edit and the same approved lines.
  const docx = await downloadBytes(page, () => page.getByRole('button', { name: 'Download DOCX' }).click());
  expect(docx.download.suggestedFilename()).toBe('resume-tuner-updated-resume.docx');
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved.');
  const pdf = await downloadBytes(page, () => page.getByRole('button', { name: 'Download PDF' }).click());
  expect(pdf.download.suggestedFilename()).toBe('resume-tuner-updated-resume.pdf');

  const docxContent = squash(await docxText(docx.bytes));
  const pdfContent = squash(await pdfText(pdf.bytes));
  const finalLines = (await previewLines(page)).filter((line) => line.trim() !== '');
  expect(finalLines).toContain('Technical Skills');
  expect(finalLines).not.toContain('Skills');
  for (const content of [docxContent, pdfContent]) {
    expect(content).toContain('Technical Skills');
    for (const line of finalLines) expect(content).toContain(squash(line));
    expect(content).toContain(squash(acceptedWording));
    expect(content).toContain(squash(completedLine));
    for (const absent of [rejectedWording, ...pendingWordings, plannedTitle, pendingProjectTitle]) {
      // A course name can be part of an approved line (for example inside a skill's wording); only check the rest.
      if (finalLines.some((line) => line.includes(absent))) continue;
      expect(content).not.toContain(squash(absent));
    }
  }

  // The edit was saved: it is still there after a reload.
  await page.reload();
  await expect(page.getByLabel('Skills section heading', { exact: true })).toHaveValue('Technical Skills', { timeout: SLOW });
});
