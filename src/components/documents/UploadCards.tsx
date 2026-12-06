'use client';

/** The three upload cards of screen 1: resume, unofficial transcript and job posting. */
import { useState } from 'react';
import { api } from '@/lib/client/api';
import { MAX_JOB_TEXT_CHARS, type DocumentDTO, type DocumentKind } from '@/lib/types';
import { Button, TextArea } from '@/components/ui';
import { DocumentCard, FilePicker, useDocumentUpload } from './upload';

const UPLOADERS: Record<'RESUME' | 'TRANSCRIPT', (file: File) => Promise<unknown>> = {
  RESUME: (file) => api.uploadResume(file),
  TRANSCRIPT: (file) => api.uploadTranscript(file),
};

const DESCRIPTIONS: Record<DocumentKind, string> = {
  RESUME: 'The resume you want to improve.',
  TRANSCRIPT: 'Only the course list is kept. Your student ID, birth date and address are never stored.',
  JOB_POSTING: 'Upload the posting or paste its text.',
};

/** Resume (FR-1) or transcript (FR-5) card. */
export function FileUploadCard({ kind, document }: { kind: 'RESUME' | 'TRANSCRIPT'; document: DocumentDTO | null }) {
  const upload = useDocumentUpload(kind);
  return (
    <DocumentCard kind={kind} description={DESCRIPTIONS[kind]} document={document} upload={upload}>
      <FilePicker
        kind={kind}
        replacing={!!document || !!upload.error}
        disabled={!!upload.uploadingName}
        onFile={(file) => void upload.submit(file.name, () => UPLOADERS[kind](file))}
        onReject={upload.reject}
      />
    </DocumentCard>
  );
}

type JobMode = 'FILE' | 'PASTE';

/** Job posting card (FR-10): upload a file or paste up to 20,000 characters. */
export function JobPostingCard({ document }: { document: DocumentDTO | null }) {
  const upload = useDocumentUpload('JOB_POSTING');
  const [mode, setMode] = useState<JobMode>(document?.source === 'PASTE' ? 'PASTE' : 'FILE');
  const busy = !!upload.uploadingName;

  return (
    <DocumentCard kind="JOB_POSTING" description={DESCRIPTIONS.JOB_POSTING} document={document} upload={upload}>
      <fieldset className="mb-3">
        <legend className="mb-1 text-sm font-semibold text-ink">How do you want to add it?</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <ModeOption mode="FILE" current={mode} onChange={setMode} label="Upload a file" />
          <ModeOption mode="PASTE" current={mode} onChange={setMode} label="Paste text" />
        </div>
      </fieldset>
      {mode === 'FILE' ? (
        <FilePicker
          kind="JOB_POSTING"
          replacing={!!document || !!upload.error}
          disabled={busy}
          onFile={(file) => void upload.submit(file.name, () => api.uploadJobFile(file))}
          onReject={upload.reject}
        />
      ) : (
        <PasteJobForm busy={busy} onSave={(text) => upload.submit('Pasted text', () => api.pasteJobText(text))} />
      )}
    </DocumentCard>
  );
}

function ModeOption({
  mode,
  current,
  onChange,
  label,
}: {
  mode: JobMode;
  current: JobMode;
  onChange: (mode: JobMode) => void;
  label: string;
}) {
  return (
    <label className="flex items-center gap-2">
      <input
        type="radio"
        name="job-mode"
        value={mode}
        checked={current === mode}
        onChange={() => onChange(mode)}
        className="h-4 w-4 accent-teal-700"
      />
      {label}
    </label>
  );
}

function PasteJobForm({ busy, onSave }: { busy: boolean; onSave: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const tooLong = text.length > MAX_JOB_TEXT_CHARS;
  const empty = text.trim().length === 0;
  // Disabled controls always say why in visible text.
  const reason = tooLong
    ? `The text is over the ${MAX_JOB_TEXT_CHARS.toLocaleString('en-US')}-character limit. Shorten it to save.`
    : empty
      ? 'Paste the job posting text to save it.'
      : null;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!reason) void onSave(text);
      }}
    >
      <TextArea
        label="Job posting text"
        rows={8}
        value={text}
        maxChars={MAX_JOB_TEXT_CHARS}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          variant="secondary"
          loading={busy}
          disabled={!!reason}
          aria-describedby={reason ? 'job-paste-reason' : undefined}
        >
          Save job posting text
        </Button>
        {reason ? (
          <p id="job-paste-reason" className="text-sm text-ink-soft" data-testid="paste-disabled-reason">
            {reason}
          </p>
        ) : null}
      </div>
    </form>
  );
}
