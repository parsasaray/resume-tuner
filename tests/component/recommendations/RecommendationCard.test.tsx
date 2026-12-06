import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecommendationCard } from '@/components/recommendations/RecommendationCard';
import { ApiError, api } from '@/lib/client/api';
import { ACCEPT_AFFIRMATION, STALE_MESSAGE } from '@/lib/types';
import { makeRecommendation } from '../analysis/fixtures';

vi.mock('@/lib/client/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client/api')>();
  return { ...actual, api: { updateRecommendation: vi.fn() } };
});

const onChange = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
});

function setWording(value: string) {
  fireEvent.change(screen.getByLabelText('Wording for your resume'), { target: { value } });
}

describe('RecommendationCard', () => {
  it('shows type, section, coverage, requirements, evidence and status (FR-26)', () => {
    render(<RecommendationCard recommendation={makeRecommendation()} onChange={onChange} />);
    const card = screen.getByTestId('recommendation-card');
    expect(card).toHaveTextContent('Skill');
    expect(card).toHaveTextContent('Goes under: Skills');
    expect(card).toHaveTextContent('Required · covers 1 requirement');
    expect(card).toHaveTextContent('Requirements covered');
    expect(screen.getByTestId('evidence')).toHaveTextContent('Evidence from your documents');
    expect(screen.getByTestId('evidence')).toHaveTextContent('CMPE 146 Embedded Systems');
    expect(card).toHaveTextContent('Pending');
  });

  it('blocks Accept until the box is checked, then sends the affirmation (FR-32)', async () => {
    const accepted = makeRecommendation({ status: 'ACCEPTED' });
    vi.mocked(api.updateRecommendation).mockResolvedValue({ recommendation: accepted });
    render(<RecommendationCard recommendation={makeRecommendation()} onChange={onChange} />);

    const accept = screen.getByRole('button', { name: 'Accept' });
    expect(accept).toBeDisabled();
    expect(screen.getByTestId('accept-reason')).toHaveTextContent(ACCEPT_AFFIRMATION);

    await userEvent.click(screen.getByRole('checkbox', { name: ACCEPT_AFFIRMATION }));
    expect(accept).toBeEnabled();
    expect(screen.queryByTestId('accept-reason')).not.toBeInTheDocument();

    await userEvent.click(accept);
    expect(api.updateRecommendation).toHaveBeenCalledWith('rec-1', { status: 'ACCEPTED', affirmed: true });
    expect(onChange).toHaveBeenCalledWith(accepted);
    expect(await screen.findByText('Recommendation accepted.')).toBeInTheDocument();
  });

  it('blocks Accept while the wording has an unsaved edit, and says why (FR-33)', async () => {
    render(<RecommendationCard recommendation={makeRecommendation()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('checkbox', { name: ACCEPT_AFFIRMATION }));
    const accept = screen.getByRole('button', { name: 'Accept' });
    expect(accept).toBeEnabled();

    setWording('My edited wording');
    expect(accept).toBeDisabled();
    expect(screen.getByTestId('accept-unsaved-reason')).toHaveTextContent('Save or undo your wording change first.');
    await userEvent.click(accept);
    expect(api.updateRecommendation).not.toHaveBeenCalled();

    // Undoing the edit makes Accept available again.
    setWording(makeRecommendation().wording);
    expect(accept).toBeEnabled();
    expect(screen.queryByTestId('accept-unsaved-reason')).not.toBeInTheDocument();
  });

  it('allows 300 characters of wording and blocks 301 (FR-33)', async () => {
    const saved = makeRecommendation({ wording: 'a'.repeat(300) });
    vi.mocked(api.updateRecommendation).mockResolvedValue({ recommendation: saved });
    render(<RecommendationCard recommendation={makeRecommendation()} onChange={onChange} />);
    const save = screen.getByRole('button', { name: 'Save wording' });
    expect(save).toBeDisabled();
    expect(screen.getByTestId('wording-reason')).toHaveTextContent('Edit the wording to save a change.');

    setWording('a'.repeat(301));
    expect(save).toBeDisabled();
    expect(screen.getByTestId('wording-reason')).toHaveTextContent('300 characters or fewer. Remove 1 character.');

    setWording('a'.repeat(300));
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(api.updateRecommendation).toHaveBeenCalledWith('rec-1', { wording: 'a'.repeat(300) });
    expect(onChange).toHaveBeenCalledWith(saved);
  });

  it('blocks blank wording', () => {
    render(<RecommendationCard recommendation={makeRecommendation()} onChange={onChange} />);
    setWording('   ');
    expect(screen.getByRole('button', { name: 'Save wording' })).toBeDisabled();
    expect(screen.getByTestId('wording-reason')).toHaveTextContent('The wording cannot be blank.');
  });

  it('rejects and moves back to Pending (FR-31)', async () => {
    const rejected = makeRecommendation({ status: 'REJECTED' });
    vi.mocked(api.updateRecommendation).mockResolvedValue({ recommendation: rejected });
    const { rerender } = render(<RecommendationCard recommendation={makeRecommendation()} onChange={onChange} />);
    expect(screen.queryByRole('button', { name: 'Move back to Pending' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(api.updateRecommendation).toHaveBeenCalledWith('rec-1', { status: 'REJECTED' });
    expect(onChange).toHaveBeenCalledWith(rejected);

    rerender(<RecommendationCard recommendation={rejected} onChange={onChange} />);
    expect(screen.getByTestId('recommendation-card')).toHaveTextContent('Rejected');
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    vi.mocked(api.updateRecommendation).mockResolvedValue({ recommendation: makeRecommendation() });
    await userEvent.click(screen.getByRole('button', { name: 'Move back to Pending' }));
    expect(api.updateRecommendation).toHaveBeenLastCalledWith('rec-1', { status: 'PENDING' });
  });

  it('shows an API error inside the card', async () => {
    vi.mocked(api.updateRecommendation).mockRejectedValue(
      new ApiError({ code: 'ANALYSIS_STALE', message: 'These results are out of date.', action: 'Run it again.' }, 409),
    );
    render(<RecommendationCard recommendation={makeRecommendation()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(await screen.findByTestId('error-notice')).toHaveTextContent('These results are out of date.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('disables every action and shows the reason when disabledReason is set', () => {
    render(
      <RecommendationCard recommendation={makeRecommendation()} disabledReason={STALE_MESSAGE} onChange={onChange} />,
    );
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(STALE_MESSAGE);
    for (const name of ['Accept', 'Reject', 'Save wording']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    expect(screen.getByRole('checkbox', { name: ACCEPT_AFFIRMATION })).toBeDisabled();
    expect(screen.getByLabelText('Wording for your resume')).toBeDisabled();
  });
});
