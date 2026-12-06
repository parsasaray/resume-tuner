import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/client/api';
import { errors } from '@/lib/errors';
import { MAX_FILE_BYTES, MAX_JOB_TEXT_CHARS } from '@/lib/types';
import DocumentsPage from '@/app/page';
import { doc, makeWorkspace } from './fixtures';

const mocks = vi.hoisted(() => ({
  useWorkspace: vi.fn(),
  refreshAll: vi.fn(),
  push: vi.fn(),
  api: {
    uploadResume: vi.fn(),
    uploadTranscript: vi.fn(),
    uploadJobFile: vi.fn(),
    pasteJobText: vi.fn(),
  },
}));

vi.mock('@/lib/client/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client/api')>();
  return { ...actual, api: mocks.api };
});
vi.mock('@/lib/client/hooks', () => ({ useWorkspace: mocks.useWorkspace, refreshAll: mocks.refreshAll }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/' }));

function setWorkspace(workspace = makeWorkspace()) {
  mocks.useWorkspace.mockReturnValue({ workspace, error: undefined, isLoading: false, refresh: vi.fn() });
}

function pdf(name: string, size?: number) {
  const file = new File(['%PDF-1.4'], name, { type: 'application/pdf' });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  return file;
}

const card = (id: string) => screen.getByTestId(`upload-card-${id}`);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refreshAll.mockResolvedValue([]);
  setWorkspace();
});

