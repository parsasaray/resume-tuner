/** Extracted data and Run Analysis availability (TC-003, 004, 007, 010, 016, 017, 018, 019). */
import {
  FIXTURE_TEXT,
  NO_REQUIREMENTS_MESSAGE,
  downloadBytes,
  editResumeEntry,
  expect,
  fixturePath,
  openDocuments,
  pasteJob,
  requirementRow,
  resumeEntry,
  runAnalysisButton,
  test,
  uploadOk,
} from './helpers';
import { readFile } from 'node:fs/promises';

test('TC-003: the five sections appear and Python, Weather Dashboard and Test Intern are separate entries', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  const entries = page.getByTestId('resume-entries');
  for (const heading of ['Education', 'Skills', 'Projects', 'Experience', 'Other']) {
    await expect(entries.getByRole('heading', { name: heading, exact: true, level: 3 })).toBeVisible();
  }
  await expect(resumeEntry(page, 'education', 'B.S. Computer Engineering')).toHaveCount(1);
  await expect(resumeEntry(page, 'skills', 'Python')).toHaveCount(1);
  await expect(resumeEntry(page, 'projects', 'Weather Dashboard - Built a Python dashboard.')).toHaveCount(1);
  await expect(resumeEntry(page, 'experience', 'Test Intern - Automated reports.')).toHaveCount(1);
  await expect(resumeEntry(page, 'other', 'IEEE Member')).toHaveCount(1);
  // Each is its own entry, not one block of text.
  await expect(page.getByTestId('resume-section-projects').getByTestId('resume-entry')).toHaveCount(1);
  await expect(page.getByTestId('resume-section-experience').getByTestId('resume-entry')).toHaveCount(1);
});

test('TC-004: edit Python to Python 3, delete IEEE Member, add C++; the original file is unchanged', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');

  await editResumeEntry(page, 'skills', 'Python', 'Python 3');
  await expect(resumeEntry(page, 'skills', 'Python 3')).toHaveCount(1);

  await page.getByRole('button', { name: 'Delete entry IEEE Member', exact: true }).click();
  await expect(page.getByTestId('resume-section-other').getByText('No entries in this section.')).toBeVisible();

  await page.getByRole('button', { name: 'Add entry to Skills', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add an entry to Skills' });
  await form.getByLabel('Entry text').fill('C++');
  await form.getByRole('button', { name: 'Add entry' }).click();
  await expect(resumeEntry(page, 'skills', 'C++')).toContainText('Added by you');

  // The edits survive a reload.
  await page.reload();
  await expect(resumeEntry(page, 'skills', 'Python 3')).toHaveCount(1);
  await expect(resumeEntry(page, 'skills', 'C++')).toHaveCount(1);
  await expect(resumeEntry(page, 'other', 'IEEE Member')).toHaveCount(0);

  // The stored original is byte-for-byte the uploaded file.
  const { bytes } = await downloadBytes(page, () => page.getByRole('link', { name: 'Download your original resume' }).click());
  expect(bytes.equals(await readFile(fixturePath('resume_A.pdf')))).toBe(true);
});

test('TC-007: every course shows code, title, units, term, grade and the right status', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  const expected: [string, string, string, string, string, string][] = [
    ['CMPE 146', 'Embedded Systems', '3', 'Fall 2026', 'A', 'Completed'],
    ['CMPE 126', 'Data Structures', '3', 'Fall 2026', 'No grade yet', 'In Progress'],
    ['CMPE 140', 'Digital Logic Lab', '1', 'Spring 2026', 'B', 'Completed'],
    ['MATH 30', 'Calculus', '3', 'Spring 2025', 'F', 'Not Credited'],
    ['EE 90', 'Circuits', '3', 'Spring 2025', 'W', 'Not Credited'],
    ['EE 91', 'Circuits II', '3', 'Spring 2025', 'WU', 'Not Credited'],
    ['EE 92', 'Circuits III', '3', 'Spring 2025', 'NC', 'Not Credited'],
  ];
  const rows = page.getByTestId('course-row');
  await expect(rows).toHaveCount(expected.length);
  for (const [i, [code, title, units, term, grade, status]] of expected.entries()) {
    const cells = rows.nth(i).getByRole('cell');
    await expect(cells.nth(0)).toHaveText(code);
    await expect(cells.nth(1)).toHaveText(title);
    await expect(cells.nth(2)).toHaveText(units);
    await expect(cells.nth(3)).toHaveText(term);
    await expect(cells.nth(4)).toContainText(grade);
    await expect(cells.nth(5)).toContainText(status);
    if (status === 'Not Credited') await expect(cells.nth(5)).toContainText('Not used in the analysis');
  }
});

test('TC-010: a blank course code is refused with a message, then the fixed course is saved', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'transcript', 'transcript_A.pdf');

  await page.getByRole('button', { name: 'Add course', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add a course' });
  await form.getByLabel('Course title').fill('Operating Systems');
  await form.getByLabel('Units').fill('3');
  await form.getByLabel('Term').fill('Fall 2026');
  await form.getByLabel('Grade', { exact: true }).fill('B');
  await form.getByRole('button', { name: 'Add course' }).click();

  const error = form.getByTestId('error-notice');
  await expect(error).toBeVisible();
  await expect(error).toContainText(/code/i);
  await expect(page.getByTestId('course-row')).toHaveCount(7);
  // What was typed is kept.
  await expect(form.getByLabel('Course title')).toHaveValue('Operating Systems');

  await form.getByLabel('Course code').fill('CMPE 150');
  await form.getByRole('button', { name: 'Add course' }).click();
  await expect(form).toHaveCount(0);
  const row = page.getByTestId('course-row').filter({ hasText: 'CMPE 150' });
  await expect(row).toContainText('Operating Systems');
  await expect(row).toContainText('Completed');
  await expect(page.getByTestId('course-row')).toHaveCount(8);
});

