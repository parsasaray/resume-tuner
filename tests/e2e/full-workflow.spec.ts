/** TC-058: the whole workflow from a clean start to deletion. */
import {
  FIXTURE_TEXT,
  SLOW,
  acceptRecommendation,
  completeProject,
  deleteMyData,
  docxText,
  downloadBytes,
  expect,
  openDocuments,
  pasteJob,
  pdfText,
  projectCards,
  projectTitle,
  recommendationCards,
  runAnalysis,
  squash,
  test,
  uploadCard,
  uploadOk,
} from './helpers';

test('TC-058: reset, upload, review, run, accept, complete, create, preview, download both, delete', async ({ page }) => {
  // Reset.
  await openDocuments(page);
  await deleteMyData(page);

  // Upload the baseline.
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);

  // Review the extracted data.
  await expect(page.getByTestId('resume-section-skills').getByTestId('resume-entry')).toHaveCount(1);
  await expect(page.getByTestId('resume-section-skills').getByTestId('resume-entry')).toContainText('Python');
  await expect(page.getByTestId('course-row')).toHaveCount(7);
  await expect(page.getByTestId('requirement-row')).toHaveCount(5);
  await expect(page.getByTestId('readiness-message')).toHaveText('Everything is in place. You can run the analysis.');

  // Run.
  await runAnalysis(page);
  await expect(page.getByTestId('missing-item')).toHaveCount(6);
  await page.getByRole('link', { name: 'Go to Recommendations' }).click();
  await expect(page).toHaveURL(/\/recommendations$/, { timeout: SLOW });

  // Accept one recommendation and complete one project.
  const recs = recommendationCards(page);
  await expect(recs).toHaveCount(6);
  const accepted = await recs.first().getByLabel('Wording for your resume').inputValue();
  const notAccepted: string[] = [];
  for (let i = 1; i < 6; i++) notAccepted.push(await recs.nth(i).getByLabel('Wording for your resume').inputValue());
  await acceptRecommendation(recs.first());
  const project = projectCards(page).first();
  const title = await projectTitle(project);
  const otherProjects: string[] = [];
  for (const card of (await projectCards(page).all()).slice(1)) otherProjects.push(await projectTitle(card));
  await completeProject(project, 'Built a Python sensor logger.');
  const projectLine = `${title}: Built a Python sensor logger.`;

  // Review and create.
  await page.getByRole('link', { name: 'Go to Review' }).click();
  await expect(page).toHaveURL(/\/review$/, { timeout: SLOW });
  await expect(page.getByTestId('count-rec-accepted').locator('dd')).toHaveText('1');
  await expect(page.getByTestId('count-proj-completed').locator('dd')).toHaveText('1');
  await page.getByRole('button', { name: 'Create Updated Resume' }).click();
  await expect(page).toHaveURL(/\/resume$/, { timeout: SLOW });

  // Preview.
  const added = page.getByTestId('added-item').locator('textarea');
  await expect(added).toHaveCount(2);
  const addedTexts = await added.evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
  expect(addedTexts.sort()).toEqual([accepted, projectLine].sort());

  // Download both: only the approved additions are in them.
  const docx = squash(await docxText((await downloadBytes(page, () => page.getByRole('button', { name: 'Download DOCX' }).click())).bytes));
  const pdf = squash(await pdfText((await downloadBytes(page, () => page.getByRole('button', { name: 'Download PDF' }).click())).bytes));
  for (const content of [docx, pdf]) {
    for (const line of ['Alex Chen', 'Python', 'Weather Dashboard - Built a Python dashboard.', 'IEEE Member', accepted, projectLine]) {
      expect(content).toContain(squash(line));
    }
    for (const title of otherProjects) expect(content).not.toContain(title);
    for (const wording of notAccepted) {
      if (accepted.includes(wording) || projectLine.includes(wording)) continue;
      expect(content).not.toContain(squash(wording));
    }
  }

  // Delete.
  await deleteMyData(page);
  await page.reload();
  await expect(uploadCard(page, 'resume').getByText('Not uploaded yet.')).toBeVisible({ timeout: SLOW });
  await page.goto('/resume');
  await expect(page.getByText('No updated resume yet')).toBeVisible({ timeout: SLOW });
});
