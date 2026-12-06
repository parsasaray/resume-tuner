'use client';

/**
 * One project idea with its grounding (courses and requirements), effort and
 * status actions. Completing it needs the student's confirmation (FR-34).
 * Used on the Recommendations screen and the Review screen.
 */
import { useId, useRef, useState } from 'react';
import { Badge, Button, CheckboxField, ErrorNotice, TextArea } from '@/components/ui';
import { api } from '@/lib/client/api';
import {
  COMPLETE_AFFIRMATION,
  EFFORT_LABELS,
  MAX_WORDING_CHARS,
  PROJECT_LABEL,
  type ProjectIdeaDTO,
  type ProjectStatus,
} from '@/lib/types';
import { ProjectStatusBadge } from './badges';
import { useCardAction } from './useCardAction';

export interface ProjectIdeaCardProps {
  project: ProjectIdeaDTO;
  /** When set, all actions are disabled and this text is shown. */
  disabledReason?: string | null;
  /** Called with the DTO returned by the API. */
  onChange: (next: ProjectIdeaDTO) => void;
}

/** Every reason "Confirm completion" is unavailable; empty when it can be sent (FR-34). */
function completionProblems(confirmed: boolean, description: string): string[] {
  const problems: string[] = [];
  if (!confirmed) problems.push(`Check the box "${COMPLETE_AFFIRMATION}".`);
  if (description.trim().length === 0) problems.push('Enter a description of the project.');
  if (description.length > MAX_WORDING_CHARS) {
    const extra = description.length - MAX_WORDING_CHARS;
    problems.push(
      `The description must be ${MAX_WORDING_CHARS} characters or fewer. Remove ${extra} ${extra === 1 ? 'character' : 'characters'}.`,
    );
  }
  return problems;
}

const STATUS_MESSAGES: Record<ProjectStatus, string> = {
  PENDING: 'Project idea moved back to Pending.',
  PLANNED: 'Project idea planned.',
  REJECTED: 'Project idea rejected.',
  COMPLETED: 'Project marked as completed.',
};

function ListBlock({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="text-sm font-semibold text-ink">{title}</p>
      <ul className="mt-1 list-disc pl-5 text-sm text-ink-soft">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export function ProjectIdeaCard({ project, disabledReason, onChange }: ProjectIdeaCardProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [completing, setCompleting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [description, setDescription] = useState(project.description);
  const { busy, error, message, run } = useCardAction();

  const locked = !!disabledReason;
  const completed = project.status === 'COMPLETED';
  const problems = completionProblems(confirmed, description);

  async function send(status: ProjectStatus, input: Parameters<typeof api.updateProject>[1]) {
    const ok = await run(
      status,
      async () => onChange((await api.updateProject(project.id, input)).project),
      STATUS_MESSAGES[status],
    );
    if (ok) {
      setCompleting(false);
      setConfirmed(false);
      // The clicked button may disappear, so keep focus on this card.
      headingRef.current?.focus();
    }
  }

  function openCompletion() {
    // Prefill with the idea's description so the student confirms or edits it.
    setDescription(project.description);
    setConfirmed(false);
    setCompleting(true);
  }

  function cancelCompletion() {
    setCompleting(false);
    headingRef.current?.focus();
  }

  return (
    <article
      aria-labelledby={headingId}
      data-testid="project-card"
      className="rounded-card border border-line bg-surface p-5 shadow-card"
    >
      <div className="mb-1 flex flex-wrap items-center gap-2">
        {/* FR-29: an idea is labelled as not done until the student confirms it. */}
        {!completed ? <Badge tone="amber">{PROJECT_LABEL}</Badge> : null}
        <ProjectStatusBadge status={project.status} />
      </div>
      <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-lg font-semibold text-ink">
        {project.title}
      </h3>
      <p className="mt-1 text-sm text-ink">{project.description}</p>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <ListBlock title="Courses used" items={project.courseLabels} />
        <ListBlock title="Requirements covered" items={project.requirementTexts} />
        <div>
          <p className="text-sm font-semibold text-ink">Effort</p>
          <p className="mt-1 text-sm text-ink-soft">{EFFORT_LABELS[project.effort]}</p>
        </div>
      </div>

      {completed && project.completedDescription ? (
        <div
          className="mt-3 rounded-lg border border-teal-700/30 bg-teal-50 px-3 py-2"
          data-testid="completed-description"
        >
          <p className="text-sm font-semibold text-teal-800">Confirmed description</p>
          <p className="text-sm text-ink">{project.completedDescription}</p>
        </div>
      ) : null}
      {project.status === 'PLANNED' ? (
        <p className="mt-3 text-sm text-ink-soft">Planned ideas stay off your resume.</p>
      ) : null}

      {locked ? (
        <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="disabled-reason">
          {disabledReason}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        {project.status !== 'PLANNED' ? (
          <Button
            size="sm"
            onClick={() => send('PLANNED', { status: 'PLANNED' })}
            disabled={locked || busy !== null}
            loading={busy === 'PLANNED'}
          >
            Plan
          </Button>
        ) : null}
        {project.status !== 'REJECTED' ? (
          <Button
            size="sm"
            onClick={() => send('REJECTED', { status: 'REJECTED' })}
            disabled={locked || busy !== null}
            loading={busy === 'REJECTED'}
          >
            Reject
          </Button>
        ) : null}
        {project.status !== 'PENDING' ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => send('PENDING', { status: 'PENDING' })}
            disabled={locked || busy !== null}
            loading={busy === 'PENDING'}
          >
            Move back to Pending
          </Button>
        ) : null}
        {!completed && !completing ? (
          <Button variant="primary" size="sm" onClick={openCompletion} disabled={locked || busy !== null}>
            Mark as completed
          </Button>
        ) : null}
      </div>

      {completing && !completed ? (
        <form
          className="mt-4 rounded-lg border border-line bg-paper px-4 py-3"
          aria-label="Confirm project completion"
          data-testid="complete-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (problems.length > 0 || locked) return;
            void send('COMPLETED', { status: 'COMPLETED', confirmed: true, description: description.trim() });
          }}
        >
          <CheckboxField
            label={COMPLETE_AFFIRMATION}
            checked={confirmed}
            disabled={locked}
            // The "Mark as completed" button is gone now, so move focus into the form.
            autoFocus
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <TextArea
            className="mt-3"
            label="Project description for your resume"
            value={description}
            maxChars={MAX_WORDING_CHARS}
            rows={3}
            disabled={locked}
            onChange={(event) => setDescription(event.target.value)}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={locked || problems.length > 0 || busy !== null}
              loading={busy === 'COMPLETED'}
            >
              Confirm completion
            </Button>
            <Button variant="ghost" size="sm" onClick={cancelCompletion} disabled={busy !== null}>
              Cancel
            </Button>
          </div>
          {problems.length > 0 ? (
            <ul className="mt-2 list-disc pl-5 text-sm text-ink-soft" data-testid="complete-reasons">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
        </form>
      ) : null}

      <ErrorNotice error={error} className="mt-3" />
      <p role="status" aria-live="polite" className="sr-only">
        {message}
      </p>
    </article>
  );
}