describe('upload cards', () => {
  it('shows nothing yet for missing documents, with type hints and accept attributes', () => {
    setWorkspace(makeWorkspace({ documents: { resume: null, transcript: null, job: null }, job: null }));
    render(<DocumentsPage />);
    const resume = card('resume');
    expect(within(resume).getByText('Nothing yet')).toBeInTheDocument();
    expect(within(resume).getByLabelText(/choose a file/i)).toHaveAttribute('accept', expect.stringContaining('.docx'));
    expect(within(card('transcript')).getByLabelText(/choose a file/i)).toHaveAttribute('accept', '.pdf,application/pdf');
    expect(within(card('job-posting')).getByLabelText(/choose a file/i)).toHaveAttribute(
      'accept',
      expect.stringContaining('.txt'),
    );
  });

  it('shows an uploaded document with its name and Replace file', () => {
    render(<DocumentsPage />);
    const resume = card('resume');
    expect(within(resume).getByText('Uploaded')).toBeInTheDocument();
    expect(within(resume).getByText('resume_A.pdf')).toBeInTheDocument();
    expect(within(resume).getByLabelText(/replace file/i)).toBeInTheDocument();
  });

  it('uploads a resume, then refreshes all data', async () => {
    const user = userEvent.setup();
    mocks.api.uploadResume.mockResolvedValue({ document: doc('RESUME', 'new.pdf'), entries: [] });
    render(<DocumentsPage />);
    const file = pdf('new.pdf');
    await user.upload(within(card('resume')).getByLabelText(/replace file/i), file);
    expect(mocks.api.uploadResume).toHaveBeenCalledWith(file);
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
    expect(await screen.findByText('Your resume was saved.')).toBeInTheDocument();
  });

  it('shows the uploading state while the request runs', async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    mocks.api.uploadTranscript.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<DocumentsPage />);
    await user.upload(within(card('transcript')).getByLabelText(/replace file/i), pdf('t2.pdf'));
    const transcript = card('transcript');
    expect(within(transcript).getByText('Uploading')).toBeInTheDocument();
    expect(within(transcript).getByText('t2.pdf')).toBeInTheDocument();
    finish({});
    await waitFor(() => expect(within(transcript).queryByText('Uploading')).not.toBeInTheDocument());
  });

  it.each([
    ['wrong type', errors.wrongFileType('RESUME', 'image.pdf')],
    ['empty file', errors.emptyFile('RESUME')],
    ['unreadable', errors.unreadableFile('RESUME')],
    ['scanned image', errors.noTextFound('RESUME')],
    ['too large on the server', errors.fileTooLarge('RESUME')],
  ])('shows the %s error and keeps the earlier resume', async (_name, appError) => {
    const user = userEvent.setup();
    mocks.api.uploadResume.mockRejectedValue(new ApiError(appError.toBody(), appError.status));
    render(<DocumentsPage />);
    await user.upload(within(card('resume')).getByLabelText(/replace file/i), pdf('bad.pdf'));
    const resume = card('resume');
    const notice = await within(resume).findByTestId('error-notice');
    expect(notice).toHaveTextContent(appError.message);
    expect(notice).toHaveTextContent(appError.action);
    expect(resume.className).toContain('border-red-700');
    // FR-2: the accepted document is still shown.
    expect(within(resume).getByText('resume_A.pdf')).toBeInTheDocument();
    expect(within(resume).getByLabelText(/replace file/i)).toBeInTheDocument();
    expect(mocks.refreshAll).not.toHaveBeenCalled();
  });

  it('shows a network error when the server cannot be reached', async () => {
    const user = userEvent.setup();
    mocks.api.uploadTranscript.mockRejectedValue(new TypeError('fetch failed'));
    render(<DocumentsPage />);
    await user.upload(within(card('transcript')).getByLabelText(/replace file/i), pdf('t.pdf'));
    expect(await within(card('transcript')).findByText("We couldn't reach Resume Tuner.")).toBeInTheDocument();
    expect(within(card('transcript')).getByText('transcript_A.pdf')).toBeInTheDocument();
  });

  it('refuses a file over 10 MiB in the browser without uploading', async () => {
    const user = userEvent.setup();
    render(<DocumentsPage />);
    await user.upload(within(card('transcript')).getByLabelText(/replace file/i), pdf('big.pdf', MAX_FILE_BYTES + 1));
    expect(mocks.api.uploadTranscript).not.toHaveBeenCalled();
    const expected = errors.fileTooLarge('TRANSCRIPT').toBody();
    const notice = within(card('transcript')).getByTestId('error-notice');
    expect(notice).toHaveTextContent(expected.message);
    expect(notice).toHaveTextContent(expected.action);
    expect(within(card('transcript')).getByText('transcript_A.pdf')).toBeInTheDocument();
  });

  it('sends a file of exactly 10 MiB', async () => {
    const user = userEvent.setup();
    mocks.api.uploadResume.mockResolvedValue({});
    render(<DocumentsPage />);
    await user.upload(within(card('resume')).getByLabelText(/replace file/i), pdf('edge.pdf', MAX_FILE_BYTES));
    expect(mocks.api.uploadResume).toHaveBeenCalled();
  });

  it('uploads the job posting as a file', async () => {
    const user = userEvent.setup();
    mocks.api.uploadJobFile.mockResolvedValue({});
    render(<DocumentsPage />);
    const file = new File(['Job title: X'], 'job.txt', { type: 'text/plain' });
    await user.upload(within(card('job-posting')).getByLabelText(/replace file/i), file);
    expect(mocks.api.uploadJobFile).toHaveBeenCalledWith(file);
  });
});

describe('job posting paste mode', () => {
  async function openPaste() {
    const user = userEvent.setup();
    render(<DocumentsPage />);
    await user.click(within(card('job-posting')).getByLabelText('Paste text'));
    return { user, textarea: within(card('job-posting')).getByLabelText('Job posting text') };
  }

  it('disables Save until text is pasted, with the reason shown', async () => {
    await openPaste();
    const save = screen.getByRole('button', { name: 'Save job posting text' });
    expect(save).toBeDisabled();
    expect(screen.getByTestId('paste-disabled-reason')).toHaveTextContent('Paste the job posting text to save it.');
  });

  it('accepts exactly 20,000 characters and saves them', async () => {
    const { user, textarea } = await openPaste();
    mocks.api.pasteJobText.mockResolvedValue({});
    const text = 'a'.repeat(MAX_JOB_TEXT_CHARS);
    await user.click(textarea);
    await user.paste(text);
    expect(screen.getByTestId('char-count')).toHaveTextContent('20,000 / 20,000 characters');
    const save = screen.getByRole('button', { name: 'Save job posting text' });
    expect(save).toBeEnabled();
    await user.click(save);
    expect(mocks.api.pasteJobText).toHaveBeenCalledWith(text);
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
  });

  it('blocks 20,001 characters with the limit explained', async () => {
    const { user, textarea } = await openPaste();
    await user.click(textarea);
    await user.paste('a'.repeat(MAX_JOB_TEXT_CHARS + 1));
    expect(screen.getByTestId('char-count')).toHaveTextContent('20,001 / 20,000 characters');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Save job posting text' })).toBeDisabled();
    expect(screen.getByTestId('paste-disabled-reason')).toHaveTextContent('over the 20,000-character limit');
  });

  it('shows a server error for pasted text and keeps the earlier posting', async () => {
    const { user, textarea } = await openPaste();
    const appError = errors.jobTextEmpty();
    mocks.api.pasteJobText.mockRejectedValue(new ApiError(appError.toBody(), 400));
    await user.type(textarea, '   x');
    await user.click(screen.getByRole('button', { name: 'Save job posting text' }));
    expect(await within(card('job-posting')).findByText(appError.message)).toBeInTheDocument();
    expect(within(card('job-posting')).getByText('job_A.txt')).toBeInTheDocument();
    expect(textarea).toHaveValue('   x');
  });
});

