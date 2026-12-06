'use client';

/**
 * The Analysis screen: empty, running, failed and completed states.
 * useAnalysis polls while the run is in progress, so results appear in place.
 */
import { useState } from 'react';
import { Button, EmptyState, ErrorNotice, PageHeader, Spinner } from '@/components/ui';
import { api, toErrorBody } from '@/lib/client/api';
import { isRunning, useAnalysis } from '@/lib/client/hooks';
import type { AnalysisDTO, AnalysisStatus, ApiErrorBody } from '@/lib/types';
import { AnalysisProgress } from './AnalysisProgress';
import { AnalysisResults } from './AnalysisResults';
import { PillLink } from './PillLink';

const DESCRIPTION = 'How your resume and transcript line up with each requirement in the job posting.';

function announcementFor(status: AnalysisStatus | null): string {
  if (status === 'COMPLETED') return 'The analysis is complete. Results are shown below.';
  if (status === 'FAILED') return 'The analysis did not finish.';
  return '';
}

/** Starts a new run (Retry, FR-19, or Run analysis again, FR-41) and shows it in place. */
function useRerun(set: (next: AnalysisDTO | null) => unknown) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorBody | null>(null);

  async function rerun() {
    setBusy(true);
    setError(null);
    try {
      const { analysis } = await api.startAnalysis();
      await set(analysis);
    } catch (caught) {
      setError(toErrorBody(caught));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, rerun };
}

export function AnalysisScreen() {
  const { analysis, error, isLoading, refresh, set } = useAnalysis();
  const { busy, error: rerunError, rerun } = useRerun(set);
  const status = analysis?.status ?? null;

  // Announce when a run finishes, without moving focus.
  const [seenStatus, setSeenStatus] = useState(status);
  const [announcement, setAnnouncement] = useState('');
  if (status !== seenStatus) {
    setSeenStatus(status);
    setAnnouncement(announcementFor(status));
  }

  const showRerun = !!analysis && analysis.status === 'COMPLETED' && analysis.stale;

  return (
    <div>
      <PageHeader
        title="Analysis"
        description={DESCRIPTION}
        actions={
          showRerun ? (
            <Button variant="primary" onClick={rerun} loading={busy}>
              Run analysis again
            </Button>
          ) : null
        }
      />
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {/* The retry button has its own error spot; this one is for "Run analysis again". */}
      {showRerun ? <ErrorNotice error={rerunError} className="mb-6" /> : null}
      <Body
        analysis={analysis}
        loadError={error && error.code !== 'NO_SESSION' ? toErrorBody(error) : null}
        isLoading={isLoading}
        onReload={() => void refresh()}
        retry={{ busy, error: rerunError, run: rerun }}
      />
    </div>
  );
}

function Body({
  analysis,
  loadError,
  isLoading,
  onReload,
  retry,
}: {
  analysis: AnalysisDTO | null;
  loadError: ApiErrorBody | null;
  isLoading: boolean;
  onReload: () => void;
  retry: { busy: boolean; error: ApiErrorBody | null; run: () => void };
}) {
  if (isLoading && !analysis) return <Spinner label="Loading the analysis" />;
  if (loadError && !analysis) {
    return <ErrorNotice error={loadError} actions={<Button onClick={onReload}>Try again</Button>} />;
  }
  if (!analysis) {
    return (
      <EmptyState title="No analysis yet" action={<PillLink href="/">Go to Documents</PillLink>}>
        Add your resume, unofficial transcript and a job posting on the Documents page, then select Run Analysis.
      </EmptyState>
    );
  }
  if (isRunning(analysis)) return <AnalysisProgress steps={analysis.steps} />;
  if (analysis.status === 'FAILED') return <FailedState analysis={analysis} retry={retry} />;
  return <AnalysisResults analysis={analysis} />;
}

function FailedState({
  analysis,
  retry,
}: {
  analysis: AnalysisDTO;
  retry: { busy: boolean; error: ApiErrorBody | null; run: () => void };
}) {
  const fallback: ApiErrorBody = {
    code: 'ANALYSIS_FAILED',
    message: 'The analysis did not finish.',
    action: 'Select Retry to run it again.',
  };
  return (
    <div className="space-y-4" data-testid="analysis-failed">
      <ErrorNotice
        error={analysis.error ?? fallback}
        actions={
          <Button variant="primary" onClick={retry.run} loading={retry.busy}>
            Retry
          </Button>
        }
      />
      {analysis.steps.length > 0 ? <AnalysisProgress steps={analysis.steps} failed /> : null}
      {/* FR-19: retrying never needs a new upload. */}
      <p className="text-sm text-ink-soft">
        Your uploaded documents are still here, so you do not need to upload them again.
      </p>
      <ErrorNotice error={retry.error} />
    </div>
  );
}
