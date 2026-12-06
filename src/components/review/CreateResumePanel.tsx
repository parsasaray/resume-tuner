'use client';

/**
 * FR-36: "Create Updated Resume" is available only when something is approved
 * and the analysis is current. When it is not, the reason is shown next to it.
 */
import Link from 'next/link';
import { Button, Card, ErrorNotice } from '@/components/ui';
import { STALE_MESSAGE, type AnalysisDTO, type ApiErrorBody } from '@/lib/types';

export const NOTHING_APPROVED_REASON =
  'Accept at least one recommendation or mark one project idea as Completed first.';

/** Why the button is off, or null when it can be used. */
export function createDisabledReason(analysis: AnalysisDTO): string | null {
  if (analysis.stale) return STALE_MESSAGE;
  if (!analysis.canCreateResume) return NOTHING_APPROVED_REASON;
  return null;
}

export function CreateResumePanel({
  analysis,
  busy,
  error,
  hasExistingResume,
  onCreate,
}: {
  analysis: AnalysisDTO;
  busy: boolean;
  error: ApiErrorBody | null;
  hasExistingResume: boolean;
  onCreate: () => void;
}) {
  const reason = createDisabledReason(analysis);
  const accepted = analysis.counts.recommendations.ACCEPTED ?? 0;
  const completed = analysis.counts.projects.COMPLETED ?? 0;

  return (
    <Card title="Create your updated resume" data-testid="create-resume-panel">
      <div className="space-y-3 text-sm text-ink">
        <p>
          <span className="font-semibold">Included:</span> {accepted} Accepted{' '}
          {accepted === 1 ? 'recommendation' : 'recommendations'} and {completed} Completed project{' '}
          {completed === 1 ? 'idea' : 'ideas'}, added to your original entries.
        </p>
        <p>
          <span className="font-semibold">Left out:</span> Pending and Rejected recommendations, and Pending, Planned
          and Rejected project ideas.
        </p>
        <p className="text-ink-soft">
          You will see a preview you can edit before downloading. Your original uploaded resume is never changed.
        </p>
        {hasExistingResume ? (
          <p className="text-ink-soft">
            You already have an updated resume. Creating it again rebuilds it from your current approvals and replaces
            any edits made in its preview.{' '}
            <Link href="/resume" className="font-semibold text-teal-800 underline">
              Open your updated resume
            </Link>
          </p>
        ) : null}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          onClick={onCreate}
          disabled={reason !== null}
          loading={busy}
          aria-describedby={reason ? 'create-resume-reason' : undefined}
          data-testid="create-resume"
        >
          Create Updated Resume
        </Button>
        {reason ? (
          <p id="create-resume-reason" className="text-sm text-ink-soft" data-testid="create-resume-reason">
            {reason}
          </p>
        ) : null}
      </div>
      <ErrorNotice error={error} className="mt-4" />
    </Card>
  );
}
