import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalysisScreen } from '@/components/analysis/AnalysisScreen';
import { api } from '@/lib/client/api';
import { useAnalysis } from '@/lib/client/hooks';
import { NOTHING_MISSING_MESSAGE, type AnalysisDTO } from '@/lib/types';
import { RUNNING_STEPS, makeAnalysis } from './fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/analysis',
}));

vi.mock('@/lib/client/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client/api')>();
  return { ...actual, api: { startAnalysis: vi.fn() } };
});

vi.mock('@/lib/client/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client/hooks')>();
  return { ...actual, useAnalysis: vi.fn(), refreshAll: vi.fn() };
});

const set = vi.fn();
const refresh = vi.fn();

function withAnalysis(analysis: AnalysisDTO | null) {
  vi.mocked(useAnalysis).mockReturnValue({ analysis, error: undefined, isLoading: false, refresh, set });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AnalysisScreen', () => {
  it('points to Documents when there is no analysis', () => {
    withAnalysis(null);
    render(<AnalysisScreen />);
    expect(screen.getByText('No analysis yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Documents' })).toHaveAttribute('href', '/');
  });

  it('shows a progress bar and one row per step with its state in text', () => {
    withAnalysis(makeAnalysis({ status: 'IDENTIFYING_GAPS', completedAt: null, steps: RUNNING_STEPS }));
    render(<AnalysisScreen />);
    expect(screen.getByRole('progressbar', { name: 'Analysis progress' })).toHaveAttribute('aria-valuenow', '38');
    const region = screen.getByTestId('analysis-progress');
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    const rows = within(region).getAllByTestId('progress-row');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('Comparing qualificationsDone');
    expect(rows[1]).toHaveTextContent('Identifying gapsIn progress');
    expect(rows[2]).toHaveTextContent('Generating recommendationsWaiting');
    expect(rows[3]).toHaveTextContent('Suggesting project ideasWaiting');
  });

  it('shows the results in place when the polled analysis completes', () => {
    withAnalysis(makeAnalysis({ status: 'COMPARING', steps: RUNNING_STEPS }));
    const { rerender } = render(<AnalysisScreen />);
    expect(screen.queryByTestId('analysis-results')).not.toBeInTheDocument();
    withAnalysis(makeAnalysis());
    rerender(<AnalysisScreen />);
    expect(screen.getByTestId('analysis-results')).toBeInTheDocument();
    expect(screen.getByText('The analysis is complete. Results are shown below.')).toBeInTheDocument();
  });

  it('shows the failure with Retry, which starts a new run (FR-19)', async () => {
    const failed = makeAnalysis({
      status: 'FAILED',
      error: { code: 'AI_TIMEOUT', message: 'The analysis took too long.', action: 'Select Retry to try again.' },
    });
    withAnalysis(failed);
    const running = makeAnalysis({ status: 'QUEUED', steps: RUNNING_STEPS });
    vi.mocked(api.startAnalysis).mockResolvedValue({ analysis: running });
    render(<AnalysisScreen />);

    expect(screen.getByRole('alert')).toHaveTextContent('The analysis took too long.');
    expect(screen.getByText(/uploaded documents are still here/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(api.startAnalysis).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(running);
  });

  it('shows an error when Retry itself fails', async () => {
    withAnalysis(makeAnalysis({ status: 'FAILED', error: null }));
    const { ApiError } = await import('@/lib/client/api');
    vi.mocked(api.startAnalysis).mockRejectedValue(
      new ApiError({ code: 'ANALYSIS_NOT_READY', message: 'Add a job posting first.', action: 'Go to Documents.' }, 409),
    );
    render(<AnalysisScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Add a job posting first.')).toBeInTheDocument();
  });

  it('shows the Required and Preferred summary counts (FR-18)', () => {
    withAnalysis(makeAnalysis());
    render(<AnalysisScreen />);
    const required = screen.getByTestId('summary-required');
    expect(within(required).getByTestId('count-ON_RESUME')).toHaveTextContent('1');
    expect(within(required).getByTestId('count-TRANSCRIPT_ONLY')).toHaveTextContent('2');
    expect(within(required).getByTestId('count-NOT_FOUND')).toHaveTextContent('0');
    const preferred = screen.getByTestId('summary-preferred');
    expect(within(preferred).getByTestId('count-ON_RESUME')).toHaveTextContent('0');
    expect(within(preferred).getByTestId('count-TRANSCRIPT_ONLY')).toHaveTextContent('1');
    expect(within(preferred).getByTestId('count-NOT_FOUND')).toHaveTextContent('1');
  });

  it('filters the results by each status with counts and aria-pressed', async () => {
    withAnalysis(makeAnalysis());
    render(<AnalysisScreen />);
    const all = screen.getByRole('button', { name: 'All (5)' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByTestId('match-result')).toHaveLength(5);

    const cases = [
      { name: 'On Resume (1)', texts: ['Python'] },
      { name: 'Transcript Only (3)', texts: ['embedded development', 'digital logic', 'data structures'] },
      { name: 'Not Found (1)', texts: ['PCB design'] },
    ];
    for (const { name, texts } of cases) {
      const button = screen.getByRole('button', { name });
      await userEvent.click(button);
      expect(button).toHaveAttribute('aria-pressed', 'true');
      expect(all).toHaveAttribute('aria-pressed', 'false');
      const rows = screen.getAllByTestId('match-result');
      expect(rows.map((row) => row.querySelector('span')?.textContent)).toEqual(texts);
    }
    await userEvent.click(all);
    expect(screen.getAllByTestId('match-result')).toHaveLength(5);
  });

  it('shows requirement, priority, status, evidence and reason for each result (FR-17)', () => {
    withAnalysis(makeAnalysis());
    render(<AnalysisScreen />);
    const [python] = screen.getAllByTestId('match-result');
    expect(python).toHaveTextContent('Python');
    expect(python).toHaveTextContent('Required');
    expect(python).toHaveTextContent('On Resume');
    expect(python).toHaveTextContent('Evidence: Python');
    expect(python).toHaveTextContent('Your resume lists "Python" under Skills.');
    const pcb = screen.getAllByTestId('match-result')[4];
    expect(pcb).toHaveTextContent('Evidence: None found in your documents');
  });

  it('lists missing items with type, supporting course and requirements (FR-21)', () => {
    withAnalysis(makeAnalysis());
    render(<AnalysisScreen />);
    const items = screen.getAllByTestId('missing-item');
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveTextContent('CMPE 140 Digital Logic Lab');
    expect(items[1]).toHaveTextContent('Lab or Project Course');
    expect(items[1]).toHaveTextContent('Supporting course: CMPE 140 Digital Logic Lab');
    expect(items[1]).toHaveTextContent('Requirements supported: digital logic');
    expect(items[2]).toHaveTextContent('Skill');
    expect(screen.queryByText(NOTHING_MISSING_MESSAGE)).not.toBeInTheDocument();
  });

  it('says the resume already covers the transcript when nothing is missing (FR-23)', () => {
    withAnalysis(makeAnalysis({ missingItems: [], nothingMissing: true, recommendations: [] }));
    render(<AnalysisScreen />);
    expect(screen.getByTestId('nothing-missing')).toHaveTextContent(NOTHING_MISSING_MESSAGE);
    expect(screen.queryAllByTestId('missing-item')).toHaveLength(0);
  });

  it('lists Not Found gaps separately and says no recommendations are made (FR-22)', () => {
    withAnalysis(makeAnalysis());
    render(<AnalysisScreen />);
    const gaps = screen.getByTestId('gaps');
    expect(within(gaps).getByRole('heading', { name: 'Not found (gaps)' })).toBeInTheDocument();
    expect(within(gaps).getAllByTestId('gap-item')).toHaveLength(1);
    expect(within(gaps).getByTestId('gap-item')).toHaveTextContent('PCB design');
    expect(within(gaps).getByTestId('gaps-note')).toHaveTextContent('makes no recommendations');
  });

  it('links on to Recommendations', () => {
    withAnalysis(makeAnalysis());
    render(<AnalysisScreen />);
    expect(screen.getByRole('link', { name: 'Go to Recommendations' })).toHaveAttribute('href', '/recommendations');
  });

  it('offers Run analysis again when the results are out of date (FR-41)', async () => {
    withAnalysis(makeAnalysis({ stale: true }));
    const running = makeAnalysis({ status: 'QUEUED', steps: RUNNING_STEPS });
    vi.mocked(api.startAnalysis).mockResolvedValue({ analysis: running });
    render(<AnalysisScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Run analysis again' }));
    expect(api.startAnalysis).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(running);
  });

  it('does not offer Run analysis again when the results are current', () => {
    withAnalysis(makeAnalysis());
    render(<AnalysisScreen />);
    expect(screen.queryByRole('button', { name: 'Run analysis again' })).not.toBeInTheDocument();
  });
});
