import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STALE_MESSAGE, type AnalysisDTO, type ProjectIdeaDTO, type RecommendationDTO } from '@/lib/types';
import { makeAnalysis, makeUpdatedResume } from './fixtures';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/review',
}));

const apiMock = vi.hoisted(() => ({ createUpdatedResume: vi.fn() }));
vi.mock('@/lib/client/api', () => ({
  api: apiMock,
  toErrorBody: (error: unknown) =>
    error && typeof error === 'object' && 'message' in error
      ? { code: 'X', message: String((error as { message: string }).message), action: 'Try again.' }
      : { code: 'NETWORK', message: 'Network problem.', action: 'Try again.' },
  DOWNLOAD_URLS: { docx: '/api/updated-resume/docx', pdf: '/api/updated-resume/pdf' },
}));

const hookState = vi.hoisted(() => ({
  analysis: null as AnalysisDTO | null,
  isLoading: false,
  refresh: vi.fn(),
  setUpdatedResume: vi.fn(),
}));
vi.mock('@/lib/client/hooks', () => ({
  useAnalysis: () => ({
    analysis: hookState.analysis,
    error: undefined,
    isLoading: hookState.isLoading,
    refresh: hookState.refresh,
    set: vi.fn(),
  }),
  useUpdatedResume: () => ({
    updatedResume: null,
    error: undefined,
    isLoading: false,
    refresh: vi.fn(),
    set: hookState.setUpdatedResume,
  }),
  isRunning: (a: AnalysisDTO | null) =>
    !!a && ['QUEUED', 'COMPARING', 'IDENTIFYING_GAPS', 'GENERATING_RECOMMENDATIONS', 'GENERATING_PROJECTS'].includes(a.status),
  refreshAll: vi.fn(),
}));

// The cards belong to the recommendations area; stand-ins expose the same props.
vi.mock('@/components/recommendations/RecommendationCard', () => ({
  RecommendationCard: (props: {
    recommendation: RecommendationDTO;
    disabledReason?: string | null;
    onChange: (next: RecommendationDTO) => void;
  }) => (
    <div data-testid="rec-card">
      <span>{props.recommendation.itemName}</span>
      {props.disabledReason ? <span>Disabled: {props.disabledReason}</span> : null}
      <button type="button" onClick={() => props.onChange({ ...props.recommendation, status: 'ACCEPTED' })}>
        Change {props.recommendation.id}
      </button>
    </div>
  ),
}));
vi.mock('@/components/recommendations/ProjectIdeaCard', () => ({
  ProjectIdeaCard: (props: {
    project: ProjectIdeaDTO;
    disabledReason?: string | null;
    onChange: (next: ProjectIdeaDTO) => void;
  }) => (
    <div data-testid="project-card">
      <span>{props.project.title}</span>
      <button type="button" onClick={() => props.onChange({ ...props.project, status: 'PLANNED' })}>
        Change {props.project.id}
      </button>
    </div>
  ),
}));

import { ReviewScreen } from '@/components/review/ReviewScreen';

beforeEach(() => {
  vi.clearAllMocks();
  hookState.analysis = makeAnalysis();
  hookState.isLoading = false;
});

