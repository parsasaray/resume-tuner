'use client';

/**
 * Upload building blocks shared by the three document cards (FR-1, FR-2, FR-5, FR-10):
 * the upload state hook, the card that shows what is done, and the file picker
 * with a browser-side size check.
 */
import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { toErrorBody } from '@/lib/client/api';
import { errors } from '@/lib/errors';
import {
  DOCUMENT_LABELS,
  MAX_FILE_BYTES,
  type ApiErrorBody,
  type DocumentDTO,
  type DocumentKind,
} from '@/lib/types';
import { Badge, Card, ErrorNotice, Spinner, cx } from '@/components/ui';
import { useAnnounce } from './announce';
import { safeRefreshAll } from './useSave';

/** Allowed types per document, by extension and MIME type (the server checks the content too). */
export const ACCEPT: Record<DocumentKind, string> = {
  RESUME: '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  TRANSCRIPT: '.pdf,application/pdf',
  JOB_POSTING:
    '.pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain',
};

export const TYPE_HINT: Record<DocumentKind, string> = {
  RESUME: 'PDF or DOCX, up to 10 MB.',
  TRANSCRIPT: 'PDF, up to 10 MB.',
  JOB_POSTING: 'PDF, DOCX or TXT, up to 10 MB.',
};

/** Browser-side copy of the 10 MiB rule, so an oversized file is never sent (FR-1). */
export function checkFileSize(kind: DocumentKind, file: File): ApiErrorBody | null {
  return file.size > MAX_FILE_BYTES ? errors.fileTooLarge(kind).toBody() : null;
}

export interface DocumentUpload {
  /** Name of the file (or "Pasted text") being sent right now, else null. */
  uploadingName: string | null;
  error: ApiErrorBody | null;
  submit: (name: string, send: () => Promise<unknown>) => Promise<boolean>;
  reject: (error: ApiErrorBody) => void;
}

export function useDocumentUpload(kind: DocumentKind): DocumentUpload {
  const announce = useAnnounce();
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const inFlight = useRef(false);
  const label = DOCUMENT_LABELS[kind].toLowerCase();

  const submit = useCallback(
    async (name: string, send: () => Promise<unknown>) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setUploadingName(name);
      setError(null);
      announce(`Uploading ${label}.`);
      try {
        await send();
        await safeRefreshAll();
        announce(`Your ${label} was saved.`);
        return true;
      } catch (caught) {
        // FR-2: the earlier document stays; the card shows why this one was refused.
        setError(toErrorBody(caught));
        return false;
      } finally {
        inFlight.current = false;
        setUploadingName(null);
      }
    },
    [announce, label],
  );

  const reject = useCallback((next: ApiErrorBody) => setError(next), []);
  return { uploadingName, error, submit, reject };
}

/** One upload card: nothing yet, uploading, uploaded, or error with the earlier document kept. */
export function DocumentCard({
  kind,
  description,
  document,
  upload,
  children,
}: {
  kind: DocumentKind;
  description: string;
  document: DocumentDTO | null;
  upload: DocumentUpload;
  children: ReactNode;
}) {
  const label = DOCUMENT_LABELS[kind];
  return (
    <Card
      title={label}
      description={description}
      className={cx('flex flex-col', upload.error && 'border-2 border-red-700')}
      data-testid={`upload-card-${kind.toLowerCase().replace('_', '-')}`}
    >
      <div className="mb-4 min-h-12" data-testid="upload-status">
        <DocumentStatus document={document} uploadingName={upload.uploadingName} />
      </div>
      <ErrorNotice error={upload.error} className="mb-4" />
      <div className="mt-auto">{children}</div>
    </Card>
  );
}

function DocumentStatus({ document, uploadingName }: { document: DocumentDTO | null; uploadingName: string | null }) {
  if (uploadingName) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm text-amber-800">
        <Badge tone="amber">Uploading</Badge>
        <Spinner size="sm" />
        <span className="break-all">{uploadingName}</span>
      </p>
    );
  }
  if (document) {
    const name = document.source === 'PASTE' ? 'Pasted text' : (document.originalName ?? 'Uploaded file');
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="teal">{document.source === 'PASTE' ? 'Saved' : 'Uploaded'}</Badge>
        <span className="break-all font-semibold text-ink" data-testid="document-name">
          {name}
        </span>
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
      <Badge>Nothing yet</Badge>
      <span>Not uploaded yet.</span>
    </p>
  );
}

/** Native file picker (keyboard operable) styled as a pill button. */
export function FilePicker({
  kind,
  replacing,
  disabled,
  onFile,
  onReject,
}: {
  kind: DocumentKind;
  /** True once a document exists or an upload failed: the label becomes "Replace file". */
  replacing: boolean;
  disabled: boolean;
  onFile: (file: File) => void;
  onReject: (error: ApiErrorBody) => void;
}) {
  const id = useId();
  const docName = DOCUMENT_LABELS[kind].toLowerCase();

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Clear the input so choosing the same file again still triggers a change.
    input.value = '';
    if (!file) return;
    const tooLarge = checkFileSize(kind, file);
    if (tooLarge) onReject(tooLarge);
    else onFile(file);
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
        {replacing ? 'Replace file' : 'Choose a file'}
        <span className="sr-only"> for the {docName}</span>
      </label>
      <input
        id={id}
        type="file"
        accept={ACCEPT[kind]}
        disabled={disabled}
        onChange={handleChange}
        aria-describedby={`${id}-hint`}
        className={cx(
          'block w-full text-sm text-ink-soft',
          'file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-teal-700 file:px-4 file:py-2',
          'file:text-sm file:font-semibold file:text-white hover:file:bg-teal-800',
          'disabled:file:cursor-not-allowed disabled:file:bg-paper-dark disabled:file:text-ink-faint',
        )}
      />
      <p id={`${id}-hint`} className="mt-1 text-xs text-ink-soft">
        {TYPE_HINT[kind]}
      </p>
    </div>
  );
}
