'use client';

/**
 * Review screen (FR-31, FR-35, FR-36): counts per status, every recommendation
 * and project idea with its status still changeable, and Create Updated Resume.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ProjectIdeaCard } from '@/components/recommendations/ProjectIdeaCard';
import { RecommendationCard } from '@/components/recommendations/RecommendationCard';
import { Button, EmptyState, ErrorNotice, Notice, PageHeader, Spinner } from '@/components/ui';
import { api, toErrorBody } from '@/lib/client/api';
import { isRunning, useAnalysis, useUpdatedResume } from '@/lib/client/hooks';
import { STALE_MESSAGE, type AnalysisDTO, type ApiErrorBody } from '@/lib/types';
import { CreateResumePanel } from './CreateResumePanel';
import { ReviewCounts } from './ReviewCounts';

const LINK_BUTTON =
  'inline-flex items-center rounded-full bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800';

const DESCRIPTION =
  'Check every suggestion before building your updated resume. You can change any status here at any time.';

export function ReviewScreen() {
  const { analysis, error, isLoading, refresh } = useAnalysis();

  let body: ReactNode;
  if (isLoading) {
    body = <Spinner label="Loading your review" />;
  } else if (error) {
    body = (
      <ErrorNotice
        error={toErrorBody(error)}
        actions={<Button onClick={() => void refresh()}>Try again</Button>}
      />
    );
  } else {
    body = <ReviewState analysis={analysis} />;
  }

  return (
    <div>
      <PageHeader title="Review" description={DESCRIPTION} />
      {body}
    </div>
  );
}

/** Picks the empty, running, failed or ready view for the current analysis. */
function ReviewState({ analysis }: { analysis: AnalysisDTO | null }) {
  if (!analysis) {
    return (
      <EmptyState title="Nothing to review yet" action={<Link href="/" className={LINK_BUTTON}>Go to Documents</Link>}>
        Upload your resume, transcript and job posting, then run the analysis to get recommendations.
      </EmptyState>
    );
  }
  if (isRunning(analysis)) {
    return (
      <Notice
        tone="warning"
        title="The analysis is still running."
        actions={<Link href="/analysis" className={LINK_BUTTON}>See progress</Link>}
      >
        Your recommendations will be ready to review when it finishes.
      </Notice>
    );
  }
  if (analysis.status === 'FAILED') {
    return (
      <ErrorNotice
        error={analysis.error ?? { code: 'FAILED', message: 'The analysis did not finish.', action: 'Run it again.' }}
        actions={<Link href="/analysis" className={LINK_BUTTON}>Go to Analysis</Link>}
      />
    );
  }
  if (analysis.recommendations.length === 0 && analysis.projectIdeas.length === 0) {
    return (
      <EmptyState
        title="There is nothing to review"
        action={<Link href="/analysis" className={LINK_BUTTON}>Go to Analysis</Link>}
      >
        This analysis produced no recommendations or project ideas. See the analysis results for details.
      </EmptyState>
    );
  }
  return <ReadyReview analysis={analysis} />;
}

function ReadyReview({ analysis }: { analysis: AnalysisDTO }) {
  const router = useRouter();
  const { refresh } = useAnalysis();
  const { updatedResume, set: setUpdatedResume } = useUpdatedResume();
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState<ApiErrorBody | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // FR-41: a stale analysis is read-only.
  const disabledReason = analysis.stale ? STALE_MESSAGE : null;

  async function handleCreate() {
    setBusy(true);
    setCreateError(null);
    setAnnouncement('Creating your updated resume.');
    try {
      const result = await api.createUpdatedResume();
      await setUpdatedResume(result.updatedResume);
      router.push('/resume');
    } catch (caught) {
      setCreateError(toErrorBody(caught));
      setAnnouncement('The updated resume was not created.');
    } finally {
      setBusy(false);
    }
  }

  function handleItemChange(what: string) {
    setAnnouncement(`${what} updated. Counts refreshed.`);
    void refresh();
  }

  return (
    <div className="space-y-8">
      <p aria-live="polite" className="sr-only" data-testid="review-live">
        {announcement}
      </p>
      <ReviewCounts counts={analysis.counts} />

      <section aria-labelledby="review-recs-heading" className="space-y-4">
        <h2 id="review-recs-heading" className="text-xl font-semibold text-navy-900">
          Recommendations
        </h2>
        {analysis.recommendations.length === 0 ? (
          <p className="text-sm text-ink-soft">This analysis has no recommendations.</p>
        ) : (
          <ul className="space-y-4">
            {analysis.recommendations.map((recommendation) => (
              <li key={recommendation.id}>
                <RecommendationCard
                  recommendation={recommendation}
                  disabledReason={disabledReason}
                  onChange={() => handleItemChange('Recommendation')}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="review-projects-heading" className="space-y-4">
        <h2 id="review-projects-heading" className="text-xl font-semibold text-navy-900">
          Project ideas
        </h2>
        {analysis.projectIdeas.length === 0 ? (
          <p className="text-sm text-ink-soft">This analysis has no project ideas.</p>
        ) : (
          <ul className="space-y-4">
            {analysis.projectIdeas.map((project) => (
              <li key={project.id}>
                <ProjectIdeaCard
                  project={project}
                  disabledReason={disabledReason}
                  onChange={() => handleItemChange('Project idea')}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <CreateResumePanel
        analysis={analysis}
        busy={busy}
        error={createError}
        hasExistingResume={updatedResume !== null}
        onCreate={() => void handleCreate()}
      />
    </div>
  );
}
