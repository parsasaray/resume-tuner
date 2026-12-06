import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/client/api';
import { errors } from '@/lib/errors';
import { STALE_LABEL, STALE_MESSAGE, type AnalysisSummaryDTO, type ReadinessDTO } from '@/lib/types';
import DocumentsPage from '@/app/page';
import { makeWorkspace } from './fixtures';

const mocks = vi.hoisted(() => ({
  useWorkspace: vi.fn(),
  refreshAll: vi.fn(),
  push: vi.fn(),
  api: { startAnalysis: vi.fn() },
}));

vi.mock('@/lib/client/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client/api')>();
  return { ...actual, api: mocks.api };
});
vi.mock('@/lib/client/hooks', () => ({ useWorkspace: mocks.useWorkspace, refreshAll: mocks.refreshAll }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/' }));

function renderWith(readiness: ReadinessDTO, analysis: AnalysisSummaryDTO | null = null) {
  mocks.useWorkspace.mockReturnValue({
    workspace: makeWorkspace({ readiness, analysis }),
    error: undefined,
    isLoading: false,
    refresh: vi.fn(),
  });
  render(<DocumentsPage />);
}

const runButton = () => screen.getByRole('button', { name: 'Run Analysis' });

function summary(overrides: Partial<AnalysisSummaryDTO> = {}): AnalysisSummaryDTO {
  return {
    id: 'a1',
    status: 'COMPLETED',
    stale: false,
    startedAt: '2026-11-01T00:00:00.000Z',
    completedAt: '2026-11-01T00:00:05.000Z',
    error: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refreshAll.mockResolvedValue([]);
});

describe('Run Analysis (FR-14)', () => {
  it.each<[string, ReadinessDTO]>([
    ['no documents', { canRun: false, missing: ['RESUME', 'TRANSCRIPT', 'JOB_POSTING'], message: 'Upload your resume, transcript and job posting to run the analysis.' }],
    ['resume only', { canRun: false, missing: ['TRANSCRIPT', 'JOB_POSTING'], message: 'Upload your transcript and job posting to run the analysis.' }],
    ['no job posting', { canRun: false, missing: ['JOB_POSTING'], message: 'Add the job posting to run the analysis.' }],
    ['no requirements', { canRun: false, missing: ['REQUIREMENTS'], message: 'Add at least one requirement to run the analysis.' }],
  ])('is disabled with the readiness message when %s', (_name, readiness) => {
    renderWith(readiness);
    expect(runButton()).toBeDisabled();
    const message = screen.getByTestId('readiness-message');
    expect(message).toHaveTextContent(readiness.message);
    expect(runButton()).toHaveAttribute('aria-describedby', message.id);
  });

  it('is enabled when ready, starts the analysis once and opens the Analysis step', async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    mocks.api.startAnalysis.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderWith({ canRun: true, missing: [], message: 'Ready to run the analysis.' });
    expect(runButton()).toBeEnabled();
    expect(screen.getByTestId('readiness-message')).toHaveTextContent('Ready to run the analysis.');

    await user.dblClick(runButton());
    await user.click(runButton());
    expect(mocks.api.startAnalysis).toHaveBeenCalledTimes(1);
    finish({ analysis: {} });
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/analysis'));
    expect(mocks.refreshAll).toHaveBeenCalled();
  });

  it('shows an error from the server and allows another try', async () => {
    const user = userEvent.setup();
    const appError = errors.analysisNotReady('the job posting has no requirements.');
    mocks.api.startAnalysis.mockRejectedValueOnce(new ApiError(appError.toBody(), 409)).mockResolvedValueOnce({});
    renderWith({ canRun: true, missing: [], message: 'Ready to run the analysis.' });
    await user.click(runButton());
    expect(await screen.findByText(appError.message)).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(runButton());
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/analysis'));
  });
});

describe('existing analysis', () => {
  const ready: ReadinessDTO = { canRun: true, missing: [], message: 'Ready to run the analysis.' };

  it('says results already exist', () => {
    renderWith(ready, summary());
    expect(screen.getByTestId('analysis-note')).toHaveTextContent('You already have analysis results.');
  });

  it('marks stale results Out of Date and says running again updates them', () => {
    renderWith(ready, summary({ stale: true }));
    const note = screen.getByTestId('analysis-note');
    expect(note).toHaveTextContent(STALE_LABEL);
    expect(note).toHaveTextContent(STALE_MESSAGE);
    expect(note).toHaveTextContent('Running the analysis again will update them.');
  });

  it('says when an analysis is running', () => {
    renderWith(ready, summary({ status: 'COMPARING', completedAt: null }));
    expect(screen.getByTestId('analysis-note')).toHaveTextContent('An analysis is running now.');
  });
});
