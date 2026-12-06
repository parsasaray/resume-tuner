'use client';

/**
 * Holds the editable copy of the updated resume: unsaved-change tracking,
 * Save, the two downloads (which save first, FR-38) and the rebuild flow.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button, Card, ConfirmDialog, ErrorNotice, Notice } from '@/components/ui';
import { DOWNLOAD_URLS, api, toErrorBody } from '@/lib/client/api';
import { useUpdatedResume } from '@/lib/client/hooks';
import { STALE_MESSAGE, type AnalysisDTO, type ApiErrorBody, type ResumeDocument, type UpdatedResumeDTO } from '@/lib/types';
import { NOTHING_APPROVED_REASON } from '@/components/review/CreateResumePanel';
import { ChangeList } from './ChangeList';
import { startDownload } from './download';
import { blankHeadingIndexes } from './editDocument';
import { ResumePreview } from './ResumePreview';

export const BLANK_HEADING_MESSAGE = 'Every section needs a heading. Fill in the blank heading, then try again.';

type Busy = null | 'save' | 'docx' | 'pdf' | 'rebuild';

export function ResumeEditor({
  updatedResume,
  analysis,
}: {
  updatedResume: UpdatedResumeDTO;
  analysis: AnalysisDTO | null;
}) {
  const { set } = useUpdatedResume();
  const version = `${updatedResume.id}:${updatedResume.updatedAt}`;
  const [base, setBase] = useState(version);
  const [draft, setDraft] = useState<ResumeDocument>(updatedResume.content);
  const [dirty, setDirty] = useState(false);
  const [showHeadingErrors, setShowHeadingErrors] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  // Read by the leave warning, which must see changes before React re-renders.
  const dirtyRef = useRef(false);

  // A new server version (saved, rebuilt) replaces the local copy.
  if (version !== base) {
    setBase(version);
    setDraft(updatedResume.content);
    setDirty(false);
    setShowHeadingErrors(false);
  }

  useWarnOnLeave(dirtyRef);

  // FR-41: a stale analysis is read-only, so nothing can be saved or downloaded.
  const stale = !!analysis?.stale;
  const blankHeadings = blankHeadingIndexes(draft);
  const headingError = showHeadingErrors && blankHeadings.length > 0;

  function edit(next: ResumeDocument) {
    setDraft(next);
    setDirty(true);
    dirtyRef.current = true;
  }

  /** Saves the draft. Returns false (with a message shown) when it could not. */
  async function save(): Promise<boolean> {
    if (blankHeadings.length > 0) {
      setShowHeadingErrors(true);
      setAnnouncement(BLANK_HEADING_MESSAGE);
      // Move focus to the first blank heading so the student can fix it straight away.
      requestAnimationFrame(() => previewRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return false;
    }
    try {
      const result = await api.saveUpdatedResume(draft);
      dirtyRef.current = false;
      setDirty(false);
      await set(result.updatedResume);
      return true;
    } catch (caught) {
      setError(toErrorBody(caught));
      setAnnouncement('Your changes were not saved.');
      return false;
    }
  }

  async function handleSave() {
    setBusy('save');
    setError(null);
    if (await save()) setAnnouncement('Changes saved.');
    setBusy(null);
  }

  async function handleDownload(kind: 'docx' | 'pdf') {
    setBusy(kind);
    setError(null);
    const saved = dirty ? await save() : true;
    if (saved) {
      setAnnouncement(`Your ${kind.toUpperCase()} download is starting.`);
      startDownload(DOWNLOAD_URLS[kind]);
    }
    setBusy(null);
  }

  async function handleRebuild() {
    setBusy('rebuild');
    setError(null);
    try {
      const result = await api.createUpdatedResume();
      dirtyRef.current = false;
      await set(result.updatedResume);
      setConfirmOpen(false);
      setAnnouncement('The updated resume was rebuilt from your current approvals.');
    } catch (caught) {
      setConfirmOpen(false);
      setError(toErrorBody(caught));
      setAnnouncement('The updated resume was not rebuilt.');
    } finally {
      setBusy(null);
    }
  }

  const rebuildReason = stale ? STALE_MESSAGE : analysis && !analysis.canCreateResume ? NOTHING_APPROVED_REASON : null;

  return (
    <div className="space-y-6">
      <p aria-live="polite" className="sr-only" data-testid="resume-live">
        {announcement}
      </p>

      {updatedResume.outOfSync ? (
        <Notice tone="warning" title="Your approvals changed since this resume was created." data-testid="out-of-sync">
          <p>Rebuild it to include your current Accepted recommendations and Completed project ideas.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button onClick={() => setConfirmOpen(true)} disabled={rebuildReason !== null}>
              Rebuild from current approvals
            </Button>
            {rebuildReason ? <span className="text-ink-soft">{rebuildReason}</span> : null}
          </div>
        </Notice>
      ) : null}

      <ActionBar
        dirty={dirty}
        busy={busy}
        stale={stale}
        onSave={() => void handleSave()}
        onDownload={(kind) => void handleDownload(kind)}
      />
      {headingError ? (
        <Notice tone="error" data-testid="blank-heading-error">
          {BLANK_HEADING_MESSAGE}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div ref={previewRef}>
          <p className="mb-2 text-sm text-ink-soft">
            Select any line to edit it. Highlighted lines marked Added are new.
          </p>
          <ResumePreview
            doc={draft}
            onChange={edit}
            readOnly={stale}
            invalidHeadings={headingError ? blankHeadings : []}
          />
        </div>
        <ChangeList changes={updatedResume.changes} />
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Rebuild the updated resume?"
        confirmLabel="Rebuild"
        busy={busy === 'rebuild'}
        onConfirm={() => void handleRebuild()}
        onCancel={() => setConfirmOpen(false)}
      >
        <p>
          The resume will be built again from your current approvals. Any edits you made in the preview will be
          replaced.
        </p>
      </ConfirmDialog>
    </div>
  );
}

function ActionBar({
  dirty,
  busy,
  stale,
  onSave,
  onDownload,
}: {
  dirty: boolean;
  busy: Busy;
  stale: boolean;
  onSave: () => void;
  onDownload: (kind: 'docx' | 'pdf') => void;
}) {
  const blocked = stale || busy !== null;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => onDownload('docx')} disabled={blocked} loading={busy === 'docx'}>
          Download DOCX
        </Button>
        <Button onClick={() => onDownload('pdf')} disabled={blocked} loading={busy === 'pdf'}>
          Download PDF
        </Button>
        <Button variant="ghost" onClick={onSave} disabled={blocked || !dirty} loading={busy === 'save'}>
          Save changes
        </Button>
        <span className="text-sm text-ink-soft" data-testid="save-state">
          {dirty ? 'You have unsaved changes. Downloads save them first.' : 'All changes saved.'}
        </span>
      </div>
      {stale ? (
        <p className="mt-3 text-sm font-semibold text-amber-800" data-testid="stale-reason">
          {STALE_MESSAGE}
        </p>
      ) : null}
      <p className="mt-3 text-sm text-ink-soft">
        Your original uploaded resume is never changed. Downloads are new files built from this preview.
      </p>
    </Card>
  );
}

/** Asks the browser to confirm leaving the page while edits are unsaved. */
function useWarnOnLeave(dirtyRef: RefObject<boolean>) {
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirtyRef]);
}
