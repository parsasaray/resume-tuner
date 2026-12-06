import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, DOWNLOAD_URLS } from '@/lib/client/api';
import { errors } from '@/lib/errors';
import { NO_REQUIREMENTS_MESSAGE } from '@/lib/types';
import DocumentsPage from '@/app/page';
import { baselineJob, makeWorkspace } from './fixtures';

const mocks = vi.hoisted(() => ({
  useWorkspace: vi.fn(),
  refreshAll: vi.fn(),
  push: vi.fn(),
  api: {
    createResumeEntry: vi.fn(),
    updateResumeEntry: vi.fn(),
    deleteResumeEntry: vi.fn(),
    createCourse: vi.fn(),
    updateCourse: vi.fn(),
    deleteCourse: vi.fn(),
    updateJob: vi.fn(),
    createRequirement: vi.fn(),
    updateRequirement: vi.fn(),
    deleteRequirement: vi.fn(),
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

function setup() {
  const user = userEvent.setup();
  render(<DocumentsPage />);
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refreshAll.mockResolvedValue([]);
  for (const fn of Object.values(mocks.api)) fn.mockResolvedValue({});
  setWorkspace();
});

describe('resume entries (FR-4)', () => {
  it('groups entries under the section labels and links the untouched original', () => {
    setup();
    const entries = screen.getByTestId('resume-entries');
    for (const label of ['Name and contact', 'Education', 'Skills', 'Projects', 'Experience', 'Other']) {
      expect(within(entries).getByRole('heading', { name: label })).toBeInTheDocument();
    }
    expect(within(screen.getByTestId('resume-section-skills')).getByText('Python')).toBeInTheDocument();
    expect(within(screen.getByTestId('resume-section-header')).getByText('Alex Chen')).toBeInTheDocument();
    const link = within(entries).getByRole('link', { name: 'Download your original resume' });
    expect(link).toHaveAttribute('href', DOWNLOAD_URLS.originalResume);
    expect(entries).toHaveTextContent('Your uploaded file is never changed.');
  });

  it('adds an entry to a section', async () => {
    const user = setup();
    const skills = screen.getByTestId('resume-section-skills');
    await user.click(within(skills).getByRole('button', { name: 'Add entry to Skills' }));
    await user.type(within(skills).getByLabelText('Entry text'), 'C++');
    await user.click(within(skills).getByRole('button', { name: 'Add entry' }));
    expect(mocks.api.createResumeEntry).toHaveBeenCalledWith({ section: 'SKILLS', text: 'C++' });
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
    expect(within(skills).queryByLabelText('Entry text')).not.toBeInTheDocument();
  });

  it('edits an entry', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Edit entry Python' }));
    const input = screen.getByLabelText('Entry text');
    await user.clear(input);
    await user.type(input, 'Python 3');
    await user.click(screen.getByRole('button', { name: 'Save entry' }));
    expect(mocks.api.updateResumeEntry).toHaveBeenCalledWith('e-1', { section: 'SKILLS', text: 'Python 3' });
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
  });

  it('deletes an entry', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Delete entry IEEE Member' }));
    expect(mocks.api.deleteResumeEntry).toHaveBeenCalledWith('e-2');
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
    expect(await screen.findByText('Entry deleted.')).toBeInTheDocument();
  });

  it('shows an API validation error next to the form and keeps the input', async () => {
    const user = setup();
    mocks.api.createResumeEntry.mockRejectedValue(
      new ApiError(errors.validation('Entry text cannot be blank.').toBody(), 400),
    );
    const other = screen.getByTestId('resume-section-other');
    await user.click(within(other).getByRole('button', { name: 'Add entry to Other' }));
    await user.type(within(other).getByLabelText('Entry text'), '   ');
    await user.click(within(other).getByRole('button', { name: 'Add entry' }));
    const form = within(other).getByRole('form', { name: 'Add an entry to Other' });
    expect(await within(form).findByText('Entry text cannot be blank.')).toBeInTheDocument();
    expect(within(form).getByLabelText('Entry text')).toHaveValue('   ');
    expect(mocks.refreshAll).not.toHaveBeenCalled();
  });
});

describe('courses (FR-6 to FR-8)', () => {
  it('shows each course with its status and marks Not Credited rows as unused', () => {
    setup();
    const rows = within(screen.getByTestId('courses-table')).getAllByTestId('course-row');
    expect(rows[0]).toHaveTextContent('CMPE 146');
    expect(rows[0]).toHaveTextContent('Embedded Systems');
    expect(rows[0]).toHaveTextContent('Fall 2026');
    expect(rows[0]).toHaveTextContent('Completed');
    expect(rows[0]).not.toHaveTextContent('Not used in the analysis');
    expect(rows[1]).toHaveTextContent('Not Credited');
    expect(rows[1]).toHaveTextContent('Not used in the analysis');
  });

  it('adds a course', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    await user.type(screen.getByLabelText('Course code'), 'CMPE 150');
    await user.type(screen.getByLabelText('Course title'), 'Operating Systems');
    await user.type(screen.getByLabelText('Units'), '3');
    await user.type(screen.getByLabelText('Term'), 'Fall 2026');
    await user.type(screen.getByLabelText('Grade'), 'B');
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    expect(mocks.api.createCourse).toHaveBeenCalledWith({
      code: 'CMPE 150',
      title: 'Operating Systems',
      units: '3',
      term: 'Fall 2026',
      grade: 'B',
    });
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
  });

  it('edits a course title', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Edit course CMPE 146' }));
    const title = screen.getByLabelText('Course title');
    await user.clear(title);
    await user.type(title, 'Embedded Software');
    await user.click(screen.getByRole('button', { name: 'Save course' }));
    expect(mocks.api.updateCourse).toHaveBeenCalledWith('c-1', {
      code: 'CMPE 146',
      title: 'Embedded Software',
      units: '3',
      term: 'Fall 2026',
      grade: 'A',
    });
  });

  it('deletes a course', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Delete course MATH 30' }));
    expect(mocks.api.deleteCourse).toHaveBeenCalledWith('c-2');
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
  });

  it('shows the blank-code error next to the form, then saves the fix (TC-010)', async () => {
    const user = setup();
    mocks.api.createCourse.mockRejectedValueOnce(
      new ApiError(errors.validation('Course code cannot be blank.').toBody(), 400),
    );
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    await user.type(screen.getByLabelText('Course title'), 'Operating Systems');
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    const form = screen.getByRole('form', { name: 'Add a course' });
    expect(await within(form).findByText('Course code cannot be blank.')).toBeInTheDocument();
    expect(screen.getByLabelText('Course title')).toHaveValue('Operating Systems');

    await user.type(screen.getByLabelText('Course code'), 'CMPE 150');
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    expect(mocks.api.createCourse).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'CMPE 150', title: 'Operating Systems' }),
    );
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Add a course' })).not.toBeInTheDocument());
  });
});

