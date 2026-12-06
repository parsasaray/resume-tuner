/** Uploads (TC-001, TC-002, TC-006, TC-012, TC-013). */
import { makePaddedPdf, makePng } from '../fixtures/helpers';
import {
  FIXTURE_TEXT,
  expect,
  openDocuments,
  pasteJob,
  test,
  uploadCard,
  uploadOk,
  uploadRejected,
} from './helpers';

test.describe('resume uploads', () => {
  test('TC-001: resume_A.pdf and resume_A.docx are each accepted as the single resume', async ({ page }) => {
    await openDocuments(page);
    await uploadOk(page, 'resume', 'resume_A.pdf');
    await expect(page.getByTestId('resume-entries')).toBeVisible();

    await uploadOk(page, 'resume', 'resume_A.docx');
    const card = uploadCard(page, 'resume');
    await expect(card.getByTestId('document-name')).toHaveCount(1);
    await expect(card.getByTestId('document-name')).toHaveText('resume_A.docx');
    // The replacement's entries are the only ones: Python appears once.
    await expect(page.getByTestId('resume-section-skills').getByTestId('resume-entry')).toHaveCount(1);
  });

  test('TC-002: invalid resume files are refused with a reason and the accepted resume stays', async ({ page }) => {
    await openDocuments(page);
    await uploadOk(page, 'resume', 'resume_A.pdf');

    const png = await uploadRejected(page, 'resume', 'image.png', 'resume_A.pdf');
    await expect(png).toContainText('not a supported file type');
    await expect(png).toContainText('Upload the resume as a PDF or DOCX file');

    const empty = await uploadRejected(page, 'resume', 'empty.pdf', 'resume_A.pdf');
    await expect(empty).toContainText('empty');

    const corrupt = await uploadRejected(page, 'resume', 'corrupt.pdf', 'resume_A.pdf');
    await expect(corrupt).toContainText(/could not|couldn.t|unreadable|damaged|read/i);

    const big = await makePaddedPdf(10 * 1024 * 1024 + 1);
    const tooLarge = await uploadRejected(
      page,
      'resume',
      { name: 'big_resume.pdf', mimeType: 'application/pdf', buffer: big },
      'resume_A.pdf',
    );
    await expect(tooLarge).toContainText('larger than the 10 MB limit');
    await expect(tooLarge).toContainText('Your previous resume was kept');

    // The accepted resume's entries are still there.
    await expect(page.getByTestId('resume-section-skills').getByText('Python', { exact: true })).toBeVisible();
  });

  test('TC-002: a resume of exactly 10 MiB is accepted', async ({ page }) => {
    await openDocuments(page);
    const exact = await makePaddedPdf(10 * 1024 * 1024);
    await uploadOk(page, 'resume', { name: 'exact_10mib.pdf', mimeType: 'application/pdf', buffer: exact });
    await expect(page.getByTestId('resume-section-skills').getByText('Python', { exact: true })).toBeVisible();
  });
});

test('TC-006: transcript_A.docx and other bad files are refused for the transcript; the earlier one is kept', async ({
  page,
}) => {
  await openDocuments(page);
  await uploadOk(page, 'transcript', 'transcript_A.pdf');
  await expect(page.getByTestId('course-row')).toHaveCount(7);

  const docx = await uploadRejected(page, 'transcript', 'transcript_A.docx', 'transcript_A.pdf');
  await expect(docx).toContainText('not a supported file type for the transcript');
  await expect(docx).toContainText('Upload the transcript as a PDF file');

  await uploadRejected(page, 'transcript', 'image.png', 'transcript_A.pdf');
  await uploadRejected(page, 'transcript', 'empty.pdf', 'transcript_A.pdf');
  await uploadRejected(page, 'transcript', 'corrupt.pdf', 'transcript_A.pdf');
  const big = await makePaddedPdf(10 * 1024 * 1024 + 1);
  const tooLarge = await uploadRejected(
    page,
    'transcript',
    { name: 'big_transcript.pdf', mimeType: 'application/pdf', buffer: big },
    'transcript_A.pdf',
  );
  await expect(tooLarge).toContainText('larger than the 10 MB limit');
  await expect(page.getByTestId('course-row')).toHaveCount(7);
});

test('TC-012: the job posting is accepted pasted and uploaded as TXT, PDF and DOCX', async ({ page }) => {
  await openDocuments(page);
  const titleField = page.getByTestId('job-editor').getByLabel('Job title');

  await pasteJob(page, FIXTURE_TEXT.job_A);
  await expect(titleField).toHaveValue('Embedded Software Intern');
  await expect(page.getByTestId('requirement-row')).toHaveCount(5);

  for (const file of ['job_A.txt', 'job_A.pdf', 'job_A.docx']) {
    await uploadOk(page, 'job-posting', file);
    await expect(titleField).toHaveValue('Embedded Software Intern');
    await expect(page.getByTestId('job-editor').getByLabel('Company')).toHaveValue('Acme Devices');
    await expect(page.getByTestId('requirement-row')).toHaveCount(5);
  }
});

test('TC-013: 20,000 pasted characters are allowed, 20,001 are blocked with the live count; bad files keep the posting', async ({
  page,
}) => {
  await openDocuments(page);
  await pasteJob(page, FIXTURE_TEXT.job_A);

  const card = uploadCard(page, 'job-posting');
  await card.getByLabel('Paste text', { exact: true }).check();
  // A saved paste is shown as a summary; "Replace text" opens an empty box for new text.
  await card.getByRole('button', { name: 'Replace text' }).click();
  const box = card.getByLabel('Job posting text');
  const save = card.getByRole('button', { name: 'Save job posting text' });

  const filler = `${FIXTURE_TEXT.job_B}\n`;
  const exact = (filler + 'x'.repeat(20_000)).slice(0, 20_000);
  await box.fill(exact);
  await expect(card.getByTestId('char-count')).toHaveText('20,000 / 20,000 characters');
  await expect(save).toBeEnabled();

  await box.fill(`${exact}y`);
  await expect(card.getByTestId('char-count')).toHaveText('20,001 / 20,000 characters');
  await expect(save).toBeDisabled();
  await expect(card.getByTestId('paste-disabled-reason')).toHaveText(
    'The text is over the 20,000-character limit. Shorten it to save.',
  );

  // Back to exactly 20,000: it saves.
  await box.fill(exact);
  await save.click();
  await expect(page.getByTestId('job-editor').getByLabel('Job title')).toHaveValue('Python Intern', { timeout: 30_000 });

  // Bad files show errors; the saved posting stays.
  await uploadRejected(page, 'job-posting', { name: 'picture.png', mimeType: 'image/png', buffer: makePng() }, 'Pasted text');
  await uploadRejected(page, 'job-posting', { name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }, 'Pasted text');
  await uploadRejected(page, 'job-posting', 'corrupt.pdf', 'Pasted text');
  await expect(page.getByTestId('job-editor').getByLabel('Job title')).toHaveValue('Python Intern');
});