test('TC-016: edit a requirement and switch its priority, delete one, add one', async ({ page }) => {
  await openDocuments(page);
  await pasteJob(page, FIXTURE_TEXT.job_A);
  await expect(page.getByTestId('requirement-row')).toHaveCount(5);
  await expect(requirementRow(page, 'PCB design')).toContainText('Preferred');

  await page.getByRole('button', { name: 'Edit requirement PCB design', exact: true }).click();
  const edit = page.getByRole('form', { name: 'Edit requirement PCB design' });
  await edit.getByLabel('Requirement', { exact: true }).fill('PCB layout');
  await edit.getByRole('button', { name: 'Save requirement' }).click();
  await expect(requirementRow(page, 'PCB layout')).toContainText('Preferred');

  await page.getByRole('button', { name: 'Make Required: PCB layout', exact: true }).click();
  await expect(requirementRow(page, 'PCB layout')).toContainText('Required');
  await expect(page.getByRole('button', { name: 'Make Preferred: PCB layout', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Delete requirement digital logic', exact: true }).click();
  await expect(requirementRow(page, 'digital logic')).toHaveCount(0);

  await page.getByRole('button', { name: 'Add requirement', exact: true }).click();
  const add = page.getByRole('form', { name: 'Add a requirement' });
  await add.getByLabel('Requirement', { exact: true }).fill('C++');
  await add.getByLabel('Priority').selectOption('REQUIRED');
  await add.getByRole('button', { name: 'Add requirement' }).click();
  await expect(requirementRow(page, 'C++')).toContainText('Required');
  await expect(page.getByTestId('requirement-row')).toHaveCount(5);

  await page.reload();
  await expect(requirementRow(page, 'PCB layout')).toContainText('Required');
  await expect(requirementRow(page, 'C++')).toContainText('Required');
  await expect(requirementRow(page, 'digital logic')).toHaveCount(0);
});

test('TC-017: deleting every requirement shows the no-requirements message and Run Analysis is unavailable', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await pasteJob(page, FIXTURE_TEXT.job_A);
  await expect(runAnalysisButton(page)).toBeEnabled();

  for (const text of ['Python', 'embedded development', 'digital logic', 'data structures', 'PCB design']) {
    await page.getByRole('button', { name: `Delete requirement ${text}`, exact: true }).click();
    await expect(requirementRow(page, text)).toHaveCount(0);
  }
  await expect(page.getByTestId('no-requirements')).toHaveText(NO_REQUIREMENTS_MESSAGE);
  await expect(runAnalysisButton(page)).toBeDisabled();
  await expect(page.getByTestId('readiness-message')).toHaveText(NO_REQUIREMENTS_MESSAGE);
});

test('TC-018: job_empty warns that no requirements were found; adding Python makes Run Analysis available', async ({ page }) => {
  await openDocuments(page);
  await uploadOk(page, 'resume', 'resume_A.pdf');
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await uploadOk(page, 'job-posting', 'job_empty.txt');

  await expect(page.getByTestId('no-requirements')).toHaveText(NO_REQUIREMENTS_MESSAGE);
  await expect(runAnalysisButton(page)).toBeDisabled();
  await expect(page.getByTestId('readiness-message')).toHaveText(NO_REQUIREMENTS_MESSAGE);

  await page.getByRole('button', { name: 'Add requirement', exact: true }).click();
  const add = page.getByRole('form', { name: 'Add a requirement' });
  await add.getByLabel('Requirement', { exact: true }).fill('Python');
  await add.getByRole('button', { name: 'Add requirement' }).click();
  await expect(requirementRow(page, 'Python')).toContainText('Required');
  await expect(page.getByTestId('no-requirements')).toHaveCount(0);
  await expect(runAnalysisButton(page)).toBeEnabled();
});

test('TC-019: Run Analysis is available only with resume, transcript and job posting', async ({ page }) => {
  await openDocuments(page);
  const message = page.getByTestId('readiness-message');

  await expect(runAnalysisButton(page)).toBeDisabled();
  for (const name of ['resume', 'transcript', 'job posting']) await expect(message).toContainText(name);

  await uploadOk(page, 'resume', 'resume_A.pdf');
  await expect(runAnalysisButton(page)).toBeDisabled();
  await expect(message).toContainText('transcript');
  await expect(message).toContainText('job posting');
  await expect(message).not.toContainText('resume');

  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await expect(runAnalysisButton(page)).toBeDisabled();
  await expect(message).toContainText('job posting');
  await expect(message).not.toContainText('transcript');

  await pasteJob(page, FIXTURE_TEXT.job_A);
  await expect(runAnalysisButton(page)).toBeEnabled();
  await expect(message).toHaveText('Everything is in place. You can run the analysis.');
});