describe('job posting and requirements (FR-11 to FR-13)', () => {
  it('shows the requirements with their priority', () => {
    setup();
    const rows = screen.getAllByTestId('requirement-row');
    expect(rows[0]).toHaveTextContent('Required');
    expect(rows[0]).toHaveTextContent('Python');
    expect(rows[1]).toHaveTextContent('Preferred');
    expect(screen.getByLabelText('Job title')).toHaveValue('Embedded Software Intern');
    expect(screen.getByLabelText('Company')).toHaveValue('Acme Devices');
  });

  it('shows the no-requirements message when none were found', () => {
    setWorkspace(makeWorkspace({ job: { ...baselineJob, requirements: [] } }));
    setup();
    expect(screen.getByTestId('no-requirements')).toHaveTextContent(NO_REQUIREMENTS_MESSAGE);
  });

  it('saves the job title and company', async () => {
    const user = setup();
    const save = screen.getByRole('button', { name: 'Save job details' });
    expect(save).toBeDisabled();
    expect(screen.getByText('Change the title or company to save.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Job title'));
    await user.type(screen.getByLabelText('Job title'), 'Firmware Intern');
    await user.click(save);
    expect(mocks.api.updateJob).toHaveBeenCalledWith({ title: 'Firmware Intern', company: 'Acme Devices' });
  });

  it('switches a requirement between Required and Preferred', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Make Required: PCB design' }));
    expect(mocks.api.updateRequirement).toHaveBeenCalledWith('req-2', { priority: 'REQUIRED' });
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
  });

  it('adds a requirement', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Add requirement' }));
    await user.type(screen.getByLabelText('Requirement'), 'C++');
    await user.selectOptions(screen.getByLabelText('Priority'), 'PREFERRED');
    await user.click(screen.getByRole('button', { name: 'Add requirement' }));
    expect(mocks.api.createRequirement).toHaveBeenCalledWith({ text: 'C++', priority: 'PREFERRED' });
  });

  it('edits a requirement', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Edit requirement PCB design' }));
    const input = screen.getByLabelText('Requirement');
    await user.clear(input);
    await user.type(input, 'PCB layout');
    await user.selectOptions(screen.getByLabelText('Priority'), 'REQUIRED');
    await user.click(screen.getByRole('button', { name: 'Save requirement' }));
    expect(mocks.api.updateRequirement).toHaveBeenCalledWith('req-2', { text: 'PCB layout', priority: 'REQUIRED' });
  });

  it('deletes a requirement', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Delete requirement Python' }));
    expect(mocks.api.deleteRequirement).toHaveBeenCalledWith('req-1');
    await waitFor(() => expect(mocks.refreshAll).toHaveBeenCalled());
  });

  it('shows an API validation error for a requirement', async () => {
    const user = setup();
    mocks.api.createRequirement.mockRejectedValue(
      new ApiError(errors.validation('Requirement cannot be blank.').toBody(), 400),
    );
    await user.click(screen.getByRole('button', { name: 'Add requirement' }));
    await user.click(screen.getByRole('button', { name: 'Add requirement' }));
    expect(await screen.findByText('Requirement cannot be blank.')).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Add a requirement' })).toBeInTheDocument();
  });
});

