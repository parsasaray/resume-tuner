'use client';

/** The three upload cards of screen 1: resume, unofficial transcript and job posting. */
import { useEffect, useRef, useState } from 'react';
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
  // A saved paste is shown as saved; "Replace text" opens an empty box for new text.
  const [replacingPaste, setReplacingPaste] = useState(false);
  // Set after a save in this visit, so the new Replace text button takes focus (not on first page load).
  const [focusReplace, setFocusReplace] = useState(false);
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
      ) : document?.source === 'PASTE' && !replacingPaste ? (
        <SavedPasteSummary
          document={document}
          disabled={busy}
          autoFocus={focusReplace}
          onReplace={() => {
            setFocusReplace(false);
            setReplacingPaste(true);
          }}
        />
      ) : (
        <PasteJobForm
          busy={busy}
          autoFocus={replacingPaste}
          onCancel={document?.source === 'PASTE' ? () => setReplacingPaste(false) : undefined}
          onSave={async (text) => {
            const saved = await upload.submit('Pasted text', () => api.pasteJobText(text));
            if (saved) {
              setReplacingPaste(false);
              setFocusReplace(true);
            }
            return saved;
          }}
        />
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

/** The pasted posting is saved: say so plainly instead of showing an empty box. */
function SavedPasteSummary({
  document,
  disabled,
  autoFocus,
  onReplace,
}: {
  document: DocumentDTO;
  disabled: boolean;
  autoFocus: boolean;
  onReplace: () => void;
}) {
  const count = document.textLength;
  const replaceRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The paste form (with the focused Save button) was just replaced by this summary: keep keyboard focus here.
    if (!autoFocus || disabled) return;
    const frame = requestAnimationFrame(() => {
      // Only rescue focus that fell to the page body; never pull it away from where the student moved it.
      const active = window.document.activeElement;
      if (active && active !== window.document.body) return;
      replaceRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, disabled]);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-ink" data-testid="saved-paste">
        Saved: pasted text
        {typeof count === 'number' ? `, ${count.toLocaleString('en-US')} ${count === 1 ? 'character' : 'characters'}` : ''}
      </p>
      <Button ref={replaceRef} variant="secondary" size="sm" onClick={onReplace} disabled={disabled}>
        Replace text
      </Button>
    </div>
  );
}

function PasteJobForm({
  busy,
  autoFocus,
  onCancel,
  onSave,
}: {
  busy: boolean;
  autoFocus?: boolean;
  /** Set when a pasted posting is already saved: closes the box and keeps it. */
  onCancel?: () => void;
  onSave: (text: string) => Promise<boolean>;
}) {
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
        autoFocus={autoFocus}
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
        {onCancel ? (
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Keep saved text
          </Button>
        ) : null}
        {reason ? (
          <p id="job-paste-reason" className="text-sm text-ink-soft" data-testid="paste-disabled-reason">
            {reason}
          </p>
        ) : null}
      </div>
    </form>
  );
}
