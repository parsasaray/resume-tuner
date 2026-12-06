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

export const OUT_OF_SYNC_DOWNLOAD_REASON =
  'Downloads and saving are paused because your approvals changed. Rebuild from current approvals first.';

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
  const saveStateRef = useRef<HTMLSpanElement>(null);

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
    const saved = await save();
    if (saved) setAnnouncement('Changes saved.');
    setBusy(null);
    if (saved) {
      // Save changes is disabled once nothing is unsaved; move focus to the saved status next to it
      // instead of letting it fall to the page body.
      requestAnimationFrame(() => {
        const active = document.activeElement as HTMLButtonElement | null;
        if (!active || active === document.body || active.disabled) saveStateRef.current?.focus();
      });
    }
  }

  async function handleDownload(kind: 'docx' | 'pdf') {
    setBusy(kind);
    setError(null);
    const saved = dirty ? await save() : true;
    if (saved) {
      try {
        // Fetched first, so a refused download is shown here instead of replacing the app.
        await startDownload(DOWNLOAD_URLS[kind]);
        setAnnouncement(`Your ${kind.toUpperCase()} download is starting.`);
      } catch (caught) {
        setError(toErrorBody(caught));
        setAnnouncement(`The ${kind.toUpperCase()} was not downloaded.`);
      }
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
  // Downloads and Save never carry an item that is not currently approved (FR-37, FR-39).
  const downloadReason = stale
    ? STALE_MESSAGE
    : analysis && !analysis.canCreateResume
      ? NOTHING_APPROVED_REASON
      : updatedResume.outOfSync
        ? OUT_OF_SYNC_DOWNLOAD_REASON
        : null;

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
        blockedReason={downloadReason}
        onSave={() => void handleSave()}
        saveStateRef={saveStateRef}
        onDownload={(kind) => void handleDownload(kind)}
      />
      {headingError ? (
        <Notice tone="error" data-testid="blank-heading-error">
          {BLANK_HEADING_MESSAGE}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div ref={previewRef} className="min-w-0">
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
  blockedReason,
  onSave,
  onDownload,
  saveStateRef,
}: {
  saveStateRef: RefObject<HTMLSpanElement | null>;
  dirty: boolean;
  busy: Busy;
  blockedReason: string | null;
  onSave: () => void;
  onDownload: (kind: 'docx' | 'pdf') => void;
}) {
  // The button whose action is running stays enabled (Button shows it busy with aria-disabled), so a
  // keyboard user's focus stays on it instead of falling to the page body; the others are disabled.
  const blockedFor = (kind: Exclude<Busy, null>) => blockedReason !== null || (busy !== null && busy !== kind);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => onDownload('docx')} disabled={blockedFor('docx')} loading={busy === 'docx'}>
          Download DOCX
        </Button>
        <Button onClick={() => onDownload('pdf')} disabled={blockedFor('pdf')} loading={busy === 'pdf'}>
          Download PDF
        </Button>
        <Button
          variant="ghost"
          onClick={onSave}
          disabled={blockedFor('save') || (!dirty && busy !== 'save')}
          loading={busy === 'save'}
        >
          Save changes
        </Button>
        <span className="text-sm text-ink-soft outline-none" data-testid="save-state" tabIndex={-1} ref={saveStateRef}>
          {dirty ? 'You have unsaved changes. Downloads save them first.' : 'All changes saved.'}
        </span>
      </div>
      {blockedReason ? (
        <p className="mt-3 text-sm font-semibold text-amber-800" data-testid="stale-reason">
          {blockedReason}
        </p>
      ) : null}
      <p className="mt-3 text-sm text-ink-soft">
        Your original uploaded resume is never changed. Downloads are new files built from this preview.
      </p>
    </Card>
  );
}

const LEAVE_WITH_UNSAVED_EDITS =
  'You have unsaved changes in the preview. Leave this page and lose them?';

/**
 * Asks before leaving the page while edits are unsaved: the browser's own prompt for a reload or
 * close, and a confirm for in-app links, which navigate client-side and never fire beforeunload.
 */
function useWarnOnLeave(dirtyRef: RefObject<boolean>) {
  useEffect(() => {
    const onUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      if (!dirtyRef.current || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download')) return;
      if (anchor.target && anchor.target !== '_self') return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!window.confirm(LEAVE_WITH_UNSAVED_EDITS)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirtyRef]);
}