describe('focus after the add forms close (keyboard use)', () => {
  it('returns focus to the Add button after adding a resume entry', async () => {
    const user = setup();
    const skills = screen.getByTestId('resume-section-skills');
    await user.click(within(skills).getByRole('button', { name: 'Add entry to Skills' }));
    await user.type(within(skills).getByLabelText('Entry text'), 'C++');
    await user.click(within(skills).getByRole('button', { name: 'Add entry' }));
    await waitFor(() => expect(within(skills).getByRole('button', { name: 'Add entry to Skills' })).toHaveFocus());
  });

  it('returns focus to the Add button after Escape or Cancel in every add form', async () => {
    const user = setup();
    const skills = screen.getByTestId('resume-section-skills');
    await user.click(within(skills).getByRole('button', { name: 'Add entry to Skills' }));
    await user.click(within(skills).getByLabelText('Entry text'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(within(skills).getByRole('button', { name: 'Add entry to Skills' })).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Add course' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add course' })).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Add requirement' }));
    await user.click(screen.getByLabelText('Requirement'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add requirement' })).toHaveFocus());
  });
});

describe('empty documents', () => {
  it('asks for each document before showing its editor', () => {
    setWorkspace(
      makeWorkspace({
        documents: { resume: null, transcript: null, job: null },
        resumeEntries: [],
        courses: [],
        job: null,
      }),
    );
    setup();
    expect(screen.queryByTestId('resume-entries')).not.toBeInTheDocument();
    expect(screen.getByText('Upload your resume to see and fix the entries we read from it.')).toBeInTheDocument();
    expect(screen.getByText('Upload your unofficial transcript to see and fix your course list.')).toBeInTheDocument();
    expect(screen.getByText('Add the job posting to see and fix its requirements.')).toBeInTheDocument();
  });
});
