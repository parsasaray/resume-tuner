'use client';

/**
 * Run Analysis (FR-14): enabled only when the server says the inputs are ready,
 * with the readiness message always visible next to it. Also tells the student
 * when results already exist or are Out of Date (FR-41).
 */
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, toErrorBody } from '@/lib/client/api';
import {
  RUNNING_STATUSES,
  STALE_LABEL,
  STALE_MESSAGE,
  type AnalysisSummaryDTO,
  type ApiErrorBody,
  type ReadinessDTO,
} from '@/lib/types';
import { Badge, Button, Card, ErrorNotice, Notice } from '@/components/ui';
import { useAnnounce } from './announce';
import { safeRefreshAll } from './useSave';

export function RunAnalysisPanel({
  readiness,
  analysis,
}: {
  readiness: ReadinessDTO;
  analysis: AnalysisSummaryDTO | null;
}) {
  const router = useRouter();
  const announce = useAnnounce();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  // A ref, not state: two clicks in the same frame must not start two runs (TC-059).
  const started = useRef(false);
  const staleAnnouncement = useStaleAnnouncement(!!analysis?.stale);

  async function run() {
    if (started.current || !readiness.canRun) return;
    started.current = true;
    setStarting(true);
    setError(null);
    try {
      await api.startAnalysis();
      announce('Analysis started. Opening the Analysis step.');
      void safeRefreshAll();
      router.push('/analysis');
    } catch (caught) {
      setError(toErrorBody(caught));
      started.current = false;
      setStarting(false);
    }
  }

  return (
    <Card title="Run the analysis" data-testid="run-analysis-panel">
      <ExistingAnalysisNote analysis={analysis} />
      <div className="flex flex-wrap items-center gap-4">
        <Button
          variant="primary"
          className="px-6 py-3 text-base"
          onClick={run}
          loading={starting}
          disabled={!readiness.canRun}
          aria-describedby="readiness-message"
          data-testid="run-analysis"
        >
          Run Analysis
        </Button>
        <p
          id="readiness-message"
          className={readiness.canRun ? 'text-sm font-semibold text-teal-800' : 'text-sm text-ink-soft'}
          data-testid="readiness-message"
        >
          {readiness.message}
        </p>
      </div>
      <ErrorNotice error={error} className="mt-4" />
      {/* Its own live region, so the change to Out of Date is heard even when an action message
          ("Entry deleted.") is announced at the same moment. */}
      <p role="status" aria-live="polite" className="sr-only" data-testid="stale-live-region">
        {staleAnnouncement}
      </p>
    </Card>
  );
}

/** Text for the live region when the results turn Out of Date while the page is open (FR-41). */
function useStaleAnnouncement(stale: boolean): string {
  const [text, setText] = useState('');
  const previous = useRef(stale);
  useEffect(() => {
    if (stale && !previous.current) setText(`Your analysis results are now ${STALE_LABEL}. ${STALE_MESSAGE}`);
    if (!stale) setText('');
    previous.current = stale;
  }, [stale]);
  return text;
}

function ExistingAnalysisNote({ analysis }: { analysis: AnalysisSummaryDTO | null }) {
  if (!analysis) return null;

  if (RUNNING_STATUSES.includes(analysis.status)) {
    return (
      <Notice tone="warning" role="note" className="mb-4" data-testid="analysis-note">
        An analysis is running now. <ResultsLink>View progress</ResultsLink>
      </Notice>
    );
  }
  if (analysis.stale) {
    return (
      <Notice
        tone="warning"
        role="note"
        className="mb-4"
        data-testid="analysis-note"
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone="amber">{STALE_LABEL}</Badge>
            Your current results are Out of Date.
          </span>
        }
      >
        {STALE_MESSAGE} Running the analysis again will update them.
      </Notice>
    );
  }
  if (analysis.status === 'FAILED') {
    return (
      <Notice tone="info" role="note" className="mb-4" data-testid="analysis-note">
        The last analysis did not finish. Run it again to try once more.
      </Notice>
    );
  }
  return (
    <Notice tone="success" role="note" className="mb-4" data-testid="analysis-note">
      You already have analysis results. Running the analysis again replaces them.{' '}
      <ResultsLink>View results</ResultsLink>
    </Notice>
  );
}

function ResultsLink({ children }: { children: string }) {
  return (
    <Link href="/analysis" className="font-semibold text-teal-800 underline">
      {children}
    </Link>
  );
}