describe('ReviewScreen', () => {
  it('shows all seven counts with labels (FR-35)', () => {
    render(<ReviewScreen />);
    const expected: [string, string, string][] = [
      ['count-rec-pending', 'Pending', '3'],
      ['count-rec-accepted', 'Accepted', '2'],
      ['count-rec-rejected', 'Rejected', '1'],
      ['count-proj-pending', 'Pending', '4'],
      ['count-proj-planned', 'Planned', '5'],
      ['count-proj-rejected', 'Rejected', '6'],
      ['count-proj-completed', 'Completed', '7'],
    ];
    for (const [testId, label, value] of expected) {
      const tile = screen.getByTestId(testId);
      expect(tile).toHaveTextContent(label);
      expect(tile).toHaveTextContent(value);
    }
  });

  it('lists every recommendation and project idea', () => {
    render(<ReviewScreen />);
    expect(screen.getAllByTestId('rec-card')).toHaveLength(3);
    expect(screen.getAllByTestId('project-card')).toHaveLength(2);
  });

  it('refreshes the analysis after a status change so the counts update', async () => {
    render(<ReviewScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Change rec-2' }));
    await userEvent.click(screen.getByRole('button', { name: 'Change proj-1' }));
    expect(hookState.refresh).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('review-live')).toHaveTextContent('Project idea updated.');
  });

  it('disables Create Updated Resume with the reason when nothing is approved (FR-36)', () => {
    hookState.analysis = makeAnalysis({ canCreateResume: false });
    render(<ReviewScreen />);
    const button = screen.getByRole('button', { name: 'Create Updated Resume' });
    expect(button).toBeDisabled();
    expect(screen.getByTestId('create-resume-reason')).toHaveTextContent(
      'Accept at least one recommendation or mark one project idea as Completed first.',
    );
  });

  it('enables Create Updated Resume when something is approved and says what is included', () => {
    render(<ReviewScreen />);
    expect(screen.getByRole('button', { name: 'Create Updated Resume' })).toBeEnabled();
    expect(screen.queryByTestId('create-resume-reason')).not.toBeInTheDocument();
    const panel = screen.getByTestId('create-resume-panel');
    expect(panel).toHaveTextContent('2 Accepted recommendations and 7 Completed project ideas');
    expect(panel).toHaveTextContent('Left out: Pending and Rejected recommendations');
    expect(panel).toHaveTextContent('Planned');
  });

  it('creates the resume and opens the preview', async () => {
    const updatedResume = makeUpdatedResume();
    apiMock.createUpdatedResume.mockResolvedValue({ updatedResume });
    render(<ReviewScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Create Updated Resume' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/resume'));
    expect(apiMock.createUpdatedResume).toHaveBeenCalledTimes(1);
    expect(hookState.setUpdatedResume).toHaveBeenCalledWith(updatedResume);
  });

  it('shows the error and stays on the page when creating fails', async () => {
    apiMock.createUpdatedResume.mockRejectedValue(new Error('Nothing is approved yet.'));
    render(<ReviewScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Create Updated Resume' }));
    expect(await screen.findByTestId('error-notice')).toHaveTextContent('Nothing is approved yet.');
    expect(push).not.toHaveBeenCalled();
  });

  it('is read-only with the stale message when the analysis is out of date', () => {
    hookState.analysis = makeAnalysis({ stale: true, canCreateResume: false });
    render(<ReviewScreen />);
    expect(screen.getByRole('button', { name: 'Create Updated Resume' })).toBeDisabled();
    expect(screen.getByTestId('create-resume-reason')).toHaveTextContent(STALE_MESSAGE);
    expect(screen.getAllByText(`Disabled: ${STALE_MESSAGE}`)).toHaveLength(3);
  });

  it('points to Documents when there is no analysis', () => {
    hookState.analysis = null;
    render(<ReviewScreen />);
    expect(screen.getByText('Nothing to review yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Documents' })).toHaveAttribute('href', '/');
  });

  it('points to Analysis while the analysis is running', () => {
    hookState.analysis = makeAnalysis({ status: 'COMPARING' });
    render(<ReviewScreen />);
    expect(screen.getByText('The analysis is still running.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See progress' })).toHaveAttribute('href', '/analysis');
  });

  it('shows the failure with a link back to Analysis', () => {
    hookState.analysis = makeAnalysis({
      status: 'FAILED',
      error: { code: 'AI', message: 'The analysis took too long.', action: 'Retry the analysis.' },
    });
    render(<ReviewScreen />);
    expect(screen.getByTestId('error-notice')).toHaveTextContent('The analysis took too long.');
    expect(screen.getByRole('link', { name: 'Go to Analysis' })).toHaveAttribute('href', '/analysis');
  });

  it('shows a loading state', () => {
    hookState.isLoading = true;
    render(<ReviewScreen />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading your review');
  });
});
