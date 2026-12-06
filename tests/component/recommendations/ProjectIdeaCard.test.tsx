import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectIdeaCard } from '@/components/recommendations/ProjectIdeaCard';
import { api } from '@/lib/client/api';
import { COMPLETE_AFFIRMATION, PROJECT_LABEL, STALE_MESSAGE } from '@/lib/types';
import { makeProject } from '../analysis/fixtures';

vi.mock('@/lib/client/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client/api')>();
  return { ...actual, api: { updateProject: vi.fn() } };
});

const onChange = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
});

async function openCompletion() {
  await userEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
  return screen.getByTestId('complete-form');
}

function setDescription(value: string) {
  fireEvent.change(screen.getByLabelText('Project description for your resume'), { target: { value } });
}

describe('ProjectIdeaCard', () => {
  it('shows the label, title, description, courses, requirements, effort and status (FR-28, FR-29)', () => {
    render(<ProjectIdeaCard project={makeProject()} onChange={onChange} />);
    const card = screen.getByTestId('project-card');
    expect(card).toHaveTextContent(PROJECT_LABEL);
    expect(screen.getByRole('heading', { name: 'Build a sensor logger' })).toBeInTheDocument();
    expect(card).toHaveTextContent('Courses used');
    expect(card).toHaveTextContent('CMPE 146 Embedded Systems');
    expect(card).toHaveTextContent('Requirements covered');
    expect(card).toHaveTextContent('1 to 4 weeks');
    expect(card).toHaveTextContent('Pending');
  });

  it('plans an idea and says planned ideas stay off the resume', async () => {
    const planned = makeProject({ status: 'PLANNED' });
    vi.mocked(api.updateProject).mockResolvedValue({ project: planned });
    const { rerender } = render(<ProjectIdeaCard project={makeProject()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Plan' }));
    expect(api.updateProject).toHaveBeenCalledWith('proj-1', { status: 'PLANNED' });
    expect(onChange).toHaveBeenCalledWith(planned);
    rerender(<ProjectIdeaCard project={planned} onChange={onChange} />);
    expect(screen.getByText('Planned ideas stay off your resume.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move back to Pending' })).toBeInTheDocument();
  });

  it('rejects an idea and moves it back to Pending', async () => {
    const rejected = makeProject({ status: 'REJECTED' });
    vi.mocked(api.updateProject).mockResolvedValue({ project: rejected });
    const { rerender } = render(<ProjectIdeaCard project={makeProject()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(api.updateProject).toHaveBeenCalledWith('proj-1', { status: 'REJECTED' });
    rerender(<ProjectIdeaCard project={rejected} onChange={onChange} />);
    vi.mocked(api.updateProject).mockResolvedValue({ project: makeProject() });
    await userEvent.click(screen.getByRole('button', { name: 'Move back to Pending' }));
    expect(api.updateProject).toHaveBeenLastCalledWith('proj-1', { status: 'PENDING' });
  });

  it('blocks completion without the checkbox or a description, then sends the confirmation (FR-34)', async () => {
    const completed = makeProject({
      status: 'COMPLETED',
      completedDescription: 'Built a Python sensor logger.',
      label: '',
    });
    vi.mocked(api.updateProject).mockResolvedValue({ project: completed });
    render(<ProjectIdeaCard project={makeProject()} onChange={onChange} />);
    const form = await openCompletion();
    const confirm = within(form).getByRole('button', { name: 'Confirm completion' });

    // Prefilled with the idea's description; the checkbox is still required.
    expect(screen.getByLabelText('Project description for your resume')).toHaveValue(makeProject().description);
    expect(confirm).toBeDisabled();
    expect(screen.getByTestId('complete-reasons')).toHaveTextContent(COMPLETE_AFFIRMATION);

    await userEvent.click(within(form).getByRole('checkbox', { name: COMPLETE_AFFIRMATION }));
    setDescription('');
    expect(confirm).toBeDisabled();
    expect(screen.getByTestId('complete-reasons')).toHaveTextContent('Enter a description of the project.');

    setDescription('Built a Python sensor logger.');
    expect(confirm).toBeEnabled();
    expect(screen.queryByTestId('complete-reasons')).not.toBeInTheDocument();
    await userEvent.click(confirm);
    expect(api.updateProject).toHaveBeenCalledWith('proj-1', {
      status: 'COMPLETED',
      confirmed: true,
      description: 'Built a Python sensor logger.',
    });
    expect(onChange).toHaveBeenCalledWith(completed);
  });

  it('blocks a 301-character description and allows 300', async () => {
    vi.mocked(api.updateProject).mockResolvedValue({ project: makeProject({ status: 'COMPLETED' }) });
    render(<ProjectIdeaCard project={makeProject()} onChange={onChange} />);
    const form = await openCompletion();
    await userEvent.click(within(form).getByRole('checkbox', { name: COMPLETE_AFFIRMATION }));
    const confirm = within(form).getByRole('button', { name: 'Confirm completion' });

    setDescription('b'.repeat(301));
    expect(confirm).toBeDisabled();
    expect(screen.getByTestId('complete-reasons')).toHaveTextContent('300 characters or fewer');

    setDescription('b'.repeat(300));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    expect(api.updateProject).toHaveBeenCalledWith('proj-1', {
      status: 'COMPLETED',
      confirmed: true,
      description: 'b'.repeat(300),
    });
  });

  it('shows the confirmed description and no label when completed', () => {
    render(
      <ProjectIdeaCard
        project={makeProject({ status: 'COMPLETED', completedDescription: 'Built a Python sensor logger.' })}
        onChange={onChange}
      />,
    );
    expect(screen.queryByText(PROJECT_LABEL)).not.toBeInTheDocument();
    expect(screen.getByTestId('completed-description')).toHaveTextContent('Built a Python sensor logger.');
    expect(screen.queryByRole('button', { name: 'Mark as completed' })).not.toBeInTheDocument();
  });

  it('disables every action and shows the reason when disabledReason is set', () => {
    render(<ProjectIdeaCard project={makeProject()} disabledReason={STALE_MESSAGE} onChange={onChange} />);
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(STALE_MESSAGE);
    for (const name of ['Plan', 'Reject', 'Mark as completed']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
  });
});
