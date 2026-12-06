'use client';

/**
 * Job title, company and requirements read from the posting (FR-11, FR-12, FR-13).
 * Each requirement can be edited, deleted, added, or switched between Required and Preferred.
 */
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/api';
import {
  NO_REQUIREMENTS_MESSAGE,
  PRIORITIES,
  PRIORITY_LABELS,
  type JobDTO,
  type Priority,
  type RequirementDTO,
} from '@/lib/types';
import { Badge, Button, Card, ErrorNotice, Notice, SelectField, TextField } from '@/components/ui';
import { InlineForm } from './InlineForm';
import { useSave } from './useSave';

const PRIORITY_OPTIONS = PRIORITIES.map((key) => ({ value: key, label: PRIORITY_LABELS[key] }));

export function JobEditor({ job }: { job: JobDTO }) {
  return (
    <Card
      title="Job posting"
      description="Check the job details and requirements we found. The analysis compares your documents with these requirements."
      data-testid="job-editor"
    >
      {/* Re-mount the details form when the server values change, so it shows the saved data. */}
      <JobDetailsForm key={`${job.id}|${job.title ?? ''}|${job.company ?? ''}`} job={job} />
      <RequirementsList requirements={job.requirements} />
    </Card>
  );
}

function JobDetailsForm({ job }: { job: JobDTO }) {
  const [title, setTitle] = useState(job.title ?? '');
  const [company, setCompany] = useState(job.company ?? '');
  const { busy, error, save } = useSave();
  const unchanged = title === (job.title ?? '') && company === (job.company ?? '');

  return (
    <form
      aria-label="Job details"
      className="mb-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save(() => api.updateJob({ title, company }), 'Job details saved.');
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Job title" value={title} onChange={(event) => setTitle(event.target.value)} />
        <TextField label="Company" value={company} onChange={(event) => setCompany(event.target.value)} />
      </div>
      <ErrorNotice error={error} className="mt-3" />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" loading={busy} disabled={unchanged}
          aria-describedby={unchanged ? 'job-details-reason' : undefined}
        >
          Save job details
        </Button>
        {unchanged ? (
          <p id="job-details-reason" className="text-xs text-ink-soft">
            Change the title or company to save.
          </p>
        ) : null}
      </div>
    </form>
  );
}

function RequirementsList({ requirements }: { requirements: RequirementDTO[] }) {
  const [adding, setAdding] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // The Add button mounts on the next render, so focus it after that (keyboard users stay in place).
  const closeAddForm = () => {
    setAdding(false);
    requestAnimationFrame(() => addButtonRef.current?.focus());
  };
  const sorted = [...requirements].sort((a, b) => a.position - b.position);

  return (
    <section aria-labelledby="requirements-heading" data-testid="requirements">
      <h3 id="requirements-heading" ref={headingRef} tabIndex={-1} className="mb-2 text-base font-semibold text-navy-900">
        Requirements
      </h3>
      {sorted.length === 0 ? (
        // FR-13: say so, and Run Analysis stays unavailable until one is added.
        <Notice tone="warning" className="mb-3" data-testid="no-requirements">
          {NO_REQUIREMENTS_MESSAGE}
        </Notice>
      ) : (
        <ul className="mb-3 divide-y divide-line rounded-lg border border-line bg-white">
          {sorted.map((requirement) => (
            <RequirementRow
              key={requirement.id}
              requirement={requirement}
              onDeleted={() => headingRef.current?.focus()}
            />
          ))}
        </ul>
      )}
      {adding ? (
        <RequirementForm
          formLabel="Add a requirement"
          submitLabel="Add requirement"
          initial={{ text: '', priority: 'REQUIRED' }}
          send={(input) => api.createRequirement(input)}
          successMessage="Requirement added."
          onDone={closeAddForm}
          onCancel={closeAddForm}
        />
      ) : (
        <Button ref={addButtonRef} variant="ghost" size="sm" onClick={() => setAdding(true)}>
          Add requirement
        </Button>
      )}
    </section>
  );
}

function RequirementRow({ requirement, onDeleted }: { requirement: RequirementDTO; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const action = useSave();
  const other: Priority = requirement.priority === 'REQUIRED' ? 'PREFERRED' : 'REQUIRED';

  function stopEditing() {
    setEditing(false);
    requestAnimationFrame(() => editButtonRef.current?.focus());
  }

  function switchPriority() {
    void action.save(
      () => api.updateRequirement(requirement.id, { priority: other }),
      `${requirement.text} is now ${PRIORITY_LABELS[other]}.`,
    );
  }

  async function handleDelete() {
    const ok = await action.save(() => api.deleteRequirement(requirement.id), 'Requirement deleted.');
    if (ok) onDeleted();
  }

  if (editing) {
    return (
      <li className="p-3">
        <RequirementForm
          formLabel={`Edit requirement ${requirement.text}`}
          submitLabel="Save requirement"
          initial={{ text: requirement.text, priority: requirement.priority }}
          send={(input) => api.updateRequirement(requirement.id, input)}
          successMessage="Requirement saved."
          onDone={stopEditing}
          onCancel={stopEditing}
        />
      </li>
    );
  }

  return (
    <li className="p-3" data-testid="requirement-row">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm text-ink">
          <Badge tone={requirement.priority === 'REQUIRED' ? 'navy' : 'blue'}>{PRIORITY_LABELS[requirement.priority]}</Badge>
          <span className="[overflow-wrap:anywhere]">{requirement.text}</span>
        </p>
        <div className="flex flex-wrap gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={switchPriority}
            disabled={action.busy}
            aria-label={`Make ${PRIORITY_LABELS[other]}: ${requirement.text}`}
          >
            Make {PRIORITY_LABELS[other]}
          </Button>
          <Button
            ref={editButtonRef}
            variant="ghost"
            size="sm"
            onClick={() => setEditing(true)}
            aria-label={`Edit requirement ${requirement.text}`}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={action.busy}
            onClick={handleDelete}
            aria-label={`Delete requirement ${requirement.text}`}
          >
            Delete
          </Button>
        </div>
      </div>
      <ErrorNotice error={action.error} className="mt-2" />
    </li>
  );
}

interface RequirementInput {
  text: string;
  priority: Priority;
}

function RequirementForm({
  formLabel,
  submitLabel,
  initial,
  send,
  successMessage,
  onDone,
  onCancel,
}: {
  formLabel: string;
  submitLabel: string;
  initial: RequirementInput;
  send: (input: RequirementInput) => Promise<unknown>;
  successMessage: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const textRef = useRef<HTMLInputElement>(null);
  const { busy, error, save } = useSave();

  useEffect(() => textRef.current?.focus(), []);

  async function submit() {
    if (await save(() => send(value), successMessage)) onDone();
  }

  return (
    <InlineForm label={formLabel} submitLabel={submitLabel} busy={busy} error={error} onSubmit={submit} onCancel={onCancel}>
      <TextField
        ref={textRef}
        label="Requirement"
        value={value.text}
        onChange={(event) => setValue({ ...value, text: event.target.value })}
      />
      <SelectField
        label="Priority"
        options={PRIORITY_OPTIONS}
        value={value.priority}
        onChange={(event) => setValue({ ...value, priority: event.target.value as Priority })}
      />
    </InlineForm>
  );
}
