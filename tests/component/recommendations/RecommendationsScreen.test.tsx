import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecommendationsScreen } from '@/components/recommendations/RecommendationsScreen';
import { api } from '@/lib/client/api';
import { useAnalysis } from '@/lib/client/hooks';
import { AI_NOTICE, NOTHING_MISSING_MESSAGE, STALE_MESSAGE, type AnalysisDTO } from '@/lib/types';
import { RUNNING_STEPS, makeAnalysis, makeProject } from '../analysis/fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/recommendations',
}));

vi.mock('@/lib/client/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client/api')>();
  return {
    ...actual,
    api: { regenerateProjects: vi.fn(), updateRecommendation: vi.fn(), updateProject: vi.fn() },
  };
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

describe('RecommendationsScreen', () => {
  it('shows the exact AI notice as a note (FR-40)', () => {
    withAnalysis(makeAnalysis());
    render(<RecommendationsScreen />);
    const notice = screen.getByTestId('ai-notice');
    expect(notice).toHaveAttribute('role', 'note');
    expect(notice).toHaveTextContent(AI_NOTICE);
  });

  it('lists recommendations in rank order and the project ideas', () => {
    withAnalysis(makeAnalysis());
    render(<RecommendationsScreen />);
    const cards = screen.getAllByTestId('recommendation-card');
    expect(within(cards[0]).getByRole('heading')).toHaveTextContent('embedded development');
    expect(within(cards[1]).getByRole('heading')).toHaveTextContent('data structures');
    expect(screen.getAllByTestId('project-card')).toHaveLength(1);
  });

  it('shows the project note when present', () => {
    withAnalysis(makeAnalysis({ projectNote: 'Only 2 project ideas could be based on your courses and this posting.' }));
    render(<RecommendationsScreen />);
    expect(screen.getByTestId('project-note')).toHaveTextContent('Only 2 project ideas');
  });

  it('asks for new project ideas and refreshes (FR-30)', async () => {
    const analysis = makeAnalysis();
    withAnalysis(analysis);
    const fresh = [makeProject({ id: 'proj-9', title: 'Build a logic analyzer' })];
    vi.mocked(api.regenerateProjects).mockResolvedValue({ projectIdeas: fresh, projectNote: null });
    render(<RecommendationsScreen />);
    expect(screen.getByTestId('regenerate-help')).toHaveTextContent(
      'replace only the ideas that are still Pending. Rejected ideas are not suggested again.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'New project ideas' }));
    expect(api.regenerateProjects).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ ...analysis, projectIdeas: fresh, projectNote: null });
    expect(refresh).toHaveBeenCalled();
    expect(await screen.findByText('New project ideas are ready.')).toBeInTheDocument();
  });

  it('disables every action with the stale reason when out of date', () => {
    withAnalysis(makeAnalysis({ stale: true }));
    render(<RecommendationsScreen />);
    expect(screen.getByRole('button', { name: 'New project ideas' })).toBeDisabled();
    expect(screen.getAllByText(STALE_MESSAGE).length).toBeGreaterThanOrEqual(4);
    for (const button of screen.getAllByRole('button', { name: /Accept|Reject|Plan|Mark as completed/ })) {
      expect(button).toBeDisabled();
    }
  });

  it('points to Documents when there is no analysis', () => {
    withAnalysis(null);
    render(<RecommendationsScreen />);
    expect(screen.getByText('No recommendations yet')).toBeInTheDocument();
    expect(screen.getByTestId('ai-notice')).toBeInTheDocument();
  });

  it('shows a loading state', () => {
    vi.mocked(useAnalysis).mockReturnValue({ analysis: null, error: undefined, isLoading: true, refresh, set });
    render(<RecommendationsScreen />);
    expect(screen.getByText('Loading recommendations')).toBeInTheDocument();
  });

  it('says the analysis is still running', () => {
    withAnalysis(makeAnalysis({ status: 'COMPARING', steps: RUNNING_STEPS }));
    render(<RecommendationsScreen />);
    expect(screen.getByText('The analysis is still running')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See progress' })).toHaveAttribute('href', '/analysis');
  });

  it('shows the failure with a way back to Analysis', () => {
    withAnalysis(makeAnalysis({ status: 'FAILED' }));
    render(<RecommendationsScreen />);
    expect(screen.getByRole('alert')).toHaveTextContent('Your uploaded documents are still there.');
    expect(screen.getByRole('link', { name: 'Go to Analysis' })).toHaveAttribute('href', '/analysis');
  });

  it('says nothing is missing when there are no recommendations', () => {
    withAnalysis(makeAnalysis({ recommendations: [], missingItems: [], nothingMissing: true }));
    render(<RecommendationsScreen />);
    expect(screen.getByTestId('no-recommendations')).toHaveTextContent(NOTHING_MISSING_MESSAGE);
  });
});