describe('job posting saved as pasted text', () => {
  function pastedWorkspace() {
    const job = { ...doc('JOB_POSTING', null, 'PASTE'), mimeType: 'text/plain', textLength: 1234 };
    return makeWorkspace({ documents: { ...makeWorkspace().documents, job } });
  }

  it('says the pasted text is saved with its length instead of showing an empty box', () => {
    setWorkspace(pastedWorkspace());
    render(<DocumentsPage />);
    const jobCard = card('job-posting');
    expect(within(jobCard).getByLabelText('Paste text')).toBeChecked();
    expect(within(jobCard).getByTestId('saved-paste')).toHaveTextContent('Saved: pasted text, 1,234 characters');
    expect(within(jobCard).queryByLabelText('Job posting text')).not.toBeInTheDocument();
    expect(within(jobCard).queryByText(/0 \/ 20,000 characters/)).not.toBeInTheDocument();
    // The upload-or-paste choice is still there.
    expect(within(jobCard).getByLabelText('Upload a file')).toBeInTheDocument();
  });

  it('Replace text opens an empty box with a live count; Keep saved text closes it; a save closes it', async () => {
    setWorkspace(pastedWorkspace());
    const user = userEvent.setup();
    render(<DocumentsPage />);
    const jobCard = card('job-posting');
    await user.click(within(jobCard).getByRole('button', { name: 'Replace text' }));
    const textarea = within(jobCard).getByLabelText('Job posting text');
    expect(textarea).toHaveValue('');
    expect(textarea).toHaveFocus();
    await user.type(textarea, 'abc');
    expect(within(jobCard).getByTestId('char-count')).toHaveTextContent('3 / 20,000 characters');

    await user.click(within(jobCard).getByRole('button', { name: 'Keep saved text' }));
    expect(within(jobCard).getByTestId('saved-paste')).toBeInTheDocument();
    expect(mocks.api.pasteJobText).not.toHaveBeenCalled();

    mocks.api.pasteJobText.mockResolvedValue({});
    await user.click(within(jobCard).getByRole('button', { name: 'Replace text' }));
    await user.type(within(jobCard).getByLabelText('Job posting text'), 'New posting');
    await user.click(within(jobCard).getByRole('button', { name: 'Save job posting text' }));
    expect(mocks.api.pasteJobText).toHaveBeenCalledWith('New posting');
    expect(await within(jobCard).findByTestId('saved-paste')).toBeInTheDocument();
  });
});

describe('workspace loading and errors', () => {
  it('shows a loading state', () => {
    mocks.useWorkspace.mockReturnValue({ workspace: undefined, error: undefined, isLoading: true, refresh: vi.fn() });
    render(<DocumentsPage />);
    expect(screen.getByText('Loading your documents')).toBeInTheDocument();
  });

  it('shows the error with a retry', async () => {
    const refresh = vi.fn();
    const appError = errors.noSession();
    mocks.useWorkspace.mockReturnValue({
      workspace: undefined,
      error: new ApiError(appError.toBody(), 401),
      isLoading: false,
      refresh,
    });
    render(<DocumentsPage />);
    expect(screen.getByText(appError.message)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(refresh).toHaveBeenCalled();
  });
});
