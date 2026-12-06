'use client';

/**
 * Extracted resume entries, grouped by section, each editable in place (FR-3, FR-4).
 * Edits change only the extracted data; the uploaded file is never touched.
 */
import { useEffect, useRef, useState } from 'react';
import { api, DOWNLOAD_URLS } from '@/lib/client/api';
import { RESUME_SECTIONS, SECTION_LABELS, type ResumeEntryDTO, type ResumeSectionKey } from '@/lib/types';
import { Badge, Button, Card, ErrorNotice, SelectField, TextField } from '@/components/ui';
import { InlineForm } from './InlineForm';
import { useSave } from './useSave';

const SECTION_OPTIONS = RESUME_SECTIONS.map((key) => ({ value: key, label: SECTION_LABELS[key] }));

export function ResumeEntriesEditor({ entries }: { entries: ResumeEntryDTO[] }) {
  return (
    <Card
      title="Resume entries"
      description="Check what we read from your resume. Fix, delete or add entries before running the analysis."
      data-testid="resume-entries"
    >
      <p className="mb-5 text-sm text-ink-soft">
        <a href={DOWNLOAD_URLS.originalResume} className="font-semibold text-teal-800 underline">
          Download your original resume
        </a>{' '}
        Your uploaded file is never changed. Edits here only affect the analysis and the updated resume.
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {RESUME_SECTIONS.map((section) => (
          <SectionGroup
            key={section}
            section={section}
            entries={entries.filter((entry) => entry.section === section).sort((a, b) => a.position - b.position)}
          />
        ))}
      </div>
    </Card>
  );
}

function SectionGroup({ section, entries }: { section: ResumeSectionKey; entries: ResumeEntryDTO[] }) {
  const [adding, setAdding] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // The Add button mounts on the next render, so focus it after that (keyboard users stay in place).
  const closeAddForm = () => {
    setAdding(false);
    requestAnimationFrame(() => addButtonRef.current?.focus());
  };
  const label = SECTION_LABELS[section];

  return (
    <section aria-labelledby={`section-${section}`} data-testid={`resume-section-${section.toLowerCase()}`}>
      <h3 id={`section-${section}`} ref={headingRef} tabIndex={-1} className="mb-2 text-base font-semibold text-navy-900">
        {label}
      </h3>
      {entries.length === 0 ? (
        <p className="mb-2 text-sm text-ink-soft">No entries in this section.</p>
      ) : (
        <ul className="mb-2 divide-y divide-line rounded-lg border border-line bg-white">
          {entries.map((entry) => (
            // Deleting a row moves focus to the section heading, so keyboard users are not lost.
            <EntryRow key={entry.id} entry={entry} onDeleted={() => headingRef.current?.focus()} />
          ))}
        </ul>
      )}
      {adding ? (
        <EntryForm
          formLabel={`Add an entry to ${label}`}
          submitLabel="Add entry"
          initial={{ section, text: '' }}
          send={(input) => api.createResumeEntry(input)}
          successMessage={`Entry added to ${label}.`}
          onDone={closeAddForm}
          onCancel={closeAddForm}
        />
      ) : (
        <Button ref={addButtonRef} variant="ghost" size="sm" onClick={() => setAdding(true)}>
          Add entry<span className="sr-only"> to {label}</span>
        </Button>
      )}
    </section>
  );
}

function EntryRow({ entry, onDeleted }: { entry: ResumeEntryDTO; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const remove = useSave();

  function stopEditing() {
    setEditing(false);
    // Wait for the Edit button to render again before moving focus to it.
    requestAnimationFrame(() => editButtonRef.current?.focus());
  }

  async function handleDelete() {
    const ok = await remove.save(() => api.deleteResumeEntry(entry.id), 'Entry deleted.');
    if (ok) onDeleted();
  }

  if (editing) {
    return (
      <li className="p-3">
        <EntryForm
          formLabel={`Edit entry "${entry.text}"`}
          submitLabel="Save entry"
          initial={{ section: entry.section, text: entry.text }}
          send={(input) => api.updateResumeEntry(entry.id, input)}
          successMessage="Entry saved."
          onDone={stopEditing}
          onCancel={stopEditing}
        />
      </li>
    );
  }

  return (
    <li className="p-3" data-testid="resume-entry">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm text-ink [overflow-wrap:anywhere]">
          {entry.text}
          {entry.origin === 'USER' ? (
            <Badge tone="blue" className="ml-2">
              Added by you
            </Badge>
          ) : null}
        </p>
        <div className="flex gap-1">
          <Button ref={editButtonRef} variant="ghost" size="sm" onClick={() => setEditing(true)} aria-label={`Edit entry ${entry.text}`}>
            Edit
          </Button>
          <Button variant="ghost" size="sm" loading={remove.busy} onClick={handleDelete} aria-label={`Delete entry ${entry.text}`}>
            Delete
          </Button>
        </div>
      </div>
      <ErrorNotice error={remove.error} className="mt-2" />
    </li>
  );
}

interface EntryInput {
  section: ResumeSectionKey;
  text: string;
}

function EntryForm({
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
  initial: EntryInput;
  send: (input: EntryInput) => Promise<unknown>;
  successMessage: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const textRef = useRef<HTMLInputElement>(null);
  const { busy, error, save } = useSave();

  useEffect(() => textRef.current?.focus(), []);

  async function submit() {
    // FR-4: the server validates; on error the typed text stays in the form.
    if (await save(() => send(value), successMessage)) onDone();
  }

  return (
    <InlineForm label={formLabel} submitLabel={submitLabel} busy={busy} error={error} onSubmit={submit} onCancel={onCancel}>
      <TextField
        ref={textRef}
        label="Entry text"
        value={value.text}
        onChange={(event) => setValue({ ...value, text: event.target.value })}
      />
      <SelectField
        label="Section"
        options={SECTION_OPTIONS}
        value={value.section}
        onChange={(event) => setValue({ ...value, section: event.target.value as ResumeSectionKey })}
      />
    </InlineForm>
  );
}
